/**
 * Full simulated runs through the product's own live runner, OrderManager
 * (every guard), kill switch, restart handling and the hash-chained ledger,
 * on a manual replay clock (deterministic), against the simulated broker.
 */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { istTime, verifyChain } from '@nct/core'
import { createApp } from '../api/app'
import { loadConfig } from '../config'
import { immediateBuySpec } from '../live/spec'
import type { LiveRun } from '../live/types'
import { parseDemoDate } from './clock'
import { mountDemoRoutes } from './routes'
import { DemoRuntime, cleanUiOn, demoSettings } from './runtime'
import { BOLLINGER_VOLUME, DEMO_STRATEGIES } from './strategies'

const DAY = parseDemoDate('2026-12-01')
const CONFIRM = 'PLACE_REAL_ORDER'
let dir = ''
const logs: string[] = []
const make = () => DemoRuntime.create({
  settings: { seed: 'nct-demo-1', date: '2026-12-01', speed: 60, dir }, log: m => void logs.push(m), clockMode: 'manual', env: {},
})

/** Every test here fails if anything in the demo runtime calls fetch: the demo makes no network call at all. */
const realFetch = globalThis.fetch
let fetchCalls: string[] = []
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'nct-demo-'))
  logs.length = 0
  fetchCalls = []
  globalThis.fetch = (async (input: unknown) => {
    fetchCalls.push(String(input))
    throw new Error(`DEMO_MODE made a network call: ${String(input)}`)
  }) as typeof fetch
})
afterEach(async () => {
  globalThis.fetch = realFetch
  await rm(dir, { recursive: true, force: true })
  expect(fetchCalls).toEqual([])
})

/** Runs the replay until the run ends (or `until`), returning its final state. */
async function drive(rt: DemoRuntime, id: string, until = istTime(DAY, 15 * 60 + 30)): Promise<LiveRun> {
  const step = 60_000
  for (let t = rt.clock.now(); t < until; t += step) {
    await rt.clock.runUntil(Math.min(until, t + step))
    const r = (await rt.live.get(id))!
    if (!['armed', 'entering', 'holding', 'exiting'].includes(r.status)) return r
  }
  return (await rt.live.get(id))!
}

describe('demo runtime: a full simulated run through the live runner', () => {
  it('armed -> entry -> holding -> exit by target or stop, with broker fills and a verified ledger', async () => {
    const rt = await make()
    const started = await rt.live.start({ spec: BOLLINGER_VOLUME.spec, confirm: CONFIRM })
    expect(started.kind).toBe('started')
    if (started.kind !== 'started') return
    expect(started.run).toMatchObject({ status: 'armed', mode: 'REAL', target: 'demo', label: 'SIMULATED' })

    const run = await drive(rt, started.id)
    expect(run.status).toBe('closed')
    expect(['target', 'stop']).toContain(run.exitReason)
    const statuses = run.history.map(h => h.event)
    expect(statuses.some(e => e.startsWith('armed: checking at every 5m bar close'))).toBe(true)
    expect(statuses).toContain('conditions matched: placing the entry')
    expect(statuses.some(e => /^entry filled \(TRADED\) at ₹/.test(e))).toBe(true)
    expect(statuses.some(e => /^exit filled \(TRADED\) at ₹/.test(e))).toBe(true)
    expect(run.entry?.outcome).toBe('sent')

    // The broker really saw both orders, through OrderManager.
    const orders = rt.broker.orders.filter(o => !o.seed)
    expect(orders.map(o => [o.side, o.status])).toEqual([['BUY', 'TRADED'], ['SELL', 'TRADED']])
    expect(orders[0].correlationId).toBe(`${run.id}-e1`)

    // The ledger came from the run, and its chain verifies.
    const { entries, status } = await rt.ledger.view()
    expect(status).toEqual({ state: 'verified' })
    expect(await verifyChain(entries)).toEqual({ state: 'verified' })
    expect(entries.map(e => e.type)).toEqual(['activation', 'signal', 'fill', 'exit'])
    expect(entries.every(e => e.reason.includes('[DEMO · simulated broker]'))).toBe(true)
    expect(entries[2].price).toBe(run.position.entryPrice)
    expect(entries[3].price).toBe(run.exitPrice)
    // No Dhan anything was involved.
    expect(logs.join('\n')).not.toMatch(/dhan\.co/)
  })

  it('a guard blocks the entry: TCS is over the ₹2,000 order value cap; nothing reaches the broker', async () => {
    const rt = await make()
    rt.clock.jumpTo(istTime(DAY, 10 * 60))
    const r = await rt.live.start({ spec: immediateBuySpec('TCS', 0.4, 0.3), confirm: CONFIRM })
    expect(r.kind === 'started' && r.run.status).toBe('entry_rejected')
    expect(r.kind === 'started' && r.run.message).toMatch(/max|Order value ₹\d+(\.\d+)? is over the maximum of ₹2000/)
    expect(rt.broker.orders.filter(o => !o.seed)).toEqual([])
    const types = (await rt.ledger.view()).entries.map(e => e.type)
    expect(types).toEqual(['activation', 'rejection'])
  })

  it('a direct order with a limit 15% off the market is blocked by the price-band guard and logged', async () => {
    const rt = await make()
    rt.clock.jumpTo(istTime(DAY, 10 * 60))
    const last = rt.market.getQuote('WIPRO', rt.clock.now())!
    const r = await rt.orders.place({ side: 'BUY', symbol: 'WIPRO', quantity: 1, orderType: 'LIMIT', price: Math.round(last * 0.85 * 20) / 20, correlationId: 'demo-band-1', confirm: CONFIRM })
    expect(r.kind === 'done' && r.order.reasons.map(x => x.guard)).toEqual(['price_band'])
    const e = (await rt.ledger.view()).entries
    expect(e.map(x => x.type)).toEqual(['rejection'])
    expect(e[0].reason).toMatch(/price_band/)
  })

  it('the broker refuses for insufficient funds even when every guard passes', async () => {
    const rt = await make()
    rt.clock.jumpTo(istTime(DAY, 10 * 60))
    rt.broker.setAvailableBalance(20)
    const r = await rt.live.start({ spec: immediateBuySpec('WIPRO', 0.4, 0.3), confirm: CONFIRM })
    expect(r.kind).toBe('started')
    const run = await drive(rt, r.kind === 'started' ? r.id : '')
    expect(run.status).toBe('entry_not_filled')
    expect(run.message).toMatch(/REJECTED/)
    expect(rt.broker.orders.at(-1)?.reason).toMatch(/insufficient funds/)
  })

  it('the kill switch stops a holding run (needs_attention), blocks new entries, and ack clears it', async () => {
    const rt = await make()
    rt.clock.jumpTo(istTime(DAY, 10 * 60))
    const r = await rt.live.start({ spec: immediateBuySpec('WIPRO', 5, 5), confirm: CONFIRM })
    if (r.kind !== 'started') throw new Error('not started')
    await rt.clock.runUntil(rt.clock.now() + 10_000)
    expect((await rt.live.get(r.id))!.status).toBe('holding')

    rt.setKillSwitch(true)
    const halted = await drive(rt, r.id, rt.clock.now() + 60_000)
    expect(halted.status).toBe('needs_attention')
    expect(halted.message).toMatch(/Kill switch is on/)

    // A new run is refused until a person acknowledges the halted one...
    const blocked = await rt.live.start({ spec: immediateBuySpec('WIPRO', 1, 1), confirm: CONFIRM })
    expect(blocked.kind === 'conflict' && blocked.reason).toBe('needs_attention')
    expect((await rt.live.ack(r.id, 'closed in the demo')).kind).toBe('acknowledged')
    // ...and with the switch still on, the entry itself is refused.
    const again = await rt.live.start({ spec: immediateBuySpec('WIPRO', 1, 1), confirm: CONFIRM })
    expect(again.kind === 'started' && again.run.status).toBe('entry_rejected')
    expect(again.kind === 'started' && again.run.message).toMatch(/Kill switch is on/)
    rt.setKillSwitch(false)

    const types = (await rt.ledger.view()).entries.map(e => e.type)
    expect(types).toEqual(['activation', 'fill', 'pause', 'resume', 'activation', 'rejection'])
  })

  it('a restart marks an in-progress run needs_attention and sends nothing (restart handling)', async () => {
    const rt = await make()
    rt.clock.jumpTo(istTime(DAY, 10 * 60))
    const r = await rt.live.start({ spec: immediateBuySpec('WIPRO', 5, 5), confirm: CONFIRM })
    if (r.kind !== 'started') throw new Error('not started')
    await rt.clock.runUntil(rt.clock.now() + 10_000)
    rt.stop()
    const sent = rt.broker.orders.length

    const rt2 = await make() // same DEMO_DIR: a restart
    const after = (await rt2.live.get(r.id))!
    expect(after.status).toBe('needs_attention')
    expect(after.message).toMatch(/server restarted while this run was holding/)
    expect(rt2.broker.orders.length).toBe(sent)
    // The clock resumed where it was, not at 09:14.
    expect(rt2.clock.now()).toBeGreaterThanOrEqual(istTime(DAY, 10 * 60))
  })

  it('reset wipes runs, orders, ledger and clock, and the same seed gives the same run again', async () => {
    const rt = await make()
    const first = await rt.live.start({ spec: BOLLINGER_VOLUME.spec, confirm: CONFIRM })
    const a = await drive(rt, first.kind === 'started' ? first.id : '')
    await rt.reset()
    expect((await rt.ledger.view()).entries).toEqual([])
    expect(await rt.live.get(a.id)).toBeNull()
    const second = await rt.live.start({ spec: BOLLINGER_VOLUME.spec, confirm: CONFIRM })
    const b = await drive(rt, second.kind === 'started' ? second.id : '')
    expect([b.status, b.exitReason, b.position.entryPrice, b.exitPrice]).toEqual([a.status, a.exitReason, a.position.entryPrice, a.exitPrice])
  })
})

describe('DEMO_CLEAN_UI', () => {
  it('is off unless true/1/yes/on, reaches GET /mode as demo.cleanUi, and changes nothing else', async () => {
    expect(cleanUiOn({})).toBe(false)
    expect(cleanUiOn({ DEMO_CLEAN_UI: 'false' })).toBe(false)
    expect(cleanUiOn({ DEMO_CLEAN_UI: 'TRUE' })).toBe(true)
    expect(cleanUiOn({ DEMO_CLEAN_UI: '1' })).toBe(true)
    expect(demoSettings({ DEMO_CLEAN_UI: 'true' }, dir).cleanUi).toBe(true)
    const rt = await DemoRuntime.create({
      settings: { ...demoSettings({ DEMO_CLEAN_UI: 'true' }, dir) }, log: m => void logs.push(m), clockMode: 'manual', env: {},
    })
    const config = loadConfig({ DEMO_MODE: 'true', DEMO_CLEAN_UI: 'true', DEMO_DIR: dir })
    const app = createApp({
      config, apiToken: 't0ken', market: rt.market, runs: rt.runs, orders: rt.orders, live: rt.live, account: rt.account,
      store: rt.runStore, now: () => rt.clock.now(), demo: () => rt.info(), equities: async () => rt.equities(),
    })
    const mode = await (await app.request('/mode', { headers: { 'x-api-token': 't0ken' } })).json() as { label: string; orders: { target: string }; demo: { cleanUi: boolean } }
    expect(mode.demo.cleanUi).toBe(true)
    expect(mode.label).toBe('SIMULATED')
    expect(mode.orders.target).toBe('demo')
    rt.stop()
  })
})

describe('demo API', () => {
  it('GET /mode says DEMO / SIMULATED with the demo target; the demo routes work behind the token', async () => {
    const rt = await make()
    const config = loadConfig({ DEMO_MODE: 'true', DEMO_DIR: dir, DHAN_ENV: 'live', DRY_RUN: 'false' })
    const app = createApp({
      config, apiToken: 't0ken', market: rt.market, runs: rt.runs, orders: rt.orders, live: rt.live, account: rt.account,
      store: rt.runStore, now: () => rt.clock.now(), demo: () => rt.info(), equities: async () => rt.equities(),
    })
    mountDemoRoutes(app, rt)
    const get = (p: string, init: RequestInit = {}) => app.request(p, { ...init, headers: { 'x-api-token': 't0ken', 'content-type': 'application/json' } })
    const mode = await (await get('/mode')).json() as { label: string; orders: { target: string; url: string }; demo: { on: boolean; seed: string } }
    expect(mode.label).toBe('SIMULATED')
    expect(mode.orders.target).toBe('demo')
    expect(mode.orders.url).toMatch(/^sim:\/\//)
    expect(mode.demo).toMatchObject({ on: true, seed: 'nct-demo-1', cleanUi: false })
    expect((await app.request('/demo/state')).status).toBe(401)

    const acct = await (await get('/account/funds')).json() as { source: string; data: { availableBalance: number } }
    expect(acct.source).toMatch(/Simulated broker/)
    expect(acct.data.availableBalance).toBe(50_000)
    const search = await (await get('/instruments/search?q=sbi')).json() as { results: { symbol: string; supported: boolean }[] }
    expect(search.results[0]).toMatchObject({ symbol: 'SBIN', supported: false })

    expect((await (await get('/demo/kill', { method: 'POST', body: JSON.stringify({ on: true }) })).json() as { killSwitch: boolean }).killSwitch).toBe(true)
    expect(rt.orders.killSwitchActive()).toMatch(/KILL exists/)
    await get('/demo/kill', { method: 'POST', body: JSON.stringify({ on: false }) })
    expect(rt.orders.killSwitchActive()).toBeNull()

    // Every sample is offered at once (nothing to run first); POST saves the same set.
    expect(((await (await get('/demo/strategies')).json()) as { strategies: unknown[] }).strategies).toHaveLength(DEMO_STRATEGIES.length)
    expect(((await (await get('/demo/strategies', { method: 'POST' })).json()) as { strategies: unknown[] }).strategies).toHaveLength(DEMO_STRATEGIES.length)
    const audit = await (await get('/audit')).json() as { status: { state: string } }
    expect(audit.status.state).toBe('verified')
  })
})
