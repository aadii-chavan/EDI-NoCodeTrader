/**
 * API server entry point:  npm start -w apps/server
 * Binds to 127.0.0.1 only (PORT, default 8787). Refuses to start without
 * NCT_API_TOKEN. Logs method, path, status and time per request; never
 * headers, query strings, tokens or the client ID.
 */
import { AccountService } from './account/service'
import { serve } from '@hono/node-server'
import { createApp } from './api/app'
import { describeConfig, loadApiSettings, loadConfig, modeLabel, redact, secretsOf } from './config'
import type { ApiSettings, Config } from './config'
import { mountDemoRoutes } from './demo/routes'
import { DemoRuntime, demoSettings } from './demo/runtime'
import { dhanServices, redactingLog } from './dhan/setup'
import { DhanMarket } from './market'
import { paperRunOnRealData, specSymbols } from './paperRun'
import { RunService } from './runs/service'
import { JsonFileRunStore } from './runs/store'
import { createOrderManager } from './orders/wiring'
import { createLiveRunService } from './live/wiring'
import { equitiesLoader } from './dhan/equitiesLoader'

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

  if (config.demo) return startDemo(config, api, log, scrub)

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
  const live = dhan && market && orders ? createLiveRunService({ config, dhan, market, orders, log, redact: scrub }) : null
  // Never resume anything automatically: runs left in progress need a person.
  await live?.recover()
  // Stock search reads the public instrument master: it works without Dhan credentials.
  const equities = equitiesLoader({ cacheDir: config.cacheDir, log })
  const account = dhan ? new AccountService({ read: path => dhan.client.accountRead(path), redact: s => dhan.client.redactSecrets(scrub(s)) }) : null
  const app = createApp({ config, apiToken: api.token, market, runs, orders, live, account, equities, store, redact: scrub, log, logRequests: true })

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

/**
 * DEMO_MODE: the same API app over the offline demo (replay clock,
 * SimulatedMarketData, SimulatedBroker). No Dhan client, no DHAN_*
 * credential, no instrument-master download.
 */
async function startDemo(config: Config, api: ApiSettings, log: (m: string) => void, scrub: (s: string) => string) {
  if (modeLabel(config) !== 'SIMULATED' || config.credentials || !config.demo) {
    // Unreachable by construction (loadConfig); checked anyway so a future edit fails closed.
    console.error('[nct] DEMO_MODE fail-closed check failed: refusing to start.')
    process.exit(1)
  }
  const settings = demoSettings(process.env, config.cacheDir)
  const rt = await DemoRuntime.create({ settings, log, redact: scrub })
  log(`[demo] seed ${settings.seed}, replay from ${settings.date} at ${rt.clock.speed}x; market time now ${new Date(rt.clock.now()).toISOString()}`)
  const app = createApp({
    config, apiToken: api.token, redact: scrub, log, logRequests: process.env.DEMO_LOG_REQUESTS === 'true',
    // Getters: a demo reset swaps every service, and the routes always use the current one.
    get market() { return rt.market },
    get runs() { return rt.runs },
    get orders() { return rt.orders },
    get live() { return rt.live },
    get account() { return rt.account },
    get store() { return rt.runStore },
    equities: async () => rt.equities(),
    now: () => rt.clock.now(),
    demo: () => rt.info(),
  })
  mountDemoRoutes(app, rt)
  rt.startClockSaver()
  const server = serve({ fetch: app.fetch, hostname: api.host, port: api.port }, info => {
    log(`[nct] DEMO API listening on http://${info.address}:${info.port} (offline: no broker network calls)`)
  })
  const shutdown = () => {
    rt.stop()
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
