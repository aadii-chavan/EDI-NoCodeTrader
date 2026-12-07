/**
 * Builds the LiveRunService the server and scripts/live-start.ts share, so a
 * run started from the script takes exactly the path POST /live-runs takes.
 */
import type { DhanEnv } from '../config'
import { lastPrice } from '../market'
import type { Market } from '../market'
import type { OrderManager } from '../orders/manager'
import { JsonFileLiveRunStore, LiveRunService } from './service'
import type { Schedule } from './service'

export function createLiveRunService(o: {
  config: { env: DhanEnv; dryRun: boolean; cacheDir: string }
  dhan: { resolve(symbols: readonly string[]): Promise<{ tick: number | null }[]> }
  market: Market
  orders: OrderManager
  log: (m: string) => void
  redact: (s: string) => string
  now?: () => number
  schedule?: Schedule
}): LiveRunService {
  return new LiveRunService({
    store: new JsonFileLiveRunStore(o.config.cacheDir), config: o.config, redact: o.redact, schedule: o.schedule,
    deps: {
      orders: o.orders, now: o.now ?? Date.now, log: o.log,
      lastPrice: (symbol, now) => lastPrice(o.market, symbol, now),
      tick: async symbol => (await o.dhan.resolve([symbol]))[0]?.tick ?? null,
    },
  })
}
