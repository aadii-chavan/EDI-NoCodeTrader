/**
 * Server configuration, from process.env only (nothing is read from files
 * here). Fails safe: if DHAN_ENV or DRY_RUN is missing or has an unexpected
 * value, the server runs against the sandbox with dry-run on. Credentials are
 * picked by environment and are never printed: describeConfig() says only
 * whether each one is set.
 */
import path from 'node:path'

export type DhanEnv = 'live' | 'sandbox'
/** Where orders go: a Dhan environment, or the in-process simulated broker (DEMO_MODE only). */
export type OrderTargetName = DhanEnv | 'demo'

export type Credentials = { clientId: string; accessToken: string }

export type Config = {
  /**
   * DEMO_MODE: fully offline. No Dhan client is built, no DHAN_* variable is
   * read, and the mode is always SIMULATED (orders go to the in-process
   * SimulatedBroker, prices come from the seeded SimulatedMarketData).
   */
  demo: boolean
  env: DhanEnv
  /** Phase 1 is market data only; dry-run is carried for the order phase and reported at startup. */
  dryRun: boolean
  baseUrl: string
  /** null when a variable is missing (see `missing`). */
  credentials: Credentials | null
  /** Names (never values) of the credential variables that are not set. */
  missing: string[]
  /** Why the fail-safe defaults were applied, if they were. */
  warnings: string[]
  cacheDir: string
}

/** Documented base URLs (docs.dhanhq.co: Getting Started, Sandbox). */
export const BASE_URL: Record<DhanEnv, string> = {
  live: 'https://api.dhan.co/v2',
  sandbox: 'https://sandbox.dhan.co/v2',
}

/** Which variables hold the credentials in each environment. */
export const CREDENTIAL_VARS: Record<DhanEnv, { clientId: string; accessToken: string }> = {
  live: { clientId: 'DHAN_CLIENT_ID', accessToken: 'DHAN_ACCESS_TOKEN' },
  sandbox: { clientId: 'DHAN_SANDBOX_CLIENT_ID', accessToken: 'DHAN_SANDBOX_ACCESS_TOKEN' },
}

const DEFAULT_CACHE_DIR = path.resolve(import.meta.dirname, '..', '.cache')

type Env = Record<string, string | undefined>

/**
 * DEMO_MODE, fail closed: unset (or empty) means off, exactly "false" means
 * off, and any other value ("true", "1", "TRUE", a typo) means demo, so a
 * mistyped switch can never fall through to a real broker.
 */
export function demoModeOn(env: Env = process.env): boolean {
  const raw = env.DEMO_MODE?.trim().toLowerCase()
  return raw !== undefined && raw !== '' && raw !== 'false'
}

/** The demo's own folder for state (live runs, orders, ledger, kill file): its own subfolder of the gitignored .cache. */
const DEFAULT_DEMO_DIR = path.resolve(import.meta.dirname, '..', '.cache', 'demo')

/**
 * The demo config: SIMULATED, sending to the in-process simulated broker
 * only. DHAN_* variables are not read at all. If the environment also asks
 * for live (DHAN_ENV=live) that request is refused here, with a warning.
 */
function demoConfig(env: Env): Config {
  const warnings = ['DEMO_MODE is on: no Dhan client, no DHAN_* credentials, no broker network calls; LIVE and LIVE DATA are unavailable']
  if (env.DHAN_ENV?.trim().toLowerCase() === 'live') warnings.push('DHAN_ENV=live was ignored because DEMO_MODE is on (fail closed to SIMULATED)')
  return {
    demo: true,
    env: 'sandbox',
    // Orders go to the SimulatedBroker (it has no network code), so the real-send gate stays the same as the product's.
    dryRun: false,
    baseUrl: DEMO_URL,
    credentials: null,
    missing: [],
    warnings,
    cacheDir: env.DEMO_DIR?.trim() ? path.resolve(env.DEMO_DIR.trim()) : DEFAULT_DEMO_DIR,
  }
}

/** Where demo orders "go": a label, not a URL any code can fetch. */
export const DEMO_URL = 'sim://simulated-broker (in-process, no network)'

export function loadConfig(env: Env = process.env): Config {
  if (demoModeOn(env)) return demoConfig(env)
  const warnings: string[] = []
  const rawEnv = env.DHAN_ENV?.trim().toLowerCase()
  const rawDry = env.DRY_RUN?.trim().toLowerCase()
  const envOk = rawEnv === 'live' || rawEnv === 'sandbox'
  const dryOk = rawDry === 'true' || rawDry === 'false'
  if (!envOk) warnings.push(env.DHAN_ENV === undefined ? 'DHAN_ENV is not set' : 'DHAN_ENV has an unexpected value (expected live or sandbox)')
  if (!dryOk) warnings.push(env.DRY_RUN === undefined ? 'DRY_RUN is not set' : 'DRY_RUN has an unexpected value (expected true or false)')

  // Fail safe: anything unexpected in either switch means sandbox + dry-run.
  const safe = !envOk || !dryOk
  if (safe) warnings.push('falling back to DHAN_ENV=sandbox and DRY_RUN=true')
  const dhanEnv: DhanEnv = safe ? 'sandbox' : (rawEnv as DhanEnv)
  const dryRun = safe ? true : rawDry === 'true'

  const vars = CREDENTIAL_VARS[dhanEnv]
  const clientId = env[vars.clientId]?.trim() ?? ''
  const accessToken = env[vars.accessToken]?.trim() ?? ''
  const missing = [!clientId && vars.clientId, !accessToken && vars.accessToken].filter((x): x is string => !!x)

  return {
    demo: false,
    env: dhanEnv,
    dryRun,
    baseUrl: BASE_URL[dhanEnv],
    credentials: missing.length ? null : { clientId, accessToken },
    missing,
    warnings,
    cacheDir: env.DHAN_CACHE_DIR?.trim() ? path.resolve(env.DHAN_CACHE_DIR.trim()) : DEFAULT_CACHE_DIR,
  }
}

/** The active mode, safe to print: no secret values, only whether each credential is set. */
export function describeConfig(c: Config): string {
  if (c.demo) {
    return [
      '[nct] Mode: DEMO / SIMULATED (DEMO_MODE=true)',
      `[nct] Orders: SimulatedBroker ${DEMO_URL}; no Dhan client is built`,
      '[nct] Market data: SimulatedMarketData (seeded, offline)',
      `[nct] Demo state: ${c.cacheDir}`,
      ...c.warnings.map(w => `[nct] ${w.startsWith('DEMO_MODE is on') ? 'Fail-closed' : 'Warning'}: ${w}`),
    ].join('\n')
  }
  const vars = CREDENTIAL_VARS[c.env]
  const lines = [
    `[nct] Dhan environment: ${c.env} (${c.baseUrl})`,
    `[nct] Dry run: ${c.dryRun ? 'on' : 'off'}`,
    `[nct] Credentials: ${vars.clientId} ${c.missing.includes(vars.clientId) ? 'MISSING' : 'set'}, ${vars.accessToken} ${c.missing.includes(vars.accessToken) ? 'MISSING' : 'set'}`,
    `[nct] Cache: ${c.cacheDir}`,
  ]
  const o = orderTarget(c)
  lines.splice(1, 0, `[nct] Mode: ${modeLabel(c)}`)
  lines.splice(3, 0, `[nct] Orders: target ${o.target.toUpperCase()} ${o.url}; real sends ${o.realSends}`)
  for (const w of c.warnings) lines.push(`[nct] Warning: ${w}`)
  return lines.join('\n')
}

/** The secret values a log line must never contain. */
export const secretsOf = (c: Config): string[] => (c.credentials ? [c.credentials.accessToken, c.credentials.clientId] : [])

/** Replaces every occurrence of a secret (and of any long token-like run inside an Authorization-style header) with ***. */
export function redact(text: string, secrets: readonly string[]): string {
  let out = text
  for (const s of secrets) if (s && s.length >= 4) out = out.split(s).join('***')
  return out.replace(/(access-token|client-id|authorization)(["']?\s*[:=]\s*["']?)[^\s"',}]+/gi, '$1$2***')
}

export type ModeLabel = 'SIMULATED' | 'LIVE DATA' | 'LIVE'

/**
 * What the app is connected to, for display:
 *   SIMULATED: the Dhan sandbox (simulated data and fills), whatever DRY_RUN says
 *   LIVE DATA: real market data, dry-run on (nothing would be sent to a broker)
 *   LIVE:      real market data with dry-run off
 * Fail-safe config means a missing or odd DHAN_ENV / DRY_RUN is SIMULATED.
 */
export const modeLabel = (c: Pick<Config, 'env' | 'dryRun'> & { demo?: boolean }): ModeLabel =>
  c.demo || c.env === 'sandbox' ? 'SIMULATED' : c.dryRun ? 'LIVE DATA' : 'LIVE'

/**
 * Where orders go, safe to show: the DHAN_ENV target and its endpoint, and
 * whether real sends are possible at all (they still need the confirm phrase).
 */
export function orderTarget(c: Pick<Config, 'env' | 'dryRun'> & { demo?: boolean }) {
  if (c.demo) {
    return {
      target: 'demo' as const,
      url: DEMO_URL,
      credentials: 'none (DEMO_MODE: no broker credentials are read)',
      realSends: 'to the simulated broker only (DEMO_MODE); the confirm phrase is still required, as in the product',
    }
  }
  return {
    target: c.env,
    url: `${BASE_URL[c.env]}/orders`,
    credentials: c.env === 'live' ? 'DHAN_CLIENT_ID / DHAN_ACCESS_TOKEN' : 'DHAN_SANDBOX_CLIENT_ID / DHAN_SANDBOX_ACCESS_TOKEN',
    realSends: c.dryRun ? 'off (DRY_RUN is not false)' : 'on, only for requests with confirm="PLACE_REAL_ORDER"',
  }
}

export type ApiSettings = { token: string; port: number; host: '127.0.0.1' }

/**
 * HTTP API settings. Throws (so the server refuses to start) when
 * NCT_API_TOKEN is unset or blank, or PORT isn't a valid port. The API only
 * ever binds to 127.0.0.1.
 */
export function loadApiSettings(env: Env = process.env): ApiSettings {
  const token = env.NCT_API_TOKEN?.trim() ?? ''
  if (!token) throw new Error('NCT_API_TOKEN is not set: refusing to start the API without a token.')
  const rawPort = env.PORT?.trim()
  const port = rawPort ? Number(rawPort) : 8787
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be a whole number from 1 to 65535.')
  return { token, port, host: '127.0.0.1' }
}
