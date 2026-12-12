/**
 * Pure helpers for the offline demo scripts (demo:local, demo:showcase,
 * demo:kill): reading .env.demo, building the server's environment, and
 * parsing flags. Tested without spawning anything.
 */

/** KEY=VALUE lines; # comments and blank lines ignored; optional quotes stripped. */
export function parseEnvFile(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line)
    if (!m) continue
    let v = m[2].trim()
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1)
    else v = v.replace(/\s+#.*$/, '')
    out[m[1]] = v
  }
  return out
}

/** Variables a demo child process never receives, whatever the parent shell holds. */
export const isBrokerVar = (k: string) => /^DHAN_/i.test(k) || k === 'NCT_DROPLET'

/**
 * The demo server's environment: the parent's (minus every DHAN_* variable
 * and NCT_DROPLET), then .env.demo, then the overrides; DEMO_MODE is forced
 * to true last, so nothing can switch it off for a demo process.
 */
export function demoServerEnv(parent: Record<string, string | undefined>, file: Record<string, string>, overrides: Record<string, string>): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(parent)) if (v !== undefined && !isBrokerVar(k)) env[k] = v
  for (const [k, v] of Object.entries(file)) if (!isBrokerVar(k)) env[k] = v
  Object.assign(env, overrides)
  env.DEMO_MODE = 'true'
  return env
}

export type DemoFlags = { reset: boolean; help: boolean; speed?: number; seed?: string; date?: string; noWeb: boolean; clean: boolean }

/**
 * --reset, --speed N, --seed S, --date YYYY-MM-DD, --no-web, --clean (DEMO_CLEAN_UI=true), --help. Also
 * accepts npm's own reading of `npm run x --reset` (npm_config_reset=true),
 * so the flag works with or without the `--` separator.
 */
export function parseDemoFlags(argv: readonly string[], env: Record<string, string | undefined> = {}): { ok: true; flags: DemoFlags } | { ok: false; message: string } {
  const flags: DemoFlags = { reset: env.npm_config_reset === 'true', help: false, noWeb: false, clean: false }
  const npmSpeed = env.npm_config_speed
  if (npmSpeed && npmSpeed !== 'true') flags.speed = Number(npmSpeed)
  if (env.npm_config_seed && env.npm_config_seed !== 'true') flags.seed = env.npm_config_seed
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    const value = () => {
      const eq = a.indexOf('=')
      if (eq > 0) return a.slice(eq + 1)
      const v = argv[++i]
      if (v === undefined) throw new Error(`${a} needs a value.`)
      return v
    }
    try {
      if (a === '--reset') flags.reset = true
      else if (a === '--no-web') flags.noWeb = true
      else if (a === '--clean') flags.clean = true
      else if (a === '--help' || a === '-h') flags.help = true
      else if (a.startsWith('--speed')) flags.speed = Number(value())
      else if (a.startsWith('--seed')) flags.seed = value()
      else if (a.startsWith('--date')) flags.date = value()
      else return { ok: false, message: `Unknown argument "${a}".` }
    } catch (e) {
      return { ok: false, message: (e as Error).message }
    }
  }
  if (flags.speed !== undefined && (!Number.isFinite(flags.speed) || flags.speed <= 0 || flags.speed > 100_000)) {
    return { ok: false, message: '--speed must be a number above 0 (for example 1, 30, 120).' }
  }
  if (flags.date !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(flags.date)) return { ok: false, message: '--date must be YYYY-MM-DD.' }
  return { ok: true, flags }
}

/** HH:MM:SS IST of a market time. */
export function istClock(t: number): string {
  return new Date(t + 330 * 60_000).toISOString().slice(11, 19)
}
