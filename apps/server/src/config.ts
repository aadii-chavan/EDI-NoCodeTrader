/**
 * Server configuration, from process.env only (nothing is read from files
 * here). Fails safe: if DHAN_ENV or DRY_RUN is missing or has an unexpected
 * value, the server runs against the sandbox with dry-run on. Credentials are
 * picked by environment and are never printed: describeConfig() says only
 * whether each one is set.
 */
import path from 'node:path'

export type DhanEnv = 'live' | 'sandbox'

export type Credentials = { clientId: string; accessToken: string }

export type Config = {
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

/** A short, printable form of a non-secret setting value. */
const shown = (v: string) => JSON.stringify(v.length > 20 ? `${v.slice(0, 20)}…` : v)

export function loadConfig(env: Env = process.env): Config {
  const warnings: string[] = []
  const rawEnv = env.DHAN_ENV?.trim().toLowerCase()
  const rawDry = env.DRY_RUN?.trim().toLowerCase()
  const envOk = rawEnv === 'live' || rawEnv === 'sandbox'
  const dryOk = rawDry === 'true' || rawDry === 'false'
  if (!envOk) warnings.push(env.DHAN_ENV === undefined ? 'DHAN_ENV is not set' : `DHAN_ENV has an unexpected value ${shown(env.DHAN_ENV)} (expected live or sandbox)`)
  if (!dryOk) warnings.push(env.DRY_RUN === undefined ? 'DRY_RUN is not set' : `DRY_RUN has an unexpected value ${shown(env.DRY_RUN)} (expected true or false)`)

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
  const vars = CREDENTIAL_VARS[c.env]
  const lines = [
    `[nct] Dhan environment: ${c.env} (${c.baseUrl})`,
    `[nct] Dry run: ${c.dryRun ? 'on' : 'off'} · market data only, no order endpoints in this build`,
    `[nct] Credentials: ${vars.clientId} ${c.missing.includes(vars.clientId) ? 'MISSING' : 'set'}, ${vars.accessToken} ${c.missing.includes(vars.accessToken) ? 'MISSING' : 'set'}`,
    `[nct] Cache: ${c.cacheDir}`,
  ]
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
