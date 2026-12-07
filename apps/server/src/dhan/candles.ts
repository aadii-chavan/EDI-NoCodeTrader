/**
 * Dhan candles -> core Bars.
 *
 * Both chart endpoints return parallel arrays (open, high, low, close,
 * volume, timestamp), one entry per candle, with `timestamp` in Unix epoch
 * seconds (docs: "timestamp is epoch seconds"; live responses send floats such
 * as 1.79663286E9). Core's Bar.t is the bar's OPEN time in epoch ms:
 *   intraday: the timestamp is the candle's start. The docs don't say so in
 *             words; their 5-minute sample starts at 1794541500 = 09:15:00 IST,
 *             which can only be an open time.
 *   daily:    the timestamp is IST midnight of the session (docs sample:
 *             1794249000 = 10 Nov 2026 00:00 IST). It is re-stamped to that
 *             session's 09:15 open, the convention core's feeds use for 1D bars.
 * Only completed bars are kept: a candle that hasn't closed by `now` (the one
 * still forming) is dropped. Bad data is rejected with every problem listed.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import {
  DAY_MS, MARKET_CLOSE_MIN, MARKET_OPEN_MIN, MINUTE_MS, istDayStart, istParts, istTime, isTradingDay,
} from '@nct/core'
import type { Bar } from '@nct/core'
import type { ColumnarCandles, DhanClient } from './client'
import { DhanError } from './errors'

export class DhanDataError extends Error {
  readonly issues: string[]
  constructor(issues: string[], context: string) {
    super(`Bad candle data from ${context}: ${issues.slice(0, 5).join('; ')}${issues.length > 5 ? `; and ${issues.length - 5} more` : ''}`)
    this.name = 'DhanDataError'
    this.issues = issues
  }
}

export type CandleKind = { kind: 'intraday'; intervalMin: number } | { kind: 'daily' }

export type Converted = {
  bars: Bar[]
  /** Candles not yet closed at `now` (the forming one). */
  droppedForming: number
  /** Intraday candles outside 09:15–15:30 IST. */
  droppedOutsideSession: number
}

const FIELDS = ['open', 'high', 'low', 'close', 'volume', 'timestamp'] as const
const EPS = 1e-9

/** IST date key ("2026-12-07") of the day containing `t`. */
export const dayKey = (t: number) => istParts(t).dateKey
/** IST midnight of a date key. */
export const dayOfKey = (k: string) => Date.parse(`${k}T00:00:00+05:30`)

/** Problems with a bar series (empty list = clean). `intervalMin` also checks spacing on the minute grid. */
export function checkBars(bars: Bar[], intervalMin?: number): string[] {
  const issues: string[] = []
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i]
    const at = `#${i} (${new Date(b.t).toISOString()})`
    for (const k of ['o', 'h', 'l', 'c', 'v'] as const) {
      if (typeof b[k] !== 'number' || !Number.isFinite(b[k])) issues.push(`${at}: ${k} is not a number`)
    }
    if (!(b.o > 0 && b.h > 0 && b.l > 0 && b.c > 0)) issues.push(`${at}: non-positive price`)
    if (b.v < 0) issues.push(`${at}: negative volume`)
    if (b.h + EPS < Math.max(b.o, b.c)) issues.push(`${at}: high ${b.h} below max(open, close)`)
    if (b.l - EPS > Math.min(b.o, b.c)) issues.push(`${at}: low ${b.l} above min(open, close)`)
    if (i > 0 && b.t <= bars[i - 1].t) issues.push(`${at}: time not after the previous bar`)
    if (intervalMin && b.t % (intervalMin * MINUTE_MS) !== 0) issues.push(`${at}: not on the ${intervalMin}-minute grid`)
  }
  return issues
}

/** Converts a columnar response to completed core Bars, or throws DhanDataError. */
export function columnarToBars(raw: unknown, k: CandleKind, now: number, context = 'Dhan'): Converted {
  const r = (raw ?? {}) as Record<string, unknown>
  const issues: string[] = []
  for (const f of FIELDS) if (!Array.isArray(r[f])) issues.push(`"${f}" is missing or not an array`)
  if (issues.length) throw new DhanDataError(issues, context)
  const cols = r as unknown as Record<(typeof FIELDS)[number], unknown[]>
  const n = cols.timestamp.length
  for (const f of FIELDS) if (cols[f].length !== n) issues.push(`"${f}" has ${cols[f].length} entries, "timestamp" has ${n}`)
  for (const f of FIELDS) {
    cols[f].forEach((v, i) => {
      if (typeof v !== 'number' || !Number.isFinite(v)) issues.push(`${f}[${i}] is ${v === null ? 'null' : JSON.stringify(v)}`)
    })
  }
  if (issues.length) throw new DhanDataError(issues, context)

  const out: Converted = { bars: [], droppedForming: 0, droppedOutsideSession: 0 }
  for (let i = 0; i < n; i++) {
    // Float seconds (1.79663286E9) -> whole seconds -> ms.
    const ms = Math.round(cols.timestamp[i] as number) * 1000
    let t: number
    if (k.kind === 'intraday') {
      t = ms
      const m = istParts(t).minutes
      if (m < MARKET_OPEN_MIN || m >= MARKET_CLOSE_MIN) {
        out.droppedOutsideSession++
        continue
      }
      if (t + k.intervalMin * MINUTE_MS > now) {
        out.droppedForming++
        continue
      }
    } else {
      const day = istDayStart(ms)
      t = istTime(day, MARKET_OPEN_MIN)
      if (istTime(day, MARKET_CLOSE_MIN) > now) {
        out.droppedForming++
        continue
      }
    }
    out.bars.push({
      t,
      o: cols.open[i] as number,
      h: cols.high[i] as number,
      l: cols.low[i] as number,
      c: cols.close[i] as number,
      v: cols.volume[i] as number,
    })
  }
  const bad = checkBars(out.bars, k.kind === 'intraday' ? k.intervalMin : undefined)
  if (bad.length) throw new DhanDataError(bad, context)
  return out
}

/** Bars grouped by IST day (IST midnight -> bars, ascending). */
export function byDay(bars: Bar[]): Map<number, Bar[]> {
  const out = new Map<number, Bar[]>()
  for (const b of bars) {
    const d = istDayStart(b.t)
    const list = out.get(d)
    if (list) list.push(b)
    else out.set(d, [b])
  }
  return out
}

/** Trading days (core calendar) from `fromDay` to `toDay`, inclusive, as IST midnights. */
export function tradingDays(fromDay: number, toDay: number): number[] {
  const out: number[] = []
  for (let d = istDayStart(fromDay); d <= istDayStart(toDay); d += DAY_MS) if (isTradingDay(d)) out.push(d)
  return out
}

/** Docs: "only 90 days of data can be polled at once" (intraday). Kept below it. */
export const INTRADAY_MAX_DAYS = 85
/** No per-request limit is documented for daily candles; ranges are still paged to keep responses small. */
export const DAILY_PAGE_DAYS = 365

/** Splits [fromDay, toDay] (IST midnights, inclusive) into windows of at most `maxDays` calendar days. */
export function windows(fromDay: number, toDay: number, maxDays: number): [number, number][] {
  const out: [number, number][] = []
  for (let a = fromDay; a <= toDay; a += maxDays * DAY_MS) out.push([a, Math.min(toDay, a + (maxDays - 1) * DAY_MS)])
  return out
}

/** Groups sorted IST days into runs of consecutive calendar days no wider than `maxDays`. */
function runsOf(days: number[], maxDays: number): [number, number][] {
  const out: [number, number][] = []
  for (const d of days) {
    const last = out.at(-1)
    if (last && d - last[0] < maxDays * DAY_MS && d - last[1] <= 5 * DAY_MS) last[1] = d
    else out.push([d, d])
  }
  return out
}

export type Instrument = { symbol: string; securityId: number }

/**
 * Fetches candles through the client and caches completed past sessions on
 * disk (one file per symbol per day for 1-minute bars, one file per symbol
 * for daily bars). Today's bars are never cached: the session isn't over.
 */
export class CandleStore {
  private readonly client: Pick<DhanClient, 'intraday' | 'historical'>
  private readonly cacheDir: string
  private readonly log: (m: string) => void

  constructor(client: Pick<DhanClient, 'intraday' | 'historical'>, cacheDir: string, log: (m: string) => void = () => undefined) {
    this.client = client
    this.cacheDir = cacheDir
    this.log = log
  }

  private dir(ins: Instrument) {
    return path.join(this.cacheDir, 'candles', `NSE_EQ-${ins.securityId}`)
  }

  /** 1-minute bars of each trading day in [fromDay, toDay], completed by `now`. Days with no data map to []. */
  async minuteDays(ins: Instrument, fromDay: number, toDay: number, now: number): Promise<Map<number, Bar[]>> {
    const today = istDayStart(now)
    const days = tradingDays(fromDay, Math.min(toDay, today))
    const out = new Map<number, Bar[]>()
    const missing: number[] = []
    for (const d of days) {
      const cached = d < today ? await this.readJson<Bar[]>(path.join(this.dir(ins), '1m', `${dayKey(d)}.json`)) : null
      if (cached) out.set(d, cached)
      else missing.push(d)
    }
    for (const [a, b] of runsOf(missing, INTRADAY_MAX_DAYS)) {
      const ctx = `${ins.symbol} 1m ${dayKey(a)}..${dayKey(b)}`
      // toDate is the day after the last wanted day: covers it whether toDate is inclusive or not.
      const raw = await this.orEmpty(() => this.client.intraday({
        securityId: String(ins.securityId), exchangeSegment: 'NSE_EQ', instrument: 'EQUITY', interval: '1',
        fromDate: dayKey(a), toDate: dayKey(b + DAY_MS),
      }), ctx)
      const conv = columnarToBars(raw, { kind: 'intraday', intervalMin: 1 }, now, ctx)
      if (conv.droppedOutsideSession) this.log(`[dhan] ${ctx}: ignored ${conv.droppedOutsideSession} candles outside 09:15–15:30 IST`)
      const grouped = byDay(conv.bars)
      for (const d of missing) {
        if (d < a || d > b) continue
        const bars = grouped.get(d) ?? []
        out.set(d, bars)
        if (d < today) await this.writeJson(path.join(this.dir(ins), '1m', `${dayKey(d)}.json`), bars)
      }
    }
    return out
  }

  /** Completed daily bars of sessions in [fromDay, toDay], from cache when it already covers the range. */
  async daily(ins: Instrument, fromDay: number, toDay: number, now: number): Promise<Bar[]> {
    const file = path.join(this.dir(ins), 'daily.json')
    const today = istDayStart(now)
    const cached = await this.readJson<{ from: string; through: string; bars: Bar[] }>(file)
    let bars: Bar[] = cached?.bars ?? []
    let from = cached ? dayOfKey(cached.from) : Infinity
    let through = cached ? dayOfKey(cached.through) : -Infinity
    // The newest day a request can complete: today once it has closed, else yesterday.
    const lastWanted = Math.min(toDay, istTime(now, MARKET_CLOSE_MIN) <= now ? today : today - DAY_MS)
    const fetchRange = async (a: number, b: number) => {
      const got: Bar[] = []
      for (const [x, y] of windows(a, b, DAILY_PAGE_DAYS)) {
        const ctx = `${ins.symbol} daily ${dayKey(x)}..${dayKey(y)}`
        const raw = await this.orEmpty(() => this.client.historical({
          securityId: String(ins.securityId), exchangeSegment: 'NSE_EQ', instrument: 'EQUITY',
          fromDate: dayKey(x), toDate: dayKey(y + DAY_MS), // non-inclusive per the docs
        }), ctx)
        got.push(...columnarToBars(raw, { kind: 'daily' }, now, ctx).bars)
      }
      return got
    }
    if (fromDay < from) {
      bars = mergeBars(await fetchRange(fromDay, Math.min(from - DAY_MS, lastWanted)), bars)
      from = fromDay
    }
    if (lastWanted > through) {
      bars = mergeBars(bars, await fetchRange(Math.max(through + DAY_MS, fromDay), lastWanted))
      through = lastWanted
    }
    if (!cached || dayOfKey(cached.from) !== from || dayOfKey(cached.through) !== through) {
      await this.writeJson(file, { from: dayKey(from), through: dayKey(through), bars })
    }
    return bars.filter(b => istDayStart(b.t) >= fromDay && istDayStart(b.t) <= toDay)
  }

  /** DH-907 ("no data present") for a range is an empty result, not a failure. */
  private async orEmpty(call: () => Promise<ColumnarCandles>, ctx: string): Promise<ColumnarCandles> {
    try {
      return await call()
    } catch (e) {
      if (e instanceof DhanError && e.kind === 'no_data') {
        this.log(`[dhan] ${ctx}: ${e.message}; treated as no candles`)
        return { open: [], high: [], low: [], close: [], volume: [], timestamp: [] }
      }
      throw e
    }
  }

  private async readJson<T>(file: string): Promise<T | null> {
    try {
      return JSON.parse(await readFile(file, 'utf8')) as T
    } catch {
      return null
    }
  }

  private async writeJson(file: string, value: unknown) {
    await mkdir(path.dirname(file), { recursive: true })
    await writeFile(file, JSON.stringify(value))
  }
}

/** Merges two ascending bar lists; on equal times the later list wins. */
export function mergeBars(a: Bar[], b: Bar[]): Bar[] {
  const m = new Map<number, Bar>()
  for (const x of a) m.set(x.t, x)
  for (const x of b) m.set(x.t, x)
  return [...m.values()].sort((x, y) => x.t - y.t)
}
