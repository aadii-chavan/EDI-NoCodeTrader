/**
 * Starts one live run from the command line, through the same LiveRunService
 * as POST /live-runs, and prints its state every 5 seconds until it ends:
 *
 *   npm run live:start -w apps/server -- --symbol WIPRO --tp 0.3 --sl 0.3
 *   npm run live:start -w apps/server -- --symbol WIPRO --confirm PLACE_REAL_ORDER
 *
 * Buys 1 share at once (immediate entry), exits at +tp% / -sl% (default 0.3
 * each; core accepts 0.01 to 100), at the 15:10 IST square-off, or on Ctrl+C.
 *
 * Without --confirm PLACE_REAL_ORDER it is always a DRY run: nothing is sent
 * and fills are simulated at the last price. With it, orders are sent only
 * when DRY_RUN=false too, to DHAN_ENV (sandbox or live), and every order
 * guard still applies (kill switch, hours, value, price band, tick).
 *
 * Ctrl+C asks the run to stop (cancel an unfilled entry, or exit now if
 * holding) and keeps printing until it ends; a second Ctrl+C quits at once
 * and leaves the run for the server to mark needs_attention on its next start.
 *
 * Refuses to start while another live run is in progress or needs attention
 * (409 rules, read from the shared run store). This script never runs
 * recover(): that would mark a run the server owns as needs_attention.
 */
import { parseArgs } from 'node:util'
import { INSTRUMENTS, errorsOf, findInstrument, normSymbol, validateSpec } from '@nct/core'
import { orderTarget, redact, secretsOf } from '../src/config'
import { DhanMarket } from '../src/market'
import { runMain, setup } from '../src/dhan/setup'
import { DEFAULT_LIVE_PCT, immediateBuySpec } from '../src/live/spec'
import { isActive } from '../src/live/types'
import type { LiveRun } from '../src/live/types'
import { createLiveRunService } from '../src/live/wiring'
import { CONFIRM_PHRASE } from '../src/orders/types'
import { createOrderManager } from '../src/orders/wiring'

const PRINT_MS = 5_000

const pct = (name: string, v: string | undefined) => {
  if (v === undefined) return DEFAULT_LIVE_PCT
  const n = Number(v)
  if (v.trim() === '' || !Number.isFinite(n)) throw new Error(`--${name} must be a number of percent, e.g. 0.3`)
  return n
}

const istClock = (t: number) => new Date(t).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false })
const rs = (p: number | null) => (p === null ? '-' : `₹${Math.round(p * 100) / 100}`)

function line(r: LiveRun): string {
  const last = r.history.at(-1)
  return [
    `[${istClock(Date.now())} IST]`, `${r.id}`, `${r.label}/${r.mode}`, r.status.toUpperCase(),
    `pos ${r.position.qty}${r.position.entryPrice !== null ? ` @ ${rs(r.position.entryPrice)}` : ''}`,
    `last ${rs(r.lastPrice)}`, `target ${rs(r.targetPrice)}`, `stop ${rs(r.stopPrice)}`,
    r.exitReason ? `exit ${r.exitReason}${r.exitPrice !== null ? ` @ ${rs(r.exitPrice)}` : ''}` : '',
    last ? `| ${last.event}` : '',
  ].filter(Boolean).join('  ')
}

runMain(async () => {
  const { values } = parseArgs({
    options: { symbol: { type: 'string' }, tp: { type: 'string' }, sl: { type: 'string' }, confirm: { type: 'string' } },
    strict: true,
  })
  const raw = values.symbol ?? 'WIPRO'
  const ins = findInstrument(raw) ?? INSTRUMENTS.find(i => i.symbol.replace(/\s+/g, '') === normSymbol(raw).replace(/\s+/g, ''))
  if (!ins) throw new Error(`Unknown symbol "${raw}". Listed: ${INSTRUMENTS.map(i => i.symbol).join(', ')}`)

  const spec = immediateBuySpec(ins.symbol, pct('tp', values.tp), pct('sl', values.sl))
  const issues = errorsOf(validateSpec(spec, INSTRUMENTS))
  if (issues.length) {
    console.error(`Invalid strategy:\n${issues.map(i => `  ${i.path}: ${i.message}`).join('\n')}`)
    process.exit(2)
  }
  if (values.confirm !== undefined && values.confirm !== CONFIRM_PHRASE) {
    console.log(`--confirm is not "${CONFIRM_PHRASE}": this is a DRY run.`)
  }

  const s = await setup([ins.symbol])
  const scrub = (t: string) => redact(t, secretsOf(s.config))
  const market = new DhanMarket({ client: s.client, store: s.store, instruments: () => s.resolve(), log: s.log, feed: { intradayDays: 2, dailyDays: 15 } })
  const orders = createOrderManager({ config: s.config, dhan: s, market, log: s.log, redact: scrub })
  const live = createLiveRunService({ config: s.config, dhan: s, market, orders, log: s.log, redact: scrub })

  const t = orderTarget(s.config)
  console.log(`\nOrders target ${t.target.toUpperCase()} ${t.url}; real sends ${t.realSends}; confirm ${values.confirm === CONFIRM_PHRASE ? 'given' : 'not given'}`)
  console.log(`Strategy: BUY 1 ${ins.symbol} now; take profit ${spec.exits.takeProfitPct}%, stop loss ${spec.exits.stopLossPct}%, square-off 15:10 IST`)

  // The same body POST /live-runs takes. Without --confirm, no confirm is passed at all.
  const started = await live.start({ spec, ...(values.confirm !== undefined ? { confirm: values.confirm } : {}) })
  if (started.kind === 'invalid') {
    console.error(`Refused:\n${started.errors.map(e => `  ${e}`).join('\n')}`)
    process.exit(2)
  }
  if (started.kind === 'conflict') {
    console.error(`Refused (another run): ${scrub(started.message)}`)
    process.exit(3)
  }
  const id = started.id
  console.log(`\nStarted ${id}: ${started.run.mode} to ${started.run.target.toUpperCase()} (${started.run.label})${started.run.message ? `\n${scrub(started.run.message)}` : ''}\n`)

  let ended = false
  let stopping = false
  const finish = async () => {
    if (ended) return
    ended = true
    clearInterval(timer)
    const r = (await live.get(id))!
    console.log(`\nFinal state:\n${scrub(JSON.stringify(r, null, 2))}`)
    console.log(`\n${r.status.toUpperCase()}${r.message ? `: ${scrub(r.message)}` : ''}`)
    process.exit(r.status === 'needs_attention' ? 1 : 0)
  }
  const print = async () => {
    const r = await live.get(id)
    if (!r) return
    console.log(scrub(line(r)))
    if (!isActive(r.status)) await finish()
  }
  const timer = setInterval(() => void print(), PRINT_MS)
  await print()

  process.on('SIGINT', () => {
    if (stopping) {
      console.log(`\nQuitting now. ${id} may still be in progress: the server marks it needs_attention on its next start; check the Dhan app.`)
      process.exit(130)
    }
    stopping = true
    console.log(`\nStopping ${id} (Ctrl+C again to quit at once)...`)
    void live.stop(id).then(r => r && print())
  })
})
