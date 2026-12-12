/**
 * Wiring shared by the scripts and the API server:
 * config -> client -> candle store -> instrument resolver.
 * Prints the active mode (never a secret).
 */
import { INSTRUMENTS } from '@nct/core'
import { describeConfig, loadConfig, redact, secretsOf } from '../config'
import type { Config } from '../config'
import { CandleStore } from './candles'
import { DhanClient } from './client'
import type { FetchLike } from './client'
import { loadSymbols } from './instruments'
import type { Resolved } from './instruments'

export type DhanServices = {
  client: DhanClient
  store: CandleStore
  /**
   * Dhan IDs (and tick sizes) for `symbols` (default: every core instrument), from the small
   * symbol file; the instrument master is read only when that file is stale or lacks a symbol.
   */
  resolve: (symbols?: readonly string[]) => Promise<Resolved[]>
}

/** A log function that strips the configured secrets. */
export const redactingLog = (config: Config, write: (m: string) => void = m => console.log(m)) => {
  const secrets = secretsOf(config)
  return (m: string) => write(redact(m, secrets))
}

/** Dhan client, store and resolver for `config`, or null when its credentials are missing. */
export function dhanServices(config: Config, log: (m: string) => void, opts: { fetch?: FetchLike } = {}): DhanServices | null {
  // DEMO_MODE never builds a Dhan client (and its config carries no credentials).
  if (config.demo || !config.credentials) return null
  // Environment, base URL and credentials all come from the same DHAN_ENV choice in config.ts.
  const client = new DhanClient({ env: config.env, baseUrl: config.baseUrl, credentials: config.credentials, onWarn: log, fetch: opts.fetch })
  const store = new CandleStore(client, config.cacheDir, log)
  const known = new Map<string, Resolved>()
  // One lookup at a time, so concurrent first requests read the master at most once.
  let chain: Promise<unknown> = Promise.resolve()
  const resolve = (symbols: readonly string[] = INSTRUMENTS.map(i => i.symbol)): Promise<Resolved[]> => {
    const next = chain.then(async () => {
      const missing = symbols.filter(s => !known.has(s))
      if (missing.length) {
        const found = await loadSymbols({ cacheDir: config.cacheDir, now: Date.now(), symbols: missing, log, fetch: opts.fetch })
        for (const [s, r] of found) known.set(s, r)
      }
      return symbols.map(s => known.get(s)!)
    })
    chain = next.catch(() => undefined)
    return next
  }
  return { client, store, resolve }
}

export type Setup = DhanServices & { config: Config; instruments: Resolved[]; log: (m: string) => void }

/** For the scripts: prints the mode, exits 2 without credentials, resolves `symbols`. */
export async function setup(symbols: readonly string[]): Promise<Setup> {
  const config = loadConfig()
  console.log(describeConfig(config))
  const log = redactingLog(config)
  if (config.demo) {
    console.error('[nct] DEMO_MODE is on: this script talks to Dhan, so it does not run. Use npm run demo:local or npm run demo:showcase.')
    process.exit(2)
  }
  const services = dhanServices(config, log)
  if (!services) {
    console.error(`[nct] Set ${config.missing.join(' and ')} in the environment to call Dhan (${config.env}).`)
    process.exit(2)
  }
  const instruments = await services.resolve(symbols)
  for (const i of instruments) log(`[dhan] ${i.symbol} -> NSE_EQ ${i.securityId}`)
  return { ...services, config, instruments, log }
}

/** Runs a script's main, printing a redacted error and exiting 1 on failure. */
export function runMain(main: () => Promise<void>) {
  main().catch((e: unknown) => {
    const secrets = secretsOf(loadConfig())
    console.error(redact(`[nct] ${(e as Error)?.stack ?? String(e)}`, secrets))
    process.exit(1)
  })
}
