/**
 * npm run demo:droplet [-- --deploy]  (from the repo root)
 *
 * LEGACY: the remote demo over ssh to the droplet, kept so the repo shows how
 * it worked. The droplet and the Dhan account no longer exist. The offline
 * demo is npm run demo (= npm run demo:local), which never uses ssh.
 *
 * Laptop-side: starts everything for the demo and tears it down on Ctrl+C.
 * Reads only NCT_DROPLET from the root .env. Never prints the droplet's
 * address or the API token (all child output is redacted), never puts them
 * in the repo or the browser bundle, never edits /etc/nct/env, DRY_RUN or
 * DHAN_ENV on the droplet.
 *
 *   1. ssh pre-flight (key login, no prompts)
 *   2. --deploy: rsync the repo to ~/nocodetrader (no --delete) and npm ci there
 *   3. new random token -> droplet over ssh stdin; start the server there
 *   4. tunnel laptop 127.0.0.1:8787 -> droplet 127.0.0.1:8787
 *   5. wait for /health (60 s)
 *   6. print /mode (loud warning if LIVE)
 *   7. start the web dev server (token in NCT_API_TOKEN for its proxy) and open the browser
 *   8. Ctrl+C: stop the web app, close the tunnel, stop the droplet server
 *      (not while a live run is in progress: then it warns and keeps running
 *      until a second Ctrl+C, which leaves the droplet server up)
 */
import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import {
  API_PORT, REMOTE_EXIT, REMOTE_INSTALL, USAGE, dropletFrom, makeRedactor, modeLines, newToken, parseDemoArgs,
  remoteScript, rsyncArgs, sshArgs, tunnelArgs, viteEnv, viteUrl,
} from '../src/demo/plan'
import type { ModeInfo } from '../src/demo/plan'

const ROOT = path.resolve(import.meta.dirname, '..', '..', '..')
const HEALTH_TIMEOUT_MS = 60_000
const API = `http://127.0.0.1:${API_PORT}`

let redact = (s: string) => s
const say = (s: string) => console.log(redact(`[demo] ${s}`))
const fail = (s: string): never => {
  console.error(redact(`[demo] ${s}`))
  throw new DemoExit(1)
}
class DemoExit extends Error {
  readonly code: number
  constructor(code: number) {
    super(`exit ${code}`)
    this.code = code
  }
}
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

/** Prints a child's output line by line, redacted and indented. */
function pipeLines(stream: NodeJS.ReadableStream | null, onLine: (l: string) => void = l => console.log(redact(`    ${l}`))) {
  if (!stream) return
  let buf = ''
  stream.setEncoding('utf8')
  stream.on('data', (chunk: string) => {
    buf += chunk
    let i
    while ((i = buf.indexOf('\n')) >= 0) {
      onLine(buf.slice(0, i))
      buf = buf.slice(i + 1)
    }
  })
  stream.on('end', () => buf && onLine(buf))
}

/** Runs a command to completion; output is redacted. `input` goes to stdin (for the token). */
function run(cmd: string, args: string[], o: { input?: string; quiet?: boolean; cwd?: string } = {}): Promise<number> {
  return new Promise(resolve => {
    const child = spawn(cmd, args, { cwd: o.cwd ?? ROOT, stdio: ['pipe', 'pipe', 'pipe'] })
    const show = o.quiet ? () => undefined : undefined
    pipeLines(child.stdout, show)
    pipeLines(child.stderr, show)
    child.on('error', e => {
      console.error(redact(`    ${cmd}: ${e.message}`))
      resolve(127)
    })
    child.on('close', code => resolve(code ?? 1))
    child.stdin?.end(o.input ?? '')
  })
}

const portFree = (port: number) =>
  new Promise<boolean>(resolve => {
    const s = net.createServer()
    s.once('error', () => resolve(false))
    s.listen(port, '127.0.0.1', () => s.close(() => resolve(true)))
  })

async function fetchJson(url: string, token: string): Promise<{ status: number; body: unknown } | null> {
  try {
    const res = await fetch(url, { headers: { 'x-api-token': token }, signal: AbortSignal.timeout(5_000) })
    return { status: res.status, body: await res.json().catch(() => null) }
  } catch {
    return null
  }
}

/* ── state for cleanup ── */

let droplet = ''
let tunnel: ChildProcess | null = null
let vite: ChildProcess | null = null
let serverStarted = false
let cleaning: Promise<void> | null = null
let warnedActive = false

function kill(child: ChildProcess | null) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return
  try {
    // Children run in their own process group (detached), so signal the group.
    process.kill(-child.pid!, 'SIGTERM')
  } catch {
    child.kill('SIGTERM')
  }
}

/** Step 8. `force`: a second Ctrl+C; leave the droplet server up if a run is in progress. */
async function cleanup(force: boolean): Promise<void> {
  if (serverStarted && !force) {
    say('Checking live runs on the droplet before stopping…')
    const code = await run('ssh', sshArgs(droplet, remoteScript('demo-stop.sh')))
    if (code === REMOTE_EXIT.liveRunActive) {
      warnedActive = true
      say('WARNING: a live run is in progress, so the droplet server was NOT stopped and the demo keeps running.')
      say('Stop the run in the web app (Stop), wait until it ends, then press Ctrl+C again.')
      say('Pressing Ctrl+C again now leaves the droplet server running with the run.')
      cleaning = null
      return
    }
    if (code === 0) serverStarted = false
    else say(`Stopping the droplet server failed (exit ${code}); it may still be running.`)
  }
  say('Stopping the web dev server…')
  kill(vite)
  say('Closing the ssh tunnel…')
  kill(tunnel)
  if (serverStarted && force) say('WARNING: the droplet server was left running because a live run is in progress. Stop the run first, then run npm run demo:droplet again and stop it.')
  else if (!serverStarted) say('Droplet server stopped.')
  say('Done.')
  process.exit(0)
}

function onSignal() {
  if (cleaning && !warnedActive) return
  const force = warnedActive
  cleaning = cleanup(force)
}

/* ── main ── */

async function main() {
  const parsed = parseDemoArgs(process.argv.slice(2))
  if (!parsed.ok) fail(parsed.message)
  const args = parsed.ok ? parsed.args : { deploy: false, help: false }
  if (args.help) {
    console.log(USAGE)
    return
  }

  const envPath = path.join(ROOT, '.env')
  const cfg = dropletFrom(existsSync(envPath) ? readFileSync(envPath, 'utf8') : null, process.env)
  if (!cfg.ok) return fail(cfg.message)
  droplet = cfg.droplet
  const token = newToken()
  redact = makeRedactor(droplet, token)

  // 1. Pre-flight.
  say('1/7 Checking ssh to the droplet (key login, no prompts)…')
  if ((await run('ssh', sshArgs(droplet, 'true'))) !== 0) {
    fail('ssh to the droplet failed. Check NCT_DROPLET and that `ssh <droplet>` logs in with your key and no prompt (known host, no password).')
  }
  say('    ssh ok.')
  if (!(await portFree(API_PORT))) fail(`Laptop port ${API_PORT} is in use (a local API server?). Stop it, then retry.`)

  // 2. Deploy.
  if (args.deploy) {
    say('2/7 Deploying the repo to ~/nocodetrader (no .env, .cache, .git or node_modules; nothing deleted)…')
    if ((await run('rsync', rsyncArgs(droplet, ROOT))) !== 0) fail('rsync failed.')
    say('    Installing server dependencies on the droplet (npm ci)…')
    if ((await run('ssh', sshArgs(droplet, REMOTE_INSTALL))) !== 0) fail('npm ci on the droplet failed.')
  } else {
    say('2/7 Not deploying (add -- --deploy to copy the repo and install).')
  }

  // 3. Start the server with a fresh token (sent on stdin).
  say('3/7 Starting the API server on the droplet with a new token…')
  process.on('SIGINT', onSignal)
  process.on('SIGTERM', onSignal)
  const started = await run('ssh', sshArgs(droplet, remoteScript('demo-start.sh')), { input: `${token}\n` })
  if (started === REMOTE_EXIT.needsAttention) fail('Not started: a live run needs attention (see above). Check the Dhan app and acknowledge it first.')
  if (started === REMOTE_EXIT.liveRunActive) fail('Not restarted: the droplet server is running a live run (see above). This demo cannot reach it with a new token; stop the run another way or let it square off.')
  if (started === REMOTE_EXIT.notDeployed) fail('The droplet has no deployed server. Run: npm run demo:droplet -- --deploy')
  if (started === REMOTE_EXIT.noEnvFile) fail('/etc/nct/env is missing on the droplet. Create it there (see the one-time setup).')
  if (started !== 0) fail(`Starting the server failed (exit ${started}).`)
  serverStarted = true

  // 4. Tunnel.
  say(`4/7 Opening the ssh tunnel: laptop 127.0.0.1:${API_PORT} -> droplet 127.0.0.1:${API_PORT}…`)
  tunnel = spawn('ssh', tunnelArgs(droplet), { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], detached: true })
  pipeLines(tunnel.stdout)
  pipeLines(tunnel.stderr)
  tunnel.on('exit', code => {
    if (!cleaning) {
      say(`The ssh tunnel closed (exit ${code}). Stopping.`)
      onSignal()
    }
  })

  // 5. Health.
  say('5/7 Waiting for /health through the tunnel (up to 60 s)…')
  const until = Date.now() + HEALTH_TIMEOUT_MS
  let healthy = false
  while (Date.now() < until && !cleaning) {
    const h = await fetchJson(`${API}/health`, token)
    if (h?.status === 200) {
      healthy = true
      break
    }
    await sleep(1_000)
  }
  if (!healthy) {
    say('The server did not answer /health in 60 s. Last lines of ~/server.log on the droplet:')
    await run('ssh', sshArgs(droplet, 'tail -n 40 ~/server.log'))
    cleaning = cleanup(false)
    return
  }
  say('    healthy.')

  // 6. Mode.
  say('6/7 Server mode:')
  const m = await fetchJson(`${API}/mode`, token)
  if (!m || m.status !== 200 || !m.body) {
    say(`GET /mode failed (${m ? `HTTP ${m.status}` : 'no answer'}). Stopping.`)
    cleaning = cleanup(false)
    return
  }
  for (const l of modeLines(m.body as ModeInfo)) console.log(redact(l))

  // 7. Web app.
  say('7/7 Starting the web dev server and opening the browser…')
  const viteBin = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js')
  vite = spawn(process.execPath, [viteBin, '--open'], {
    cwd: path.join(ROOT, 'apps', 'web'), env: viteEnv(process.env, token), stdio: ['ignore', 'pipe', 'pipe'], detached: true,
  })
  pipeLines(vite.stdout, l => {
    const url = viteUrl(l)
    if (url) say(`    Web app: ${url}`)
  })
  pipeLines(vite.stderr)
  vite.on('exit', code => {
    if (!cleaning) {
      say(`The web dev server exited (code ${code}). Stopping.`)
      onSignal()
    }
  })
  say('Ready. Press Ctrl+C to stop the web app, the tunnel and the droplet server.')
}

main().catch(async e => {
  const code = e instanceof DemoExit ? e.code : 1
  if (!(e instanceof DemoExit)) console.error(redact(`[demo] ${(e as Error)?.stack ?? String(e)}`))
  if (serverStarted || tunnel || vite) {
    cleaning = cleanup(false)
    return
  }
  process.exit(code)
})
