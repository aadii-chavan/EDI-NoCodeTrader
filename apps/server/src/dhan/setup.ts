/**
 * Wiring shared by the scripts and the API server:
 * config -> client -> candle store -> instrument resolver.
 * Prints the active mode (never a secret).
 */
import { INSTRUMENTS } from '@nct/core'
import { describeConfig, loadConfig, redact, secretsOf } from '../config'
import type { Config } from '../config'
import { CandleStore } from './candles'
import type { Instrument } from './candles'
import { DhanClient } from './client'
import { loadNseEquities, resolveSymbols } from './instruments'

export type DhanServices = {
  client: DhanClient
  store: CandleStore
  /** Dhan IDs for `symbols` (default: every core instrument). The instrument master is loaded once per process. */
  resolve: (symbols?: readonly string[]) => Promise<Instrument[]>
}

/** A log function that strips the configured secrets. */
export const redactingLog = (config: Config, write: (m: string) => void = m => console.log(m)) => {
  const secrets = secretsOf(config)
  return (m: string) => write(redact(m, secrets))
}

/** Dhan client, store and resolver for `config`, or null when its credentials are missing. */
export function dhanServices(config: Config, log: (m: string) => void): DhanServices | null {
  if (!config.credentials) return null
  const client = new DhanClient({ env: config.env, baseUrl: config.baseUrl, credentials: config.credentials, onWarn: log })
  const store = new CandleStore(client, config.cacheDir, log)
  let equities: ReturnType<typeof loadNseEquities> | null = null
  const resolve = async (symbols: readonly string[] = INSTRUMENTS.map(i => i.symbol)) => {
    if (!equities) {
      equities = loadNseEquities({ cacheDir: config.cacheDir, now: Date.now(), log })
      equities.catch(() => { equities = null })
    }
    const resolved = resolveSymbols(symbols, await equities)
    return [...resolved.values()].map(r => ({ symbol: r.symbol, securityId: r.securityId }))
  }
  return { client, store, resolve }
}

export type Setup = DhanServices & { config: Config; instruments: Instrument[]; log: (m: string) => void }

/** For the scripts: prints the mode, exits 2 without credentials, resolves `symbols`. */
export async function setup(symbols: readonly string[]): Promise<Setup> {
  const config = loadConfig()
  console.log(describeConfig(config))
  const log = redactingLog(config)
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
