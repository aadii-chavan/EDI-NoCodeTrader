/**
 * A MarketFeed over real Dhan data.
 *
 * MarketFeed is synchronous, and Dhan is not. So the feed is primed first:
 * `await prime(symbols, now)` loads 1-minute bars for recent sessions and
 * daily bars for a longer history into memory. After that, `getBars` and
 * `getQuote` answer from memory, and they respect `atTime`: a replay at a
 * past time never sees a bar that closed later.
 *
 * Every intraday timeframe (1m/5m/15m/1h) is built from 1-minute bars with
 * core's sessionBars, the same code FixtureFeed uses. '1D' uses Dhan's daily
 * candles for history. If a session has closed but its daily candle hasn't
 * been loaded (for example today, after 15:30), it is built from that
 * session's 1-minute bars with core's aggregate.
 *
 * Live updates come from start()/stop(). During market hours:
 *   - LTP is polled about once a second (one Market Quote request covers every symbol).
 *   - A few seconds after each minute closes, today's 1-minute candles are fetched again.
 * Outside market hours the loop does nothing. In the sandbox LTP is not
 * available, so only the candle refresh runs.
 */
import {
  DAY_MS, MARKET_CLOSE_MIN, MARKET_OPEN_MIN, MINUTE_MS, TIMEFRAME_MINUTES, aggregate, istDayStart, istTime, isMarketOpen,
  isTradingDay, previousTradingDay, sessionBars,
} from '@nct/core'
import type { Bar, MarketFeed, Timeframe } from '@nct/core'
import type { DhanClient } from './client'
import { mergeBars } from './candles'
import type { CandleStore, Instrument } from './candles'
import { DhanError } from './errors'

export type DhanFeedOptions = {
  /** Trading sessions of 1-minute bars to load (default 10). */
  intradayDays?: number
  /** Calendar days of daily candles to load (default 400, about 270 sessions). */
  dailyDays?: number
  log?: (msg: string) => void
  /** Clock for the polling loop (tests inject one). */
  now?: () => number
  /** Seconds after a minute closes before its candle is fetched (default 3). */
  minuteGraceSec?: number
}

type Quote = { price: number; at: number }

export class DhanFeed implements MarketFeed {
  private readonly ids = new Map<string, Instrument>()
  /** symbol -> IST day -> 1-minute bars of that session (ascending). */
  private readonly minutes = new Map<string, Map<number, Bar[]>>()
  /** symbol -> Dhan daily candles (ascending, t = session open). */
  private readonly daily = new Map<string, Bar[]>()
  /** symbol -> earliest IST day whose 1-minute bars were loaded. */
  private readonly minuteFrom = new Map<string, number>()
  private readonly quotes = new Map<string, Quote>()
  /** Completed-session results of sessionBars, keyed symbol|day|minutes. */
  private readonly sessionCache = new Map<string, Bar[]>()
  private timer: ReturnType<typeof setTimeout> | null = null
  private running = false
  private lastMinuteRefresh = 0
  private ltpUnavailable = false
  private readonly log: (m: string) => void
  private readonly now: () => number

  private readonly client: Pick<DhanClient, 'ltp' | 'env'>
  private readonly store: Pick<CandleStore, 'minuteDays' | 'daily'>
  private readonly opts: DhanFeedOptions

  constructor(
    client: Pick<DhanClient, 'ltp' | 'env'>,
    store: Pick<CandleStore, 'minuteDays' | 'daily'>,
    instruments: Instrument[],
    opts: DhanFeedOptions = {},
  ) {
    this.client = client
    this.store = store
    this.opts = opts
    for (const i of instruments) this.ids.set(i.symbol, i)
    this.log = opts.log ?? (() => undefined)
    this.now = opts.now ?? Date.now
  }

  private instrument(symbol: string): Instrument {
    const ins = this.ids.get(symbol)
    if (!ins) throw new Error(`DhanFeed: ${symbol} has no Dhan security ID (resolve it first).`)
    return ins
  }

  /**
   * Loads history for `symbols` as of `now`. Must finish before getBars/getQuote are used for them.
   * `needs` overrides the constructor's history sizes for this call. History already loaded is
   * kept: priming again only adds to it.
   */
  async prime(symbols: readonly string[], now: number, needs: Pick<DhanFeedOptions, 'intradayDays' | 'dailyDays'> = {}): Promise<void> {
    const sessions = needs.intradayDays ?? this.opts.intradayDays ?? 10
    let from = istDayStart(now)
    for (let k = isTradingDay(now) ? 1 : 0; k < sessions; k++) from = previousTradingDay(from)
    const dailyFrom = istDayStart(now) - (needs.dailyDays ?? this.opts.dailyDays ?? 400) * DAY_MS
    for (const symbol of [...new Set(symbols)]) {
      const ins = this.instrument(symbol)
      const days = await this.store.minuteDays(ins, from, istDayStart(now), now)
      this.setMinuteDays(symbol, days)
      this.minuteFrom.set(symbol, Math.min(from, this.minuteFrom.get(symbol) ?? Infinity))
      this.daily.set(symbol, mergeBars(this.daily.get(symbol) ?? [], await this.store.daily(ins, dailyFrom, istDayStart(now), now)))
      const loaded = [...days.values()].filter(b => b.length).length
      this.log(`[feed] ${symbol}: ${loaded} sessions of 1m bars, ${this.daily.get(symbol)?.length ?? 0} daily bars`)
    }
  }

  private setMinuteDays(symbol: string, days: Map<number, Bar[]>) {
    let m = this.minutes.get(symbol)
    if (!m) this.minutes.set(symbol, (m = new Map()))
    for (const [d, bars] of days) {
      m.set(d, bars)
      for (const mins of Object.values(TIMEFRAME_MINUTES)) this.sessionCache.delete(`${symbol}|${d}|${mins}`)
    }
  }

  /** The session's bars at `minutes`, completed by `atTime`; whole past sessions are cached. */
  private sessionAt(symbol: string, day: number, minutes: number, atTime: number): Bar[] {
    const mins = this.minutes.get(symbol)?.get(day)
    if (!mins?.length) return []
    const closed = atTime >= istTime(day, MARKET_CLOSE_MIN)
    if (!closed) return sessionBars(mins, day, minutes, atTime)
    const key = `${symbol}|${day}|${minutes}`
    let bars = this.sessionCache.get(key)
    if (!bars) this.sessionCache.set(key, (bars = sessionBars(mins, day, minutes, atTime)))
    return bars
  }

  getBars(symbol: string, timeframe: Timeframe, count: number, atTime: number): Bar[] {
    if (count <= 0) return []
    if (timeframe === '1D') return this.dailyBars(symbol, count, atTime)
    const minutes = TIMEFRAME_MINUTES[timeframe]
    const earliest = this.minuteFrom.get(symbol) ?? Infinity
    const chunks: Bar[][] = []
    let have = 0
    for (let day = istDayStart(atTime); day >= earliest && have < count; day -= DAY_MS) {
      const bars = this.sessionAt(symbol, day, minutes, atTime)
      if (bars.length) {
        chunks.unshift(bars)
        have += bars.length
      }
    }
    return chunks.flat().slice(-count)
  }

  /** Completed daily bars: Dhan's candles, plus any closed session they lack built from its 1-minute bars. */
  private dailyBars(symbol: string, count: number, atTime: number): Bar[] {
    const closedBy = (b: Bar) => istTime(b.t, MARKET_CLOSE_MIN) <= atTime
    const out = (this.daily.get(symbol) ?? []).filter(closedBy)
    const have = new Set(out.map(b => istDayStart(b.t)))
    const extra: Bar[] = []
    for (const [day, mins] of this.minutes.get(symbol) ?? []) {
      if (have.has(day) || !mins.length || istTime(day, MARKET_CLOSE_MIN) > atTime) continue
      extra.push({ ...aggregate(mins), t: istTime(day, MARKET_OPEN_MIN) })
    }
    const all = extra.length ? [...out, ...extra].sort((a, b) => a.t - b.t) : out
    return all.slice(-count)
  }

  /**
   * The price at `atTime`, or null when the market is closed.
   *   Replay (a minute already loaded): that minute's open, the first trade at or after atTime,
   *     matching FixtureFeed.
   *   Live: the polled LTP if it is less than a minute old.
   *   Otherwise: the close of the last loaded minute of the session, if it ended within 5 minutes.
   */
  getQuote(symbol: string, atTime: number): number | null {
    if (!isMarketOpen(atTime)) return null
    const day = istDayStart(atTime)
    const mins = this.minutes.get(symbol)?.get(day) ?? []
    const minuteStart = Math.floor(atTime / MINUTE_MS) * MINUTE_MS
    const bar = findBar(mins, minuteStart)
    if (bar) return bar.o
    const q = this.quotes.get(symbol)
    if (q && Math.abs(atTime - q.at) <= MINUTE_MS) return q.price
    const last = mins.at(-1)
    if (last && last.t < atTime && atTime - (last.t + MINUTE_MS) <= 5 * MINUTE_MS) return last.c
    return null
  }

  /** Start time of the latest 1-minute bar loaded for `symbol` on `now`'s day, or null. */
  latestMinute(symbol: string, now: number): number | null {
    return this.minutes.get(symbol)?.get(istDayStart(now))?.at(-1)?.t ?? null
  }

  /**
   * Fetches today's 1-minute candles of `symbols` again (one Data API request
   * each, through the same rate-limited client as everything else). Only
   * today: history already loaded is not fetched again.
   */
  async refreshToday(symbols: readonly string[], now: number): Promise<void> {
    const day = istDayStart(now)
    for (const s of [...new Set(symbols)]) this.setMinuteDays(s, await this.store.minuteDays(this.instrument(s), day, day, now))
  }

  /** Last polled LTP of a symbol (for display and checks). */
  lastQuote(symbol: string): Quote | null {
    return this.quotes.get(symbol) ?? null
  }

  /** Starts the live loop (about once a second). Prime first. */
  start(): void {
    if (this.running) return
    this.running = true
    const loop = async () => {
      if (!this.running) return
      try {
        await this.tick()
      } catch (e) {
        this.log(`[feed] poll failed: ${(e as Error).message}`)
      }
      if (this.running) this.timer = setTimeout(loop, 1000)
    }
    void loop()
  }

  stop(): void {
    this.running = false
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }

  /**
   * One poll: LTP for every primed symbol, and a 1-minute candle refresh once
   * per minute after the minute's close. Does nothing outside market hours,
   * except one refresh just after 15:30 to pick up the session's last minute.
   */
  async tick(): Promise<void> {
    const now = this.now()
    const symbols = [...this.minutes.keys()]
    if (!symbols.length) return
    const day = istDayStart(now)
    const close = istTime(day, MARKET_CLOSE_MIN)
    const graceMs = (this.opts.minuteGraceSec ?? 3) * 1000
    const open = isMarketOpen(now)
    const justClosed = isTradingDay(now) && now >= close && now < close + 2 * MINUTE_MS
    if (!open && !justClosed) return

    if (open && !this.ltpUnavailable) await this.pollLtp(symbols, now)

    // The newest minute that has closed, refreshed once its grace period has passed.
    const minute = Math.min(Math.floor((now - graceMs) / MINUTE_MS) * MINUTE_MS, close)
    if (minute > this.lastMinuteRefresh) {
      this.lastMinuteRefresh = minute
      for (const s of symbols) {
        const days = await this.store.minuteDays(this.instrument(s), day, day, now)
        this.setMinuteDays(s, days)
      }
    }
  }

  /**
   * Fetches the LTP of `symbols` now (one Market Quote request, rate-limited
   * like the loop's). Does nothing once LTP is known to be unavailable.
   */
  async pollQuotes(symbols: readonly string[]): Promise<void> {
    if (!this.ltpUnavailable && symbols.length) await this.pollLtp([...symbols], this.now())
  }

  private async pollLtp(symbols: string[], now: number) {
    try {
      const ids = symbols.map(s => this.instrument(s).securityId)
      const prices = await this.client.ltp('NSE_EQ', ids)
      for (const s of symbols) {
        const p = prices.get(this.instrument(s).securityId)
        if (p !== undefined) this.quotes.set(s, { price: p, at: now })
      }
    } catch (e) {
      if (e instanceof DhanError && (e.kind === 'unavailable' || e.kind === 'not_subscribed' || e.kind === 'auth')) {
        // Won't fix itself by retrying every second: stop polling LTP and say why, once.
        this.ltpUnavailable = true
        this.log(`[feed] LTP polling off: ${e.message}`)
      } else throw e
    }
  }
}

/** Binary search for the bar stamped exactly `t` in an ascending list. */
function findBar(bars: Bar[], t: number): Bar | null {
  let lo = 0
  let hi = bars.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (bars[mid].t === t) return bars[mid]
    if (bars[mid].t < t) lo = mid + 1
    else hi = mid - 1
  }
  return null
}

/**
 * How much history a set of bar requests needs, as DhanFeedOptions: sessions
 * of 1-minute bars for intraday requests and calendar days of daily candles.
 * `requests` are (timeframe, count) pairs, such as historyFor() per condition.
 */
export function historyNeeds(requests: { timeframe: Timeframe; count: number }[], replaySessions: number): Pick<DhanFeedOptions, 'intradayDays' | 'dailyDays'> {
  let sessions = replaySessions + 1
  let dailyBars = 0
  for (const r of requests) {
    if (r.timeframe === '1D') dailyBars = Math.max(dailyBars, r.count)
    else {
      const perSession = Math.ceil(375 / TIMEFRAME_MINUTES[r.timeframe])
      sessions = Math.max(sessions, replaySessions + Math.ceil(r.count / perSession) + 1)
    }
  }
  // About 250 sessions a year in 365 days, plus slack for holidays.
  const dailyDays = Math.max(60, Math.ceil(((dailyBars + replaySessions) * 365) / 245) + 15)
  return { intradayDays: sessions, dailyDays }
}
