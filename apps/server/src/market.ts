/**
 * Quotes and bars for the API, from one shared DhanFeed. A symbol is primed
 * the first time it is asked for. The feed's live loop (LTP about once a
 * second, a 1-minute candle refresh each minute, market hours only) runs
 * between start() and stop().
 */
import type { Bar, Timeframe } from '@nct/core'
import type { CandleStore, Instrument } from './dhan/candles'
import type { DhanClient } from './dhan/client'
import { DhanFeed } from './dhan/DhanFeed'

export interface Market {
  /** Price now, or null when the feed has none (closed market or no recent data). */
  quote(symbol: string, now: number): Promise<number | null>
  /** The last `count` completed bars at `now`. */
  bars(symbol: string, timeframe: Timeframe, count: number, now: number): Promise<Bar[]>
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
  }

  constructor(deps: DhanMarket['deps']) {
    this.deps = deps
  }

  private async ready(symbol: string, now: number): Promise<DhanFeed> {
    if (!this.feed) {
      this.feed = new DhanFeed(this.deps.client, this.deps.store, await this.deps.instruments(), { log: this.deps.log })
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

  start(): void {
    this.running = true
    this.feed?.start()
  }

  stop(): void {
    this.running = false
    this.feed?.stop()
  }
}
