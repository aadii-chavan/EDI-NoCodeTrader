/**
 * SimulatedMarketData: the demo's market data, offline and deterministic.
 * It implements the server's Market interface (what DhanMarket implements:
 * quote, bars, plus latestBars and prepare for armed checks) and core's
 * MarketFeed, so every consumer (the API, OrderManager's last-price check,
 * the live runner's armed checks, the simulated broker's fills) reads it
 * exactly where it would read Dhan.
 *
 * Generation, per symbol, from one seed:
 *   - Daily history (DAILY_HISTORY sessions before the minute window): a
 *     random walk of close-to-close returns in 20-session regimes (up, down,
 *     flat), with opening gaps.
 *   - 1-minute bars for every session from INTRADAY_HISTORY sessions before
 *     the replay start onward, generated day by day from the previous close:
 *     intraday regimes of 20 to 90 minutes (trending up, trending down,
 *     ranging around an anchor), a few sharp one-minute moves a day, a
 *     U-shaped volatility profile, and a volume curve heavier at the open
 *     and the close. Every price is on the 0.05 tick grid.
 *   - 5m / 15m / 1h bars are built from the 1-minute bars with core's
 *     sessionBars (the same code the Dhan feed and the fixture feed use);
 *     a minute-window day's 1D bar is core's aggregate of its minutes.
 *   - The quote inside a minute follows open -> low -> high -> close (or
 *     open -> high -> low -> close on a down minute), so it always lies in
 *     the bar that minute becomes.
 *
 * Each (seed, symbol, day) has its own random stream: the same seed always
 * gives the same data, whichever days are asked for first.
 */
import {
  DAY_MS, MARKET_CLOSE_MIN, MARKET_OPEN_MIN, MINUTE_MS, SESSION_MINUTES, TIMEFRAME_MINUTES, aggregate, istDayStart, istParts, istTime,
  isMarketOpen, isTradingDay, previousTradingDay, sessionBars,
} from '@nct/core'
import type { Bar, MarketFeed, Timeframe } from '@nct/core'
import type { Market } from '../market'

/** The NSE tick size every demo stock uses. */
export const DEMO_TICK = 0.05

export type DemoInstrument = {
  /** The symbol as core spells it ("HDFC BANK"), or the NSE symbol for stocks core does not list. */
  symbol: string
  name: string
  /** NSE_EQ security id (public NSE tokens; used only as labels in the demo). */
  securityId: number
  /** Price at the start of the minute window, rupees. */
  price: number
  /** Typical daily move (standard deviation of daily returns). */
  dailyVol: number
  /** Typical shares traded per session. */
  avgVolume: number
  /** Whether core's INSTRUMENTS lists it (only listed stocks can be traded or used in a strategy). */
  listed: boolean
}

/**
 * The demo universe. SBIN and ITC are not in core's INSTRUMENTS, so the
 * spec validator and the order guards refuse them; they have data only.
 */
export const DEMO_INSTRUMENTS: readonly DemoInstrument[] = [
  { symbol: 'WIPRO', name: 'Wipro Ltd', securityId: 3787, price: 214.3, dailyVol: 0.016, avgVolume: 12_000_000, listed: true },
  { symbol: 'TCS', name: 'Tata Consultancy Services', securityId: 11536, price: 3215.4, dailyVol: 0.012, avgVolume: 2_500_000, listed: true },
  { symbol: 'INFY', name: 'Infosys Ltd', securityId: 1594, price: 1588.2, dailyVol: 0.015, avgVolume: 6_000_000, listed: true },
  { symbol: 'RELIANCE', name: 'Reliance Industries Ltd', securityId: 2885, price: 1418.6, dailyVol: 0.013, avgVolume: 9_000_000, listed: true },
  { symbol: 'HDFC BANK', name: 'HDFC Bank Ltd', securityId: 1333, price: 992.35, dailyVol: 0.011, avgVolume: 14_000_000, listed: true },
  { symbol: 'ICICI BANK', name: 'ICICI Bank Ltd', securityId: 4963, price: 1386.9, dailyVol: 0.012, avgVolume: 11_000_000, listed: true },
  { symbol: 'SBIN', name: 'State Bank of India', securityId: 3045, price: 842.15, dailyVol: 0.015, avgVolume: 13_000_000, listed: false },
  { symbol: 'ITC', name: 'ITC Ltd', securityId: 1660, price: 408.6, dailyVol: 0.01, avgVolume: 14_000_000, listed: false },
]

export const DEFAULT_SEED = 'nct-demo-1'
/** Sessions of 1-minute bars before the replay start (indicator warm-up on 1h needs a few days). */
export const INTRADAY_HISTORY = 15
/** Sessions of daily-only history before the minute window. */
export const DAILY_HISTORY = 300

/* ───────────── seeded randomness ───────────── */

/** 32-bit FNV-1a of a string. */
export function hash32(s: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

/** mulberry32: a small, fast, well-mixed PRNG. Returns floats in [0, 1). */
export function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Standard normal from a uniform source (Box-Muller). */
const normal = (r: () => number) => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r())

/** Rounds to the 0.05 grid, as an exact 2-decimal number. */
export const toTick = (x: number) => Number((Math.round(x / DEMO_TICK) * DEMO_TICK).toFixed(2))

/* ───────────── intraday shape ───────────── */

/** Volatility multiplier by minute of the session (0..374): high at the open, higher again into the close. */
export const volCurve = (m: number) => 0.75 + 1.6 * Math.exp(-m / 25) + 0.9 * Math.exp(-(SESSION_MINUTES - 1 - m) / 30)
/** Volume multiplier by minute: heavy at the open and the close, light at midday. */
export const volumeCurve = (m: number) => 0.55 + 2.4 * Math.exp(-m / 30) + 1.4 * Math.exp(-(SESSION_MINUTES - 1 - m) / 25)
const VOLUME_NORM = Array.from({ length: SESSION_MINUTES }, (_, m) => volumeCurve(m)).reduce((a, b) => a + b, 0)

type Regime = 'up' | 'down' | 'range'

/** One session of 1-minute bars from `prevClose`, from its own random stream. */
export function generateSession(ins: DemoInstrument, day: number, prevClose: number, seed: string): Bar[] {
  const r = rng(hash32(`${seed}|${ins.symbol}|${istParts(day).dateKey}|1m`))
  // Per-minute volatility. The U-shaped curve, the swing and the wicks add range, so 0.7 keeps a session's high-low near real large caps (1–2.5%).
  const sigma = (ins.dailyVol * 0.7) / Math.sqrt(SESSION_MINUTES)
  const open0 = day + MARKET_OPEN_MIN * MINUTE_MS
  const bars: Bar[] = []
  // Opening gap: a fraction of a daily move.
  let price = prevClose * Math.exp(normal(r) * ins.dailyVol * 0.35)
  let regime: Regime = 'range'
  let segLeft = 0
  let drift = 0
  let anchor = Math.log(price)
  // A mean-reverting swing on top of the walk (log units): the 10–20 minute oscillations that make indicators cross.
  let swing = 0
  let last = price
  for (let m = 0; m < SESSION_MINUTES; m++) {
    if (segLeft <= 0) {
      segLeft = 20 + Math.floor(r() * 70)
      const u = r()
      regime = u < 0.32 ? 'up' : u < 0.64 ? 'down' : 'range'
      drift = (regime === 'up' ? 1 : regime === 'down' ? -1 : 0) * sigma * (0.06 + r() * 0.1)
      anchor = Math.log(price)
    }
    segLeft--
    const o = last
    const vol = sigma * volCurve(m)
    let ret = drift + vol * normal(r)
    if (regime === 'range') ret += -0.05 * (Math.log(price) - anchor)
    // A sharp move: about one or two a day, 0.4%–1% scaled by the stock's volatility.
    let shock = 0
    if (r() < 0.004) {
      shock = (r() < 0.5 ? -1 : 1) * (0.003 + r() * 0.005) * (ins.dailyVol / 0.013)
      ret += shock
      // Half the time the move starts a trend its way.
      if (r() < 0.5) {
        regime = shock > 0 ? 'up' : 'down'
        drift = Math.sign(shock) * sigma * (0.1 + r() * 0.1)
        segLeft = 15 + Math.floor(r() * 30)
      }
    }
    price = price * Math.exp(ret)
    const prevSwing = swing
    swing = swing * 0.93 + normal(r) * vol * 0.9
    const c = price * Math.exp(swing)
    ret += swing - prevSwing
    const wick = () => Math.abs(normal(r)) * vol * 0.6
    const ob = toTick(o)
    const cb = toTick(c)
    const h = Math.max(ob, cb, toTick(Math.max(o, c) * (1 + wick())))
    const l = Math.min(ob, cb, toTick(Math.min(o, c) * (1 - wick())))
    const surprise = 1 + Math.min(3, Math.abs(ret) / vol * 0.4) + (shock ? 4 : 0)
    const v = Math.max(1, Math.round(ins.avgVolume * (volumeCurve(m) / VOLUME_NORM) * Math.exp(normal(r) * 0.3) * surprise * 0.8))
    bars.push({ t: open0 + m * MINUTE_MS, o: ob, h, l, c: cb, v })
    last = c
  }
  return bars
}

/* ───────────── the provider ───────────── */

export type SimulatedMarketDataOptions = {
  /** Any string or number; the same seed always gives the same data. */
  seed?: string | number
  /** IST midnight of the replay's first trading day. */
  startDay: number
  instruments?: readonly DemoInstrument[]
  intradayHistory?: number
  dailyHistory?: number
}

export class SimulatedMarketData implements Market, MarketFeed {
  readonly seed: string
  readonly startDay: number
  /** First day with 1-minute bars. */
  readonly firstMinuteDay: number
  private readonly byId: Map<string, DemoInstrument>
  private readonly dailyHistory: number
  /** symbol -> day -> session minutes (generated in order, so each day starts from the previous close). */
  private readonly minutes = new Map<string, Map<number, Bar[]>>()
  /** symbol -> last day generated. */
  private readonly lastGenerated = new Map<string, number>()
  /** symbol -> daily history bars by day. */
  private readonly history = new Map<string, Map<number, Bar>>()

  constructor(o: SimulatedMarketDataOptions) {
    this.seed = String(o.seed ?? DEFAULT_SEED)
    if (!isTradingDay(o.startDay)) throw new Error('SimulatedMarketData: startDay must be a trading day.')
    this.startDay = istDayStart(o.startDay)
    this.byId = new Map((o.instruments ?? DEMO_INSTRUMENTS).map(i => [i.symbol, i]))
    let d = this.startDay
    for (let k = 0; k < (o.intradayHistory ?? INTRADAY_HISTORY); k++) d = previousTradingDay(d)
    this.firstMinuteDay = d
    this.dailyHistory = o.dailyHistory ?? DAILY_HISTORY
  }

  get instruments(): DemoInstrument[] {
    return [...this.byId.values()]
  }

  instrument(symbol: string): DemoInstrument {
    const i = this.byId.get(symbol)
    if (!i) throw new Error(`SimulatedMarketData: no simulated data for ${symbol}.`)
    return i
  }

  has(symbol: string): boolean {
    return this.byId.has(symbol)
  }

  /** Daily bars before the minute window, generated backward from the instrument's price. */
  private historyOf(symbol: string): Map<number, Bar> {
    let h = this.history.get(symbol)
    if (h) return h
    const ins = this.instrument(symbol)
    const days: number[] = []
    let d = this.firstMinuteDay
    for (let k = 0; k < this.dailyHistory; k++) days.unshift((d = previousTradingDay(d)))
    // Closes backward from the price at the start of the minute window.
    const closes = new Array<number>(days.length)
    let close = ins.price
    for (let i = days.length - 1; i >= 0; i--) {
      closes[i] = close
      const r = rng(hash32(`${this.seed}|${ins.symbol}|${istParts(days[i]).dateKey}|1D`))
      const block = rng(hash32(`${this.seed}|${ins.symbol}|${Math.floor(i / 20)}|regime`))()
      const drift = (block < 0.33 ? 1 : block < 0.66 ? -1 : 0) * ins.dailyVol * 0.06
      close = close / Math.exp(drift + ins.dailyVol * normal(r))
    }
    h = new Map()
    let prev = close
    for (let i = 0; i < days.length; i++) {
      const r = rng(hash32(`${this.seed}|${ins.symbol}|${istParts(days[i]).dateKey}|1Dbar`))
      const o = toTick(prev * Math.exp(normal(r) * ins.dailyVol * 0.35))
      const c = toTick(closes[i])
      const hi = Math.max(o, c, toTick(Math.max(o, c) * (1 + Math.abs(normal(r)) * ins.dailyVol * 0.6)))
      const lo = Math.min(o, c, toTick(Math.min(o, c) * (1 - Math.abs(normal(r)) * ins.dailyVol * 0.6)))
      const v = Math.round(ins.avgVolume * Math.exp(normal(r) * 0.25))
      h.set(days[i], { t: istTime(days[i], MARKET_OPEN_MIN), o, h: hi, l: lo, c, v })
      prev = closes[i]
    }
    this.history.set(symbol, h)
    return h
  }

  /** A whole session of 1-minute bars, or [] for a day before the minute window or not a trading day. */
  sessionMinutes(symbol: string, day: number): Bar[] {
    const d = istDayStart(day)
    if (d < this.firstMinuteDay || !isTradingDay(d)) return []
    let m = this.minutes.get(symbol)
    if (!m) this.minutes.set(symbol, (m = new Map()))
    const have = m.get(d)
    if (have) return have
    const ins = this.instrument(symbol)
    let next = this.lastGenerated.has(symbol) ? nextTradingDay(this.lastGenerated.get(symbol)!) : this.firstMinuteDay
    let prevClose = this.lastGenerated.has(symbol) ? m.get(this.lastGenerated.get(symbol)!)!.at(-1)!.c : ins.price
    while (next <= d) {
      const bars = generateSession(ins, next, prevClose, this.seed)
      m.set(next, bars)
      this.lastGenerated.set(symbol, next)
      prevClose = bars.at(-1)!.c
      next = nextTradingDay(next)
    }
    return m.get(d) ?? []
  }

  /** The session of `day` as one daily bar (history model before the minute window). */
  dayBar(symbol: string, day: number): Bar | null {
    const d = istDayStart(day)
    if (d < this.firstMinuteDay) return this.historyOf(symbol).get(d) ?? null
    const mins = this.sessionMinutes(symbol, d)
    return mins.length ? aggregate(mins) : null
  }

  getBars(symbol: string, timeframe: Timeframe, count: number, atTime: number): Bar[] {
    if (count <= 0) return []
    this.instrument(symbol)
    if (timeframe === '1D') {
      const closedToday = isTradingDay(atTime) && atTime >= istTime(atTime, MARKET_CLOSE_MIN)
      let d = closedToday ? istDayStart(atTime) : previousTradingDay(atTime)
      const out: Bar[] = []
      while (out.length < count) {
        const b = this.dayBar(symbol, d)
        if (!b) break
        out.push(b)
        d = previousTradingDay(d)
      }
      return out.reverse()
    }
    const minutes = TIMEFRAME_MINUTES[timeframe]
    const chunks: Bar[][] = []
    let have = 0
    for (let d = istDayStart(atTime); d >= this.firstMinuteDay && have < count; d -= DAY_MS) {
      if (!isTradingDay(d)) continue
      const bars = sessionBars(this.sessionMinutes(symbol, d), d, minutes, atTime)
      chunks.unshift(bars)
      have += bars.length
    }
    return chunks.flat().slice(-count)
  }

  /** The price at `t` inside its minute, on the tick grid; null when the market is closed. */
  getQuote(symbol: string, atTime: number): number | null {
    if (!isMarketOpen(atTime)) return null
    const bar = this.minuteAt(symbol, atTime)
    return bar ? toTick(pathPrice(bar, (atTime - bar.t) / MINUTE_MS)) : null
  }

  /** The 1-minute bar (complete or forming) that contains `t`, or null outside the session. */
  minuteAt(symbol: string, t: number): Bar | null {
    if (!isMarketOpen(t)) return null
    const day = istDayStart(t)
    const i = Math.floor((t - istTime(day, MARKET_OPEN_MIN)) / MINUTE_MS)
    return this.sessionMinutes(symbol, day)[i] ?? null
  }

  /**
   * Lowest and highest traded price between `from` and `to` (market hours
   * only), following the in-minute path; null when no session time is in between.
   */
  rangeBetween(symbol: string, from: number, to: number): { low: number; high: number } | null {
    if (to < from) return null
    let low = Infinity
    let high = -Infinity
    const first = Math.floor(from / MINUTE_MS) * MINUTE_MS
    for (let t = first; t <= to; t += MINUTE_MS) {
      const bar = this.minuteAt(symbol, t)
      if (!bar) continue
      const a = Math.max(0, (from - bar.t) / MINUTE_MS)
      const b = Math.min(1, (to - bar.t) / MINUTE_MS)
      if (b < a) continue
      for (const p of pathRange(bar, a, b)) {
        low = Math.min(low, p)
        high = Math.max(high, p)
      }
    }
    return low === Infinity ? null : { low: toTick(low), high: toTick(high) }
  }

  /** The previous session's close (the exchange's band reference), or null. */
  previousClose(symbol: string, now: number): number | null {
    return this.dayBar(symbol, previousTradingDay(now))?.c ?? null
  }

  /* ── the server's Market interface (what DhanMarket implements) ── */

  async quote(symbol: string, now: number): Promise<number | null> {
    return this.getQuote(symbol, now)
  }

  async bars(symbol: string, timeframe: Timeframe, count: number, now: number): Promise<Bar[]> {
    return this.getBars(symbol, timeframe, count, now)
  }

  /** Armed checks: completed bars at `now`. Generated data is never late, so nothing needs refreshing. */
  async latestBars(symbol: string, timeframe: Timeframe, count: number, now: number): Promise<Bar[]> {
    return this.getBars(symbol, timeframe, count, now)
  }

  /** History is generated on demand: nothing to load. */
  async prepare(_symbols: readonly string[], _requests: { timeframe: Timeframe; count: number }[], _now: number): Promise<void> {}

  start(): void {}
  stop(): void {}
}

function nextTradingDay(day: number): number {
  let d = istDayStart(day) + DAY_MS
  while (!isTradingDay(d)) d += DAY_MS
  return d
}

/** The in-minute path's turning points: open, first extreme, second extreme, close, at fractions 0, 1/3, 2/3, 1. */
function pathPoints(b: Bar): [number, number, number, number] {
  return b.c >= b.o ? [b.o, b.l, b.h, b.c] : [b.o, b.h, b.l, b.c]
}

/** The price a fraction `f` (0..1) of the way through the minute. */
export function pathPrice(b: Bar, f: number): number {
  const p = pathPoints(b)
  const x = Math.min(1, Math.max(0, f)) * 3
  const i = Math.min(2, Math.floor(x))
  return p[i] + (p[i + 1] - p[i]) * (x - i)
}

/** Prices the path touches between fractions a and b: both ends and any turning point between. */
function pathRange(b: Bar, a: number, z: number): number[] {
  const p = pathPoints(b)
  const out = [pathPrice(b, a), pathPrice(b, z)]
  for (let i = 1; i <= 2; i++) if (i / 3 > a && i / 3 < z) out.push(p[i])
  return out
}
