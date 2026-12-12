/**
 * Builds the OrderManager for the server and the order-test script. This is
 * the only place a DhanBroker is created, and the broker is handed only to
 * the OrderManager. Its client and client ID come from `dhan` and `config`,
 * which were built from one DHAN_ENV choice: the sandbox path holds only
 * sandbox credentials and URL, the live path only live ones.
 */
import type { Config } from '../config'
import type { DhanServices } from '../dhan/setup'
import { lastPrice } from '../market'
import type { Market } from '../market'
import { DhanBroker } from './brokers'
import { OrderManager } from './manager'
import { JsonFileOrderStore } from './store'

export function createOrderManager(o: {
  config: Config
  dhan: DhanServices
  market: Market
  log: (m: string) => void
  redact: (s: string) => string
  /** Test hooks: clock, kill-switch environment and file check. */
  now?: () => number
  env?: Record<string, string | undefined>
  exists?: (path: string) => boolean
}): OrderManager {
  if (!o.config.credentials) throw new Error('Dhan credentials are required for the order path.')
  return new OrderManager({
    broker: new DhanBroker(o.dhan.client, o.config.credentials.clientId),
    config: { env: o.config.env, dryRun: o.config.dryRun, demo: o.config.demo },
    store: new JsonFileOrderStore(o.config.cacheDir),
    resolve: async symbol => {
      const [r] = await o.dhan.resolve([symbol])
      return { securityId: r.securityId, tick: r.tick }
    },
    lastPrice: (symbol, now) => lastPrice(o.market, symbol, now),
    log: o.log,
    redact: o.redact,
    now: o.now,
    env: o.env,
    exists: o.exists,
  })
}
