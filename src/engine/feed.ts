/**
 * Market data behind an interface, so a broker feed (e.g. Kite) can replace
 * the fixture without touching the engine.
 */
import type { Bar } from './types'
import type { Timeframe } from '../state/conditions'
import type { Instrument } from '../data/instruments'
import {
  DAY_MS, MARKET_CLOSE_MIN, MARKET_OPEN_MIN, MINUTE_MS, SESSION_MINUTES, istDayStart, istParts,
  isMarketOpen, isTradingDay,
} from './market'
import { rng } from '../lib/format'

export interface MarketFeed {
  /**
   * The last `count` bars at or before `atTime`. Intraday timeframes return
   * completed bars only; '1D' returns completed days plus today's bar so far.
   */
  getBars(symbol: string, timeframe: Timeframe, count: number, atTime: number): Bar[]
  /** The first traded price at or after `atTime`, or null when the market is closed. */
  getQuote(symbol: string, atTime: number): number | null
}

const TF_MINUTES: Record<Exclude<Timeframe, '1D'>, number> = { '1m': 1, '5m': 5, '15m': 15, '1h': 60 }
/** How far back getBars will look for history. */
const MAX_LOOKBACK_DAYS = 800

function strSeed(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  return h >>> 0
}

function aggregate(bars: Bar[]): Bar {
  let h = -Infinity
  let l = Infinity
  let v = 0
  for (const b of bars) {
    h = Math.max(h, b.h)
    l = Math.min(l, b.l)
    v += b.v
  }
  return { t: bars[0].t, o: bars[0].o, h, l, c: bars[bars.length - 1].c, v }
}

/**
 * Deterministic synthetic market: each (symbol, trading day) gets its own
 * seeded 1-minute path, so the same inputs always give the same bars. Days
 * are independent (each opens near a slow seeded drift around the
 * instrument's reference price), which keeps random access cheap.
 */
export class FixtureFeed implements MarketFeed {
  private readonly ref: Map<string, number>
  private readonly cache = new Map<string, Bar[]>()
  private readonly seed: number

  constructor(instruments: Instrument[], seed = 1) {
    this.ref = new Map(instruments.map(i => [i.symbol, i.refPrice]))
    this.seed = seed
  }

  /** All 375 one-minute bars of a trading day (IST midnight `day`). */
  minuteBars(symbol: string, day: number): Bar[] {
    const key = `${symbol}|${day}`
    const hit = this.cache.get(key)
    if (hit) return hit
    const ref = this.ref.get(symbol) ?? 1000
    const s = strSeed(symbol)
    const k = Math.round(day / DAY_MS)
    const r = rng((s % 100_000) * 7919 + k * 104_729 + this.seed)
    const phase = (s % 1000) / 159
    let px = ref * (1 + 0.05 * Math.sin(k / 19 + phase) + 0.025 * Math.sin(k / 6.1 + 2 * phase) + (r() - 0.5) * 0.01)
    const open = px
    const sigma = 0.0009
    const baseVol = 4e8 / ref
    const bars: Bar[] = []
    for (let m = 0; m < SESSION_MINUTES; m++) {
      const o = px
      // random walk with a gentle pull back towards the day's open
      px = px * (1 + (r() - 0.5) * 2 * sigma * 1.7 - (px - open) / open * 0.002)
      const c = px
      const h = Math.max(o, c) * (1 + r() * sigma * 0.6)
      const l = Math.min(o, c) * (1 - r() * sigma * 0.6)
      const u = (m - SESSION_MINUTES / 2) / (SESSION_MINUTES / 2)
      const spike = r() < 0.04 ? 2.5 + r() * 2 : 1
      const v = Math.round(baseVol * (0.6 + 0.8 * u * u) * (0.7 + r() * 0.6) * spike)
      bars.push({ t: day + (MARKET_OPEN_MIN + m) * MINUTE_MS, o, h, l, c, v })
    }
    this.cache.set(key, bars)
    return bars
  }

  /** Bars of one day at an intraday timeframe, completed by `atTime`. */
  private dayBars(symbol: string, day: number, minutes: number, atTime: number): Bar[] {
    const mins = this.minuteBars(symbol, day)
    const out: Bar[] = []
    for (let k = 0; k < mins.length; k += minutes) {
      const group = mins.slice(k, k + minutes)
      const end = group[0].t + minutes * MINUTE_MS
      const sessionEnd = day + MARKET_CLOSE_MIN * MINUTE_MS
      if (Math.min(end, sessionEnd) > atTime) break
      out.push(minutes === 1 ? group[0] : aggregate(group))
    }
    return out
  }

  getBars(symbol: string, timeframe: Timeframe, count: number, atTime: number): Bar[] {
    if (count <= 0) return []
    const chunks: Bar[][] = []
    let have = 0
    let day = istDayStart(atTime)
    for (let n = 0; n < MAX_LOOKBACK_DAYS && have < count; n++, day -= DAY_MS) {
      if (!isTradingDay(day)) continue
      let bars: Bar[]
      if (timeframe === '1D') {
        const done = this.dayBars(symbol, day, 1, atTime)
        bars = done.length ? [aggregate(done)] : []
      } else {
        bars = this.dayBars(symbol, day, TF_MINUTES[timeframe], atTime)
      }
      if (bars.length) {
        chunks.unshift(bars)
        have += bars.length
      }
    }
    return chunks.flat().slice(-count)
  }

  getQuote(symbol: string, atTime: number): number | null {
    if (!isMarketOpen(atTime)) return null
    const m = Math.floor(istParts(atTime).minutes) - MARKET_OPEN_MIN
    return this.minuteBars(symbol, istDayStart(atTime))[m].o
  }
}
