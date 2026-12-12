/**
 * npm run demo:showcase [-- --reset] [--speed 120]
 *
 * The scripted showcase, on the replay clock, through the product's own HTTP
 * API (so everything goes through OrderManager, its guards, the live runner
 * and the audit ledger exactly as clicks in the web app would):
 *
 *   0. Saves the nine sample strategies (the web app imports them).
 *   1. Full run: the Bollinger strategy, armed -> entry -> holding -> exit
 *      by target or stop, against the simulated broker.
 *   2. A guard blocks an order: an enter-now run on TCS is over the ₹2,000
 *      order-value cap, and a WIPRO limit 15% under the market is outside
 *      the 10% price band. Nothing reaches the broker.
 *   3. The broker refuses: with the simulated balance cut to ₹20 every
 *      guard passes but the order is REJECTED for insufficient funds.
 *   4. The kill switch: a WIPRO run is holding; the switch goes on; the run
 *      halts as needs_attention; new runs and manual orders are refused;
 *      a person acknowledges, the switch goes off and the position is
 *      closed by hand.
 *
 * With a demo server already running (npm run demo:local) it drives that
 * one, so the web app shows every step live. Otherwise it starts its own
 * DEMO_MODE server for the run and stops it at the end (state is kept).
 * --reset wipes the demo state first and starts from the same seed, so the
 * showcase plays out the same way every time.
 */
import type { ChildProcess } from 'node:child_process'
import { immediateBuySpec } from '../src/live/spec'
import { istParts } from '@nct/core'
import { istClock, parseDemoFlags } from '../src/demo/cli'
import { BOLLINGER_VOLUME, DEMO_STRATEGIES } from '../src/demo/strategies'
import type { LiveRun } from '../src/live/types'
import { apiClient, apiUrl, demoDir, demoEnv, demoToken, probe, say, sleep, startServer, waitHealthy } from './demoKit'
import type { Api } from './demoKit'

const CONFIRM = 'PLACE_REAL_ORDER'
const DONE = new Set(['closed', 'entry_not_filled', 'entry_rejected', 'stopped', 'no_signal', 'needs_attention', 'acknowledged'])
const line = (s = '') => console.log(s)
const head = (s: string) => line(`\n━━ ${s} ${'━'.repeat(Math.max(0, 66 - s.length))}`)

type Mode = { demo: { clock: { now: number; speed: number } } }

async function clockNow(api: Api): Promise<number> {
  return (await api<Mode>('GET', '/mode')).body.demo.clock.now
}

/** Polls a live run, printing each new history line with its market time, until it ends (or `until` says so). */
/** History lines already printed, per run (a run can be followed in several steps). */
const printed = new Map<string, number>()

async function follow(api: Api, id: string, until: (r: LiveRun) => boolean = r => DONE.has(r.status), timeoutMs = 240_000): Promise<LiveRun> {
  let shown = printed.get(id) ?? 0
  const end = Date.now() + timeoutMs
  for (;;) {
    const r = (await api<LiveRun>('GET', `/live-runs/${id}`)).body
    for (const h of r.history.slice(shown)) {
      // Armed checks that did not match are summarised, not printed one by one.
      if (/^(no match|conditions did not match)/i.test(h.event) || h.event.startsWith('check ')) continue
      line(`   ${istClock(h.at)}  ${h.event}`)
    }
    shown = r.history.length
    printed.set(id, shown)
    if (until(r)) return r
    if (Date.now() > end) throw new Error(`Run ${id} did not finish in time (status ${r.status}).`)
    await sleep(300)
  }
}

async function start(api: Api, spec: unknown) {
  const r = await api<{ id: string; status: string; error?: string; message?: string }>('POST', '/live-runs', { spec, confirm: CONFIRM })
  if (r.status !== 202) throw new Error(`POST /live-runs answered ${r.status}: ${r.body.message ?? r.body.error}`)
  return r.body.id
}

/** Leaves no run in the way: stops an active one, acknowledges a needs_attention one. */
async function clearRuns(api: Api) {
  const { runs } = (await api<{ runs: { id: string; status: string }[] }>('GET', '/demo/live-runs')).body
  for (const r of runs) {
    if (r.status === 'needs_attention') {
      await api('POST', `/live-runs/${r.id}/ack`, { note: 'cleared by demo:showcase before a new scenario' })
      say(`acknowledged ${r.id} (was needs_attention)`)
    } else if (['armed', 'entering', 'holding', 'exiting'].includes(r.status)) {
      await api('POST', `/live-runs/${r.id}/stop`)
      await follow(api, r.id, x => !['armed', 'entering', 'holding', 'exiting'].includes(x.status), 60_000)
      say(`stopped ${r.id}`)
    }
  }
}

async function showcase(api: Api, reset: boolean, speed: number) {
  if (reset) {
    await api('POST', '/demo/reset')
    say('Reset: demo state wiped; replaying from the seed at 09:14 IST.')
  }
  await api('POST', '/demo/kill', { on: false })
  let state = (await api<{ seed: string; date: string; clock: { now: number } }>('POST', '/demo/clock', { speed, paused: false })).body
  // The scenarios need a session ahead of them: past 11:00 IST, move to the next trading day's open.
  const minutes = istParts(state.clock.now).minutes
  if (minutes > 11 * 60) {
    state = (await api<typeof state>('POST', '/demo/clock', { next: 'session' })).body
    say(`Market time was late in the session: skipped to ${istParts(state.clock.now).dateKey} 09:14 IST (use --reset to replay from the seed's first day).`)
  }
  say(`DEMO / SIMULATED · seed ${state.seed} · ${state.date} · market time ${istClock(state.clock.now)} IST · ${speed}x`)
  await clearRuns(api)

  head(`0 · ${DEMO_STRATEGIES.length} sample strategies`)
  await api('POST', '/demo/strategies')
  for (const s of DEMO_STRATEGIES) line(`   + ${s.name}`)
  line('   (the web app imports them into Your Strategies)')

  head('1 · Full run on the replay clock: armed → entry → holding → exit')
  line(`   ${BOLLINGER_VOLUME.name}: TP +${BOLLINGER_VOLUME.spec.exits.takeProfitPct}%, SL −${BOLLINGER_VOLUME.spec.exits.stopLossPct}%`)
  const r1 = await follow(api, await start(api, BOLLINGER_VOLUME.spec))
  if (r1.status === 'closed') line(`   ✔ ${r1.message}`)
  else line(`   ! ended ${r1.status}: ${r1.message}${r1.status === 'no_signal' ? '  (run with --reset to replay the session from 09:14)' : ''}`)

  head('2 · A guard blocks the order')
  await clearRuns(api)
  const r2 = await follow(api, await start(api, immediateBuySpec('TCS', 0.4, 0.3)))
  line(`   ✔ TCS enter-now run: ${r2.status}`)
  const now2 = await clockNow(api)
  const q = (await api<{ price: number | null }>('GET', '/quote/WIPRO')).body.price
  if (q !== null) {
    const price = Math.round(q * 0.85 * 20) / 20
    const o = await api<{ order: { reasons: { guard: string; message: string }[] } }>('POST', '/orders', {
      side: 'BUY', symbol: 'WIPRO', quantity: 1, orderType: 'LIMIT', price, correlationId: `show-band-${now2.toString(36)}`, confirm: CONFIRM,
    })
    line(`   ${istClock(now2)}  WIPRO BUY LIMIT ₹${price} (15% under ₹${q}) -> HTTP ${o.status}`)
    for (const g of o.body.order.reasons) line(`   ✔ blocked by ${g.guard}: ${g.message}`)
  }

  head('3 · The broker refuses: insufficient funds (every guard passed)')
  await clearRuns(api)
  const funds = (await api<{ data: { availableBalance: number } }>('GET', '/account/funds')).body.data.availableBalance
  await api('POST', '/demo/account/funds', { available: 20 })
  line('   simulated balance set to ₹20')
  const r3 = await follow(api, await start(api, immediateBuySpec('WIPRO', 0.4, 0.3)))
  const o3 = r3.entry ? (await api<{ order: { status: string; error: string | null } }>('GET', `/orders/${r3.entry.correlationId}`)).body.order : null
  line(`   ✔ ${r3.status}: the guards passed and the order was sent; the simulated broker answered ${o3?.status ?? '?'}: ${o3?.error ?? ''}`)
  await api('POST', '/demo/account/funds', { available: funds })
  line(`   balance restored to ₹${funds}`)

  head('4 · The kill switch stops a run')
  await clearRuns(api)
  const id4 = await start(api, immediateBuySpec('WIPRO', 5, 5))
  await follow(api, id4, r => r.status === 'holding' || DONE.has(r.status))
  await sleep(1500)
  line('   >>> kill switch ON (DEMO_DIR/KILL, read on every check like /etc/nct/KILL)')
  await api('POST', '/demo/kill', { on: true })
  const r4 = await follow(api, id4)
  line(`   ✔ ${r4.status}: the runner sent nothing more and left the position for a person (in the demo, "the Dhan app" is the simulated broker's account panel)`)
  const blocked = await api<{ error: string; message: string }>('POST', '/live-runs', { spec: immediateBuySpec('WIPRO', 1, 1), confirm: CONFIRM })
  line(`   ✔ a new run is refused (${blocked.status} ${blocked.body.error}) until a person acknowledges the halted one`)
  const now4 = await clockNow(api)
  const qa = (await api<{ price: number | null }>('GET', '/quote/WIPRO')).body.price ?? 0
  const sellPx = Math.ceil(qa * 0.998 * 20) / 20
  const sellBody = (id: string) => ({ side: 'SELL', symbol: 'WIPRO', quantity: 1, orderType: 'LIMIT', price: sellPx, correlationId: id, confirm: CONFIRM })
  const manual = await api<{ order: { reasons: { guard: string }[] } }>('POST', '/orders', sellBody(`show-kill-${now4.toString(36)}`))
  line(`   ✔ a manual SELL while the switch is on: HTTP ${manual.status}, ${manual.body.order.reasons.map(x => x.guard).join(', ')}`)
  await api('POST', `/live-runs/${id4}/ack`, { note: 'Checked the simulated broker position (demo).' })
  line('   acknowledged by a person')
  await api('POST', '/demo/kill', { on: false })
  line('   >>> kill switch off')
  const closeId = `show-close-${now4.toString(36)}`
  const close = await api<{ order: { status: string } }>('POST', '/orders', sellBody(closeId))
  let closed = close.body.order.status
  for (let i = 0; i < 40 && !['TRADED', 'REJECTED', 'CANCELLED'].includes(closed); i++) {
    await sleep(250)
    closed = (await api<{ order: { status: string } }>('GET', `/orders/${closeId}`)).body.order.status
  }
  line(`   position closed by hand: manual SELL LIMIT ₹${sellPx} through OrderManager -> ${closed}`)

  head('Audit ledger (server, SHA-256 hash chain)')
  const audit = (await api<{ entries: { seq: number; ts: number; type: string; symbol: string; reason: string; hash: string }[]; status: { state: string } }>('GET', '/audit')).body
  for (const e of audit.entries.slice(-30)) line(`   #${String(e.seq).padStart(3)} ${istClock(e.ts)} ${e.type.padEnd(11)} ${e.symbol.padEnd(10)} ${e.reason.slice(0, 92)}`)
  line(`   ${audit.entries.length} entries · chain ${audit.status.state} · head ${audit.entries.at(-1)?.hash.slice(0, 16) ?? '—'}…`)
}

async function main() {
  const parsed = parseDemoFlags(process.argv.slice(2), process.env)
  if (!parsed.ok) {
    console.error(`[demo] ${parsed.message}\nUsage: npm run demo:showcase [-- --reset] [--speed N]`)
    process.exit(2)
  }
  const f = parsed.flags
  if (f.help) {
    console.log('Usage: npm run demo:showcase [-- --reset] [--speed N]   (default speed 120x)')
    return
  }
  const env0 = demoEnv(f.seed ? { DEMO_SEED: f.seed } : {})
  const dir = demoDir(env0)
  const token = demoToken(dir)
  const env = { ...env0, NCT_API_TOKEN: token }
  const base = apiUrl(env)
  const api = apiClient(base, token)

  let own: ChildProcess | null = null
  const running = await probe(base, token)
  if (running === 'other') {
    say(`Something that is not a DEMO_MODE server answers on ${base}. Refusing to run the showcase against it.`)
    process.exit(1)
  }
  if (running === 'demo') say(`Driving the running demo server at ${base} (watch the web app).`)
  else {
    say('No demo server running: starting one for the showcase (npm run demo:local shows it in the browser).')
    own = startServer(env, l => {
      if (/^\[(nct|demo)\]/.test(l) && !/\[api\]/.test(l)) console.log(`    ${l}`)
    })
    await waitHealthy(base, own)
  }
  try {
    await showcase(api, f.reset, f.speed ?? 120)
    line('\nDone. Open the web app (npm run demo:local) to see the runs, the account and the audit log.')
  } finally {
    if (own) {
      own.kill('SIGTERM')
      await sleep(400)
    }
  }
}

main().catch(e => {
  console.error(`[demo] ${(e as Error)?.message ?? e}`)
  process.exit(1)
})
