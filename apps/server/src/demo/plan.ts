/**
 * Pure parts of `npm run demo` (scripts/demo.ts): configuration, arguments,
 * the API token, redaction, and the exact commands run locally and on the
 * droplet. No I/O here, so it is tested without a network.
 */
import { randomBytes } from 'node:crypto'

/* ── configuration ── */

/**
 * NCT_DROPLET from the process environment, else from the root .env text.
 * Only that one key is read from the file: nothing else in .env (Dhan keys,
 * tokens) is loaded into the demo process or passed to its children.
 */
export function dropletFrom(envFile: string | null, env: Record<string, string | undefined>):
  { ok: true; droplet: string } | { ok: false; message: string } {
  const raw = env.NCT_DROPLET?.trim() || (envFile === null ? '' : dotenvValue(envFile, 'NCT_DROPLET'))
  if (!raw) {
    return { ok: false, message: 'NCT_DROPLET is not set. Add a line NCT_DROPLET=user@host to the root .env (git-ignored).' }
  }
  if (!DROPLET.test(raw)) {
    return { ok: false, message: 'NCT_DROPLET must look like user@host or host (letters, digits, dots, dashes, underscores; no spaces or options).' }
  }
  return { ok: true, droplet: raw }
}

/** user@host, host, user@1.2.3.4. Never starting with "-" (it would be read as an ssh option). */
export const DROPLET = /^(?:[A-Za-z0-9_][A-Za-z0-9._-]{0,31}@)?[A-Za-z0-9][A-Za-z0-9.-]{0,252}$/

/** The value of `key` in dotenv text (KEY=value, optional export and quotes, # comments), or ''. */
export function dotenvValue(text: string, key: string): string {
  let found = ''
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line)
    if (!m || m[1] !== key) continue
    let v = m[2].trim()
    const q = v[0]
    if ((q === '"' || q === "'") && v.length >= 2 && v.endsWith(q)) v = v.slice(1, -1)
    else v = v.replace(/\s+#.*$/, '')
    found = v.trim() // the last assignment wins, as in a shell
  }
  return found
}

/* ── arguments ── */

export type DemoArgs = { deploy: boolean; help: boolean }

export function parseDemoArgs(argv: readonly string[]): { ok: true; args: DemoArgs } | { ok: false; message: string } {
  const args: DemoArgs = { deploy: false, help: false }
  for (const a of argv) {
    if (a === '--deploy') args.deploy = true
    else if (a === '--help' || a === '-h') args.help = true
    else if (a === '--') continue
    else return { ok: false, message: `Unknown argument "${a}". Usage: npm run demo:droplet [-- --deploy]` }
  }
  return { ok: true, args }
}

export const USAGE = `Usage: npm run demo:droplet [-- --deploy]   (legacy: the droplet is gone; the offline demo is npm run demo)

Starts the demo: checks ssh to NCT_DROPLET (root .env), optionally deploys the
repo, starts the API server on the droplet with a fresh token, tunnels
127.0.0.1:8787 to it, prints the server mode, and starts the web app.
Ctrl+C stops the web app, the tunnel and the droplet server (not while a
live run is in progress).`

/* ── token and redaction ── */

/** A fresh API token: 32 random bytes, base64url (43 characters, header-safe). */
export const newToken = (bytes: (n: number) => Buffer = randomBytes) => bytes(32).toString('base64url')

/** Replaces every secret (droplet address, its host part, the token) with a placeholder. */
export function makeRedactor(droplet: string, token: string): (s: string) => string {
  const host = droplet.includes('@') ? droplet.slice(droplet.indexOf('@') + 1) : droplet
  const pairs: [string, string][] = [[token, '<token>'], [droplet, '<droplet>'], [host, '<droplet>']]
  return s => {
    let out = s
    for (const [secret, mark] of pairs) if (secret) out = out.split(secret).join(mark)
    return out
  }
}

/* ── commands ── */

export const REMOTE_DIR = 'nocodetrader'
export const API_PORT = 8787
export const SSH_OPTS = ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', '-o', 'ServerAliveInterval=15'] as const

/** ssh args running `command` on the droplet (the command never contains a secret). */
export const sshArgs = (droplet: string, command: string) => [...SSH_OPTS, droplet, command]

/** The tunnel: laptop 127.0.0.1:8787 -> droplet 127.0.0.1:8787, failing if the port can't be forwarded. */
export const tunnelArgs = (droplet: string) =>
  [...SSH_OPTS, '-N', '-o', 'ExitOnForwardFailure=yes', '-L', `127.0.0.1:${API_PORT}:127.0.0.1:${API_PORT}`, droplet]

export const RSYNC_EXCLUDES = ['node_modules', '.env', '.env.*', '.cache', '.git', 'dist', '.DS_Store'] as const

/** Copies the repo to ~/nocodetrader. Never --delete: files only on the droplet stay. */
export function rsyncArgs(droplet: string, repoRoot: string): string[] {
  return [
    '-az', '-e', `ssh ${SSH_OPTS.join(' ')}`,
    ...RSYNC_EXCLUDES.flatMap(x => ['--exclude', x]),
    `${repoRoot.replace(/\/+$/, '')}/`, `${droplet}:${REMOTE_DIR}/`,
  ]
}

/** Installs only what the server needs (its workspace and core), from the lock file. */
export const REMOTE_INSTALL = `cd ~/${REMOTE_DIR} && npm ci --no-audit --no-fund -w apps/server -w packages/core`

/** Runs a committed droplet script; the token, when needed, goes on stdin. */
export const remoteScript = (name: 'demo-start.sh' | 'demo-stop.sh') => `bash ~/${REMOTE_DIR}/apps/server/scripts/droplet/${name}`

/** Exit codes of the droplet scripts (apps/server/scripts/droplet). */
export const REMOTE_EXIT = {
  notDeployed: 10,
  noEnvFile: 11,
  noToken: 12,
  needsAttention: 20,
  liveRunActive: 21,
  startFailed: 22,
} as const

/* ── mode ── */

export type ModeInfo = { env: string; dryRun: boolean; label: string; orders?: { target?: string } }

/** The /mode banner; a loud warning when real orders are enabled (label LIVE). */
export function modeLines(m: ModeInfo): string[] {
  const target = m.orders?.target ?? m.env
  const lines = [
    '================================================================',
    `  MODE: ${m.label}    env=${m.env}    dryRun=${m.dryRun}    orders -> ${String(target).toUpperCase()}`,
    '================================================================',
  ]
  if (m.label === 'LIVE') {
    lines.push(
      '!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!',
      '!!  WARNING: REAL ORDERS ARE ENABLED (DHAN_ENV=live, DRY_RUN=false).',
      '!!  A live run started with PLACE_REAL_ORDER buys a real share.',
      '!!  To demo safely, set DRY_RUN=true in /etc/nct/env yourself.',
      '!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!',
    )
  }
  return lines
}

/** The URL in Vite's "Local:" line, if this output line has it. */
export function viteUrl(line: string): string | null {
  // eslint-disable-next-line no-control-regex
  const plain = line.replace(/\u001b\[[0-9;]*m/g, '')
  const m = /Local:\s+(https?:\/\/\S+)/.exec(plain)
  return m ? m[1] : null
}

/** The only variables the web dev server gets: enough to run, plus the token for the proxy. */
export function viteEnv(env: Record<string, string | undefined>, token: string): Record<string, string> {
  const keep: Record<string, string> = {}
  for (const k of ['PATH', 'HOME', 'USER', 'TERM', 'LANG', 'TMPDIR', 'SHELL']) {
    const v = env[k]
    if (v !== undefined) keep[k] = v
  }
  return { ...keep, NCT_API_TOKEN: token, NCT_API_URL: `http://127.0.0.1:${API_PORT}` }
}
