import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { DAY_MS, MARKET_CLOSE_MIN, MARKET_OPEN_MIN, MINUTE_MS, istParts, istTime } from '@nct/core'
import type { Bar } from '@nct/core'
import intradayLive from './__fixtures__/intraday-live-shape.json'
import dailyDocs from './__fixtures__/daily-docs-shape.json'
import {
  CandleStore, DhanDataError, INTRADAY_MAX_DAYS, checkBars, columnarToBars, dayKey, dayOfKey, windows,
} from './candles'
import type { ColumnarCandles, DailyRequest, IntradayRequest } from './client'
import { makeError } from './errors'

const MON_7_DEC = dayOfKey('2026-12-07')
const hhmm = (t: number) => {
  const m = istParts(t).minutes
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
}

/** A columnar response of `n` 1-minute candles from `start`. */
function columnar(start: number, n: number, stepMs = MINUTE_MS, price = 100): ColumnarCandles {
  const ts = Array.from({ length: n }, (_, i) => (start + i * stepMs) / 1000)
  return {
    open: ts.map((_, i) => price + i),
    high: ts.map((_, i) => price + i + 1),
    low: ts.map((_, i) => price + i - 1),
    close: ts.map((_, i) => price + i + 0.5),
    volume: ts.map(() => 100),
    timestamp: ts,
  }
}

describe('epoch / IST', () => {
  it('reads float epoch seconds (1.79663286E9) as whole seconds, on the minute, in IST', () => {
    const { bars } = columnarToBars(intradayLive, { kind: 'intraday', intervalMin: 1 }, Date.UTC(2026, 11, 8), 'test')
    expect(bars.map(b => b.t)).toEqual([1796632860000, 1796632920000, 1796632980000])
    expect(bars.map(b => hhmm(b.t))).toEqual(['14:11', '14:12', '14:13'])
    expect(dayKey(bars[0].t)).toBe('2026-12-07')
    expect(bars[0]).toEqual({ t: 1796632860000, o: 4120.5, h: 4122, l: 4119.9, c: 4121, v: 10234 })
  })

  it('maps the first candle of a session to 09:15 IST (docs sample 1794541500 = Fri 13 Nov 2026 09:15)', () => {
    const raw = columnar(1794541500 * 1000, 3, 5 * MINUTE_MS)
    const { bars } = columnarToBars(raw, { kind: 'intraday', intervalMin: 5 }, Date.UTC(2026, 10, 14), 'test')
    expect(bars[0].t).toBe(istTime(dayOfKey('2026-11-13'), MARKET_OPEN_MIN))
    expect(bars.map(b => hhmm(b.t))).toEqual(['09:15', '09:20', '09:25'])
  })

  it('re-stamps daily candles (IST midnight in the docs sample) to the session open', () => {
    const { bars } = columnarToBars(dailyDocs, { kind: 'daily' }, Date.UTC(2026, 10, 20), 'test')
    expect(bars.map(b => dayKey(b.t))).toEqual(['2026-11-10', '2026-11-11', '2026-11-12'])
    expect(bars.every(b => hhmm(b.t) === '09:15')).toBe(true)
  })
})

describe('partial (forming) bar', () => {
  const start = istTime(MON_7_DEC, MARKET_OPEN_MIN)
  const raw = columnar(start, 10)

  it('drops a 1-minute candle until its minute has ended', () => {
    const at = start + 9 * MINUTE_MS + 30_000 // 09:24:30: the 09:24 candle is still forming
    const c = columnarToBars(raw, { kind: 'intraday', intervalMin: 1 }, at, 'test')
    expect(c.bars).toHaveLength(9)
    expect(c.droppedForming).toBe(1)
    expect(columnarToBars(raw, { kind: 'intraday', intervalMin: 1 }, start + 10 * MINUTE_MS, 'test').bars).toHaveLength(10)
  })

  it("drops today's daily candle before 15:30", () => {
    const daily = columnar(MON_7_DEC, 1)
    expect(columnarToBars(daily, { kind: 'daily' }, istTime(MON_7_DEC, 15 * 60 + 29), 'test').bars).toHaveLength(0)
    expect(columnarToBars(daily, { kind: 'daily' }, istTime(MON_7_DEC, MARKET_CLOSE_MIN), 'test').bars).toHaveLength(1)
  })

  it('ignores candles outside 09:15–15:30 IST', () => {
    const pre = columnar(istTime(MON_7_DEC, 9 * 60 + 13), 4)
    const c = columnarToBars(pre, { kind: 'intraday', intervalMin: 1 }, MON_7_DEC + DAY_MS, 'test')
    expect(c.droppedOutsideSession).toBe(2)
    expect(c.bars.map(b => hhmm(b.t))).toEqual(['09:15', '09:16'])
  })
})

describe('sanity checks', () => {
  const start = istTime(MON_7_DEC, MARKET_OPEN_MIN)
  const after = MON_7_DEC + DAY_MS
  const k = { kind: 'intraday', intervalMin: 1 } as const

  it('rejects missing fields, unequal lengths and non-numbers', () => {
    expect(() => columnarToBars({ open: [] }, k, after, 'x')).toThrow(DhanDataError)
    const short = { ...columnar(start, 3), close: [1, 2] }
    expect(() => columnarToBars(short, k, after, 'x')).toThrow(/"close" has 2 entries/)
    const nul = { ...columnar(start, 3), volume: [1, null, 3] }
    expect(() => columnarToBars(nul, k, after, 'x')).toThrow(/volume\[1\] is null/)
  })

  it('rejects inconsistent OHLC, non-positive prices, unsorted or duplicate times and off-grid stamps', () => {
    const bar = (t: number, o = 10, h = 11, l = 9, c = 10.5, v = 1): Bar => ({ t, o, h, l, c, v })
    expect(checkBars([bar(start)], 1)).toEqual([])
    expect(checkBars([bar(start, 10, 9.5)], 1)[0]).toMatch(/high 9.5 below/)
    expect(checkBars([bar(start, 10, 11, 10.2)], 1)[0]).toMatch(/low 10.2 above/)
    expect(checkBars([bar(start, 0, 11, 0, 10)], 1)[0]).toMatch(/non-positive/)
    expect(checkBars([bar(start, 10, 11, 9, 10.5, -1)], 1)[0]).toMatch(/negative volume/)
    expect(checkBars([bar(start), bar(start)], 1)[0]).toMatch(/not after/)
    expect(checkBars([bar(start + 30_000)], 1)[0]).toMatch(/grid/)
    const bad = { ...columnar(start, 2), high: [50, 50] }
    expect(() => columnarToBars(bad, k, after, 'TCS 1m')).toThrow(/Bad candle data from TCS 1m/)
  })
})

describe('paging', () => {
  it('keeps intraday windows inside the documented 90-day limit', () => {
    const from = dayOfKey('2026-01-01')
    const to = dayOfKey('2026-12-07')
    const w = windows(from, to, INTRADAY_MAX_DAYS)
    expect(w[0][0]).toBe(from)
    expect(w.at(-1)![1]).toBe(to)
    for (const [a, b] of w) expect((b - a) / DAY_MS + 1).toBeLessThanOrEqual(90)
    for (let i = 1; i < w.length; i++) expect(w[i][0]).toBe(w[i - 1][1] + DAY_MS)
  })
})

describe('CandleStore', () => {
  let dir = ''
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true })
  })

  function fakeClient() {
    const calls: { kind: string; req: IntradayRequest | DailyRequest }[] = []
    return {
      calls,
      intraday: async (req: IntradayRequest) => {
        calls.push({ kind: 'intraday', req })
        // Every trading day from fromDate up to (not including) toDate gets a full session.
        let t = dayOfKey(req.fromDate)
        const out = columnar(0, 0)
        const cols = out as Record<string, number[]>
        for (; t < dayOfKey(req.toDate); t += DAY_MS) {
          const d = istParts(t).dow
          if (d === 0 || d === 6) continue
          const s = columnar(istTime(t, MARKET_OPEN_MIN), 375) as Record<string, number[]>
          for (const f of Object.keys(s)) cols[f].push(...s[f])
        }
        return out
      },
      historical: async (req: DailyRequest) => {
        calls.push({ kind: 'historical', req })
        const ts: number[] = []
        for (let t = dayOfKey(req.fromDate); t < dayOfKey(req.toDate); t += DAY_MS) {
          const d = istParts(t).dow
          if (d !== 0 && d !== 6) ts.push(t / 1000)
        }
        return { open: ts.map(() => 10), high: ts.map(() => 11), low: ts.map(() => 9), close: ts.map(() => 10), volume: ts.map(() => 1), timestamp: ts }
      },
    }
  }

  it('fetches 1-minute days once, caches completed sessions, and never caches today', async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'nct-candles-'))
    const client = fakeClient()
    const store = new CandleStore(client, dir)
    const ins = { symbol: 'TCS', securityId: 11536 }
    const now = istTime(MON_7_DEC, 11 * 60) // Mon 7 Dec 2026 11:00 IST
    const from = dayOfKey('2026-12-01')
    const first = await store.minuteDays(ins, from, MON_7_DEC, now)
    expect(client.calls).toHaveLength(1)
    expect(client.calls[0].req).toMatchObject({ securityId: '11536', exchangeSegment: 'NSE_EQ', instrument: 'EQUITY', interval: '1', fromDate: '2026-12-01', toDate: '2026-12-08' })
    expect(first.get(dayOfKey('2026-12-04'))).toHaveLength(375)
    expect(first.get(MON_7_DEC)).toHaveLength(105) // 09:15..10:59 completed by 11:00

    const again = await store.minuteDays(ins, from, MON_7_DEC, now)
    expect(client.calls).toHaveLength(2)
    expect(client.calls[1].req).toMatchObject({ fromDate: '2026-12-07', toDate: '2026-12-08' }) // only today
    expect(again.get(dayOfKey('2026-12-02'))).toEqual(first.get(dayOfKey('2026-12-02')))
  })

  it('pages long daily ranges with a non-inclusive toDate and extends the cache only where needed', async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'nct-candles-'))
    const client = fakeClient()
    const store = new CandleStore(client, dir)
    const ins = { symbol: 'TCS', securityId: 11536 }
    const now = istTime(MON_7_DEC, 10 * 60)
    const bars = await store.daily(ins, dayOfKey('2025-06-01'), MON_7_DEC, now)
    expect(client.calls.length).toBeGreaterThan(1)
    // Today is still open, so the last wanted day is yesterday (Sun 6 Dec); toDate is non-inclusive.
    expect(client.calls.at(-1)!.req.toDate).toBe('2026-12-07')
    expect(dayKey(bars.at(-1)!.t)).toBe('2026-12-04')
    const n = client.calls.length
    await store.daily(ins, dayOfKey('2025-06-01'), MON_7_DEC, now)
    expect(client.calls).toHaveLength(n)
  })

  it('treats DH-907 (no data) as an empty range', async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'nct-candles-'))
    const client = {
      intraday: async () => { throw makeError('no_data', 'no data', { endpoint: 'x', code: 'DH-907' }) },
      historical: async () => { throw makeError('auth', 'expired', { endpoint: 'x', code: '807' }) },
    }
    const store = new CandleStore(client, dir)
    const days = await store.minuteDays({ symbol: 'TCS', securityId: 1 }, dayOfKey('2026-12-04'), dayOfKey('2026-12-04'), MON_7_DEC)
    expect(days.get(dayOfKey('2026-12-04'))).toEqual([])
    await expect(store.daily({ symbol: 'TCS', securityId: 1 }, dayOfKey('2026-12-01'), MON_7_DEC, MON_7_DEC)).rejects.toThrow('expired')
  })
})
