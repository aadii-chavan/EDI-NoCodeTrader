/**
 * npm run demo:local [-- --reset] [--speed 120] [--seed S] [--date YYYY-MM-DD] [--no-web]
 * (npm run demo is the same command.)
 *
 * The offline demo on this laptop: starts the API server with DEMO_MODE=true
 * (from .env.demo) on 127.0.0.1 and the web app with its proxy, then prints
 * the URL. No ssh, no tunnel, no droplet, no Dhan: the server builds no Dhan
 * client and reads no DHAN_* variable, and this script strips DHAN_* from
 * the server's environment as well. The root .env is never read.
 *
 * Ctrl+C stops both. Demo state (runs, orders, ledger, clock) is kept in
 * the demo folder; --reset wipes it and replays from the seed again.
 */
import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { rmSync } from 'node:fs'
import path from 'node:path'
import { parseDemoFlags } from '../src/demo/cli'
import { DEMO_STATE } from '../src/demo/runtime'
import { viteUrl } from '../src/demo/plan'
import { ROOT, apiClient, apiUrl, demoDir, demoEnv, demoToken, probe, say, startServer, waitHealthy } from './demoKit'

const USAGE = `Usage: npm run demo:local [-- --reset] [--speed N] [--seed S] [--date YYYY-MM-DD] [--no-web] [--clean]
       npm run demo:local:clean   (the same with --clean)

Starts the offline demo (DEMO_MODE=true): the API server and the web app on
localhost. Settings come from .env.demo; flags override them. --clean sets
DEMO_CLEAN_UI=true: the web app hides the demo banner and floating badge for
recording (press D for the replay controls); DEMO_MODE is enforced as before.`

let server: ChildProcess | null = null
let web: ChildProcess | null = null

function stop(code = 0) {
  for (const c of [web, server]) if (c && c.exitCode === null) c.kill('SIGTERM')
  setTimeout(() => process.exit(code), 500).unref()
}

async function main() {
  const parsed = parseDemoFlags(process.argv.slice(2), process.env)
  if (!parsed.ok) {
    console.error(`[demo] ${parsed.message}\n${USAGE}`)
    process.exit(2)
  }
  const f = parsed.flags
  if (f.help) {
    console.log(USAGE)
    return
  }
  const overrides: Record<string, string> = {}
  if (f.speed !== undefined) overrides.DEMO_SPEED = String(f.speed)
  if (f.seed !== undefined) overrides.DEMO_SEED = f.seed
  if (f.date !== undefined) overrides.DEMO_DATE = f.date
  if (f.clean) overrides.DEMO_CLEAN_UI = 'true'
  const base0 = demoEnv(overrides)
  const dir = demoDir(base0)
  const token = demoToken(dir)
  const env = { ...base0, NCT_API_TOKEN: token }
  const base = apiUrl(env)

  const already = await probe(base, token)
  if (already === 'demo') {
    say(`A demo server is already running at ${base}. Stop it first (Ctrl+C in its terminal).`)
    process.exit(1)
  }
  if (already === 'other') {
    say(`Something else is answering on ${base} (not a DEMO_MODE server). Refusing to start next to it.`)
    process.exit(1)
  }
  if (f.reset) {
    for (const n of DEMO_STATE) rmSync(path.join(dir, n), { recursive: true, force: true })
    say(`Reset: demo state in ${dir} wiped; replaying from the seed.`)
  }

  say('Starting the DEMO_MODE API server (offline: no broker network calls)…')
  server = startServer(env)
  server.on('exit', code => {
    say(`The demo server exited (code ${code}).`)
    stop(code ?? 1)
  })
  await waitHealthy(base, server)
  const mode = await apiClient(base, token)<{ label: string; demo: { seed: string; date: string; cleanUi: boolean; clock: { speed: number } } }>('GET', '/mode')
  if (mode.body.label !== 'SIMULATED') {
    say(`The server reports ${mode.body.label}, not SIMULATED: stopping (fail closed).`)
    stop(1)
    return
  }
  say(`Mode: DEMO / SIMULATED · seed ${mode.body.demo.seed} · replay from ${mode.body.demo.date} at ${mode.body.demo.clock.speed}x`)

  if (f.noWeb) {
    say(`API ready at ${base} (token in ${path.join(dir, 'api-token')}). Ctrl+C to stop.`)
    return
  }
  const viteBin = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js')
  web = spawn(process.execPath, [viteBin, '--host', '127.0.0.1'], {
    cwd: path.join(ROOT, 'apps', 'web'),
    env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', TMPDIR: process.env.TMPDIR ?? '', NCT_API_TOKEN: token, NCT_API_URL: base },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let printed = false
  web.stdout?.setEncoding('utf8')
  web.stdout?.on('data', (chunk: string) => {
    for (const line of chunk.split('\n')) {
      const url = viteUrl(line)
      if (url && !printed) {
        printed = true
        console.log('')
        say('┌──────────────────────────────────────────────────────────────')
        say(`│  DEMO / SIMULATED is ready:  ${url}`)
        say('│  Offline: simulated market data and a simulated broker.')
        if (mode.body.demo.cleanUi) say('│  Clean UI (DEMO_CLEAN_UI): banner hidden; press D for speed / kill switch.')
        say('│  Run the scripted showcase in another terminal:  npm run demo:showcase')
        say('└──────────────────────────────────────────────────────────────')
        say('Ctrl+C stops the web app and the demo server.')
      }
    }
  })
  web.stderr?.setEncoding('utf8')
  web.stderr?.on('data', (c: string) => process.stderr.write(c))
  web.on('exit', code => {
    say(`The web dev server exited (code ${code}).`)
    stop(code ?? 1)
  })
}

process.on('SIGINT', () => stop(0))
process.on('SIGTERM', () => stop(0))
main().catch(e => {
  console.error(`[demo] ${(e as Error)?.message ?? e}`)
  stop(1)
})
