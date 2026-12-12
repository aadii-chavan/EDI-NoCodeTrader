/**
 * Shared by the offline demo scripts: finds .env.demo and the demo folder,
 * keeps the API token in that folder (0600, never printed), starts the
 * DEMO_MODE server on 127.0.0.1, and talks to it. Everything here stays on
 * localhost: there is no ssh, no tunnel and no broker host anywhere.
 */
import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { loadConfig } from '../src/config'
import { demoServerEnv, parseEnvFile } from '../src/demo/cli'
import { newToken } from '../src/demo/plan'

export const ROOT = path.resolve(import.meta.dirname, '..', '..', '..')
export const ENV_FILE = path.join(ROOT, '.env.demo')

export const say = (s: string) => console.log(`[demo] ${s}`)
export const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

/** .env.demo as key/values ({} when the file is missing: the defaults apply). */
export function demoFile(): Record<string, string> {
  return existsSync(ENV_FILE) ? parseEnvFile(readFileSync(ENV_FILE, 'utf8')) : {}
}

/** The demo's environment for this machine: .env.demo, then the given overrides, DEMO_MODE forced on. */
export function demoEnv(overrides: Record<string, string> = {}): Record<string, string> {
  return demoServerEnv(process.env, demoFile(), overrides)
}

/** The demo state folder the server will use (DEMO_DIR or apps/server/.cache/demo). */
export function demoDir(env: Record<string, string>): string {
  return loadConfig(env).cacheDir
}

export const portOf = (env: Record<string, string>) => Number(env.PORT || 8787)
export const apiUrl = (env: Record<string, string>) => `http://127.0.0.1:${portOf(env)}`

/** The local API token: kept in the demo folder so demo:local and demo:showcase share it. Never printed. */
export function demoToken(dir: string): string {
  const file = path.join(dir, 'api-token')
  if (existsSync(file)) {
    const t = readFileSync(file, 'utf8').trim()
    if (t.length >= 32) return t
  }
  mkdirSync(dir, { recursive: true })
  const t = newToken()
  writeFileSync(file, `${t}\n`, { mode: 0o600 })
  chmodSync(file, 0o600)
  return t
}

export type Api = <T = unknown>(method: string, p: string, body?: unknown) => Promise<{ status: number; body: T }>

export function apiClient(base: string, token: string): Api {
  return async (method, p, body) => {
    const r = await fetch(`${base}${p}`, {
      method, headers: { 'x-api-token': token, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
    })
    const text = await r.text()
    let parsed: unknown = null
    try {
      parsed = text ? JSON.parse(text) : null
    } catch {
      parsed = text
    }
    return { status: r.status, body: parsed as never }
  }
}

/** Whether something answers /health on the demo port, and whether it is a DEMO_MODE server. */
export async function probe(base: string, token: string): Promise<'none' | 'demo' | 'other'> {
  try {
    const h = await fetch(`${base}/health`, { signal: AbortSignal.timeout(1500) })
    if (!h.ok) return 'other'
  } catch {
    return 'none'
  }
  try {
    const m = await apiClient(base, token)<{ demo?: { on?: boolean } }>('GET', '/mode')
    return m.status === 200 && m.body?.demo?.on === true ? 'demo' : 'other'
  } catch {
    return 'other'
  }
}

/** Starts the DEMO_MODE API server (never with the root .env), streaming its log lines. */
export function startServer(env: Record<string, string>, onLine: (l: string) => void = l => console.log(`    ${l}`)): ChildProcess {
  const child = spawn(process.execPath, ['--import', 'tsx', path.join(ROOT, 'apps', 'server', 'src', 'index.ts')], {
    cwd: path.join(ROOT, 'apps', 'server'), env, stdio: ['ignore', 'pipe', 'pipe'],
  })
  for (const s of [child.stdout, child.stderr]) {
    let buf = ''
    s?.setEncoding('utf8')
    s?.on('data', (c: string) => {
      buf += c
      let i
      while ((i = buf.indexOf('\n')) >= 0) {
        onLine(buf.slice(0, i))
        buf = buf.slice(i + 1)
      }
    })
  }
  return child
}

export async function waitHealthy(base: string, child: ChildProcess, timeoutMs = 30_000): Promise<void> {
  const until = Date.now() + timeoutMs
  while (Date.now() < until) {
    if (child.exitCode !== null) throw new Error(`The demo server exited (code ${child.exitCode}).`)
    try {
      if ((await fetch(`${base}/health`, { signal: AbortSignal.timeout(1000) })).ok) return
    } catch {
      /* not up yet */
    }
    await sleep(250)
  }
  throw new Error('The demo server did not answer /health in time.')
}
