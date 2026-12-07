/**
 * Market data behind an interface, so a broker feed (e.g. Kite) can replace
 * the fixture without touching the engine.
 */
import type { Bar } from './types'
import type { Timeframe } from '../state/conditions'
import type { Instrument } from '../data/instruments'
import {
  DAY_MS, MARKET_CLOSE_MIN, MARKET_OPEN_MIN, MINUTE_MS, SESSION_MINUTES, istDayStart, istParts, istTime,
  isMarketOpen, isTradingDay, previousTradingDay,
} from './market'
import { rng } from '../lib/format'

export interface MarketFeed {
  /**
   * The last `count` COMPLETED bars at or before `atTime`, for every
   * timeframe: a bar is returned only once it has closed, and '1D' never
   * includes today's session before 15:30.
   */
  getBars(symbol: string, timeframe: Timeframe, count: number, atTime: number): Bar[]
  /** The first traded price at or after `atTime`, or null when the market is closed. */
  getQuote(symbol: string, atTime: number): number | null
}

const TF_MINUTES: Record<Exclude<Timeframe, '1D'>, number> = { '1m': 1, '5m': 5, '15m': 15, '1h': 60 }
/** How far back (calendar days) intraday getBars will look for history. */
const MAX_LOOKBACK_DAYS = 800
/** Most daily bars of history the fixture serves (about eight years). */
const MAX_DAILY_BARS = 2000
/** Days of 1-minute paths kept in memory (least recently used are evicted). */
const MINUTE_CACHE_DAYS = 96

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
  /** LRU of 1-minute paths, keyed symbol|day. */
  private readonly cache = new Map<string, Bar[]>()
  /** One aggregate bar per completed symbol-day (small: no minute data kept). */
  private readonly daily = new Map<string, Bar>()
  /** Daily history ending at a given last completed day, keyed symbol|day (newest first, grown on demand). */
  private readonly dailyHistory = new Map<string, { newestFirst: Bar[]; next: number }>()
  private readonly seed: number

  constructor(instruments: Instrument[], seed = 1) {
    this.ref = new Map(instruments.map(i => [i.symbol, i.refPrice]))
    this.seed = seed
  }

  /** All 375 one-minute bars of a trading day (IST midnight `day`). */
  minuteBars(symbol: string, day: number): Bar[] {
    const key = `${symbol}|${day}`
    const hit = this.cache.get(key)
    if (hit) {
      // refresh its LRU position
      this.cache.delete(key)
      this.cache.set(key, hit)
      return hit
    }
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
    if (this.cache.size > MINUTE_CACHE_DAYS) this.cache.delete(this.cache.keys().next().value as string)
    return bars
  }

  /** The whole session of `day` as one daily bar. */
  private dayBar(symbol: string, day: number): Bar {
    const key = `${symbol}|${day}`
    let bar = this.daily.get(key)
    if (!bar) {
      bar = aggregate(this.minuteBars(symbol, day))
      this.daily.set(key, bar)
    }
    return bar
  }

  /** The last `count` completed daily bars, oldest first, ending with the last session closed by `atTime`. */
  private dailyBars(symbol: string, atTime: number, count: number): Bar[] {
    const want = Math.min(count, MAX_DAILY_BARS)
    const closedToday = isTradingDay(atTime) && atTime >= istTime(atTime, MARKET_CLOSE_MIN)
    const last = closedToday ? istDayStart(atTime) : previousTradingDay(atTime)
    const key = `${symbol}|${last}`
    let entry = this.dailyHistory.get(key)
    if (!entry) {
      entry = { newestFirst: [], next: last }
      this.dailyHistory.set(key, entry)
      if (this.dailyHistory.size > 32) this.dailyHistory.delete(this.dailyHistory.keys().next().value as string)
    }
    // Extended lazily, only as far back as anyone has asked for.
    while (entry.newestFirst.length < want) {
      entry.newestFirst.push(this.dayBar(symbol, entry.next))
      entry.next = previousTradingDay(entry.next)
    }
    return entry.newestFirst.slice(0, want).reverse()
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
    if (timeframe === '1D') return this.dailyBars(symbol, atTime, count)
    const chunks: Bar[][] = []
    let have = 0
    let day = istDayStart(atTime)
    for (let n = 0; n < MAX_LOOKBACK_DAYS && have < count; n++, day -= DAY_MS) {
      if (!isTradingDay(day)) continue
      const bars = this.dayBars(symbol, day, TF_MINUTES[timeframe], atTime)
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
