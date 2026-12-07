/**
 * API server entry point:  npm start -w apps/server
 * Binds to 127.0.0.1 only (PORT, default 8787). Refuses to start without
 * NCT_API_TOKEN. Logs method, path, status and time per request; never
 * headers, query strings, tokens or the client ID.
 */
import { serve } from '@hono/node-server'
import { createApp } from './api/app'
import { describeConfig, loadApiSettings, loadConfig, redact, secretsOf } from './config'
import { dhanServices, redactingLog } from './dhan/setup'
import { DhanMarket } from './market'
import { paperRunOnRealData, specSymbols } from './paperRun'
import { RunService } from './runs/service'
import { JsonFileRunStore } from './runs/store'
import { createOrderManager } from './orders/wiring'
import { JsonFileLiveRunStore, LiveRunService } from './live/service'
import { lastPrice } from './market'

async function main() {
  const config = loadConfig()
  let api
  try {
    api = loadApiSettings()
  } catch (e) {
    console.error(`[nct] ${(e as Error).message}`)
    process.exit(1)
  }
  console.log(describeConfig(config))
  const log = redactingLog(config)
  const secrets = [...secretsOf(config), api.token]
  const scrub = (s: string) => redact(s, secrets)

  const store = new JsonFileRunStore(config.cacheDir)
  const dhan = dhanServices(config, log)
  if (!dhan) log(`[nct] Dhan routes disabled until ${config.missing.join(' and ')} are set.`)

  const market = dhan ? new DhanMarket({ client: dhan.client, store: dhan.store, instruments: () => dhan.resolve(), log }) : null
  const runs = dhan
    ? new RunService({
      store, log, redact: scrub,
      execute: async (spec, now) => paperRunOnRealData(spec, { client: dhan.client, store: dhan.store, instruments: await dhan.resolve(specSymbols(spec)), log }, now),
    })
    : null
  const recovered = await runs?.recover()
  if (recovered) log(`[runs] marked ${recovered} unfinished run(s) from a previous start as failed`)

  const orders = dhan && market ? createOrderManager({ config, dhan, market, log, redact: scrub }) : null
  const live = dhan && market && orders
    ? new LiveRunService({
      store: new JsonFileLiveRunStore(config.cacheDir), config, redact: scrub,
      deps: {
        orders, now: Date.now, log,
        lastPrice: (symbol, now) => lastPrice(market, symbol, now),
        tick: async symbol => (await dhan.resolve([symbol]))[0].tick,
      },
    })
    : null
  // Never resume anything automatically: runs left in progress need a person.
  await live?.recover()
  const app = createApp({ config, apiToken: api.token, market, runs, orders, live, store, redact: scrub, log, logRequests: true })

  market?.start()
  const server = serve({ fetch: app.fetch, hostname: api.host, port: api.port }, info => {
    log(`[nct] API listening on http://${info.address}:${info.port}`)
  })
  const shutdown = () => {
    market?.stop()
    server.close()
    process.exit(0)
  }
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
}

main().catch(e => {
  console.error(redact(`[nct] ${(e as Error)?.stack ?? String(e)}`, secretsOf(loadConfig())))
  process.exit(1)
})
