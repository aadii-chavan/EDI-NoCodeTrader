/**
 * Wiring for the scripts: config -> client -> instruments -> candle store.
 * Prints the active mode (never a secret) and exits with a clear message
 * when credentials are missing.
 */
import { describeConfig, loadConfig, redact, secretsOf } from '../config'
import type { Config } from '../config'
import { CandleStore } from './candles'
import { DhanClient } from './client'
import { loadNseEquities, resolveSymbols } from './instruments'
import type { Resolved } from './instruments'

export type Setup = { config: Config; client: DhanClient; store: CandleStore; resolved: Map<string, Resolved>; log: (m: string) => void }

export async function setup(symbols: readonly string[]): Promise<Setup> {
  const config = loadConfig()
  console.log(describeConfig(config))
  const secrets = secretsOf(config)
  const log = (m: string) => console.log(redact(m, secrets))
  if (!config.credentials) {
    console.error(`[nct] Set ${config.missing.join(' and ')} in the environment to call Dhan (${config.env}).`)
    process.exit(2)
  }
  const client = new DhanClient({ env: config.env, baseUrl: config.baseUrl, credentials: config.credentials, onWarn: log })
  const store = new CandleStore(client, config.cacheDir, log)
  const equities = await loadNseEquities({ cacheDir: config.cacheDir, now: Date.now(), log })
  const resolved = resolveSymbols(symbols, equities)
  for (const r of resolved.values()) log(`[dhan] ${r.symbol} -> NSE_EQ ${r.securityId} (${r.tradingSymbol})`)
  return { config, client, store, resolved, log }
}

/** Runs a script's main, printing a redacted error and exiting 1 on failure. */
export function runMain(main: () => Promise<void>) {
  main().catch((e: unknown) => {
    const secrets = secretsOf(loadConfig())
    console.error(redact(`[nct] ${(e as Error)?.stack ?? String(e)}`, secrets))
    process.exit(1)
  })
}
