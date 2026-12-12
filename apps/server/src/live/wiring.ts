/**
 * Builds the LiveRunService the server and scripts/live-start.ts share, so a
 * run started from the script takes exactly the path POST /live-runs takes.
 */
import type { DhanEnv } from '../config'
import { historyFor } from '@nct/core'
import { lastPrice } from '../market'
import type { DhanMarket, Market } from '../market'
import type { OrderManager } from '../orders/manager'
import { JsonFileLiveRunStore, LiveRunService } from './service'
import type { LiveRunStore, Schedule } from './service'

export function createLiveRunService(o: {
  config: { env: DhanEnv; dryRun: boolean; demo?: boolean; cacheDir: string }
  dhan: { resolve(symbols: readonly string[]): Promise<{ tick: number | null }[]> }
  /** Quotes and bars; with latestBars/prepare (DhanMarket) armed checks use fresh bars and preload history. */
  market: Market & Partial<Pick<DhanMarket, 'latestBars' | 'prepare'>>
  orders: OrderManager
  log: (m: string) => void
  redact: (s: string) => string
  now?: () => number
  schedule?: Schedule
  /** The run store (default: JSON files under cacheDir/live-runs). */
  store?: LiveRunStore
}): LiveRunService {
  return new LiveRunService({
    store: o.store ?? new JsonFileLiveRunStore(o.config.cacheDir), config: o.config, redact: o.redact, schedule: o.schedule,
    deps: {
      orders: o.orders, now: o.now ?? Date.now, log: o.log,
      lastPrice: (symbol, now) => lastPrice(o.market, symbol, now),
      tick: async symbol => (await o.dhan.resolve([symbol]))[0]?.tick ?? null,
      bars: (symbol, tf, count, now) => (o.market.latestBars ? o.market.latestBars(symbol, tf, count, now) : o.market.bars(symbol, tf, count, now)),
      prepare: async (spec, now) => {
        const symbols = [...new Set(spec.conditions.flatMap(c => (c.kind === 'compare' ? [c.symbol, c.symbol2] : [c.symbol])))]
        await o.market.prepare?.(symbols, spec.conditions.map(c => ({ timeframe: c.timeframe, count: historyFor(c) })), now)
      },
    },
  })
}
