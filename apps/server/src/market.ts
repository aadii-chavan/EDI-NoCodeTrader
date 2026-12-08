/**
 * Quotes and bars for the API, from one shared DhanFeed. A symbol is primed
 * the first time it is asked for. The feed's live loop (LTP about once a
 * second, a 1-minute candle refresh each minute, market hours only) runs
 * between start() and stop().
 */
import { MINUTE_MS, isMarketOpen } from '@nct/core'
import type { Bar, Timeframe } from '@nct/core'
import type { CandleStore, Instrument } from './dhan/candles'
import type { DhanClient } from './dhan/client'
import { DhanFeed } from './dhan/DhanFeed'
import type { DhanFeedOptions } from './dhan/DhanFeed'
import { historyNeeds } from './dhan/DhanFeed'

export interface Market {
  /** Price now, or null when the feed has none (closed market or no recent data). */
  quote(symbol: string, now: number): Promise<number | null>
  /** The last `count` completed bars at `now`. */
  bars(symbol: string, timeframe: Timeframe, count: number, now: number): Promise<Bar[]>
}

/**
 * The best "last price" for a symbol: the live quote while the market is
 * open, else the close of the last completed 1-minute bar, else the last
 * daily close. null when none is known.
 */
export async function lastPrice(market: Market, symbol: string, now: number): Promise<number | null> {
  if (isMarketOpen(now)) {
    const q = await market.quote(symbol, now)
    if (q !== null) return q
  }
  const m = (await market.bars(symbol, '1m', 1, now))[0]
  if (m) return m.c
  return (await market.bars(symbol, '1D', 1, now))[0]?.c ?? null
}

/** A quote from the live loop younger than this is used as is; an older one is refreshed first. */
const FRESH_MS = 5_000

export class DhanMarket implements Market {
  private feed: DhanFeed | null = null
  private readonly primed = new Map<string, Promise<void>>()
  private running = false
  private readonly deps: {
    client: Pick<DhanClient, 'ltp' | 'env'>
    store: Pick<CandleStore, 'minuteDays' | 'daily'>
    instruments: () => Promise<Instrument[]>
    log?: (m: string) => void
    /** History to load per symbol (default: DhanFeed's). */
    feed?: Pick<DhanFeedOptions, 'intradayDays' | 'dailyDays'>
  }

  constructor(deps: DhanMarket['deps']) {
    this.deps = deps
  }

  private async ready(symbol: string, now: number): Promise<DhanFeed> {
    if (!this.feed) {
      this.feed = new DhanFeed(this.deps.client, this.deps.store, await this.deps.instruments(), { ...this.deps.feed, log: this.deps.log })
      if (this.running) this.feed.start()
    }
    const feed = this.feed
    let p = this.primed.get(symbol)
    if (!p) {
      p = feed.prime([symbol], now)
      this.primed.set(symbol, p)
      // A failed prime (network, expired token) is retried on the next request.
      p.catch(() => this.primed.delete(symbol))
    }
    await p
    return feed
  }

  async quote(symbol: string, now: number): Promise<number | null> {
    const feed = await this.ready(symbol, now)
    const q = feed.lastQuote(symbol)
    if (!q || now - q.at > FRESH_MS) await feed.pollQuotes([symbol])
    return feed.getQuote(symbol, now)
  }

  async bars(symbol: string, timeframe: Timeframe, count: number, now: number): Promise<Bar[]> {
    return (await this.ready(symbol, now)).getBars(symbol, timeframe, count, now)
  }

  /** Loads the history `requests` need for `symbols` (once; later calls only add what is missing). */
  async prepare(symbols: readonly string[], requests: { timeframe: Timeframe; count: number }[], now: number): Promise<void> {
    for (const s of symbols) await this.ready(s, now)
    await this.feed!.prime(symbols, now, historyNeeds(requests, 0))
  }

  /**
   * Completed bars for an armed check: from memory, after refreshing today's
   * 1-minute candles of `symbol` only if the minute that just closed is
   * missing (the feed's own loop refreshes about 3 s after each minute, so
   * this usually fetches once per check, sometimes not at all).
   */
  async latestBars(symbol: string, timeframe: Timeframe, count: number, now: number): Promise<Bar[]> {
    const feed = await this.ready(symbol, now)
    if (timeframe !== '1D' && isMarketOpen(now - MINUTE_MS)) {
      const closed = Math.floor(now / MINUTE_MS) * MINUTE_MS - MINUTE_MS
      if ((feed.latestMinute(symbol, now) ?? -Infinity) < closed) await feed.refreshToday([symbol], now)
    }
    return feed.getBars(symbol, timeframe, count, now)
  }

  start(): void {
    this.running = true
    this.feed?.start()
  }

  stop(): void {
    this.running = false
    this.feed?.stop()
  }
}
