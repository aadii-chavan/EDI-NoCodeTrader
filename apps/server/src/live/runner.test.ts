/**
 * Live runner, end to end through the real OrderManager (every order guard
 * applies) with a fake broker, a fake clock, a fake price feed and a fake
 * scheduler. No network, no credentials.
 */
import { describe, expect, it } from 'vitest'
import { MINUTE_MS, defaultSpec, istTime } from '@nct/core'
import type { StrategySpec } from '@nct/core'
import { createApp } from '../api/app'
import { makeError } from '../dhan/errors'
import { OrderManager } from '../orders/manager'
import { MemoryOrderStore } from '../orders/store'
import type { Broker, BrokerAck, BrokerIntent, BrokerOrder } from '../orders/types'
import { MemoryRunStore } from '../runs/store'
import { LiveRunService, MemoryLiveRunStore } from './service'
import type { LiveRun } from './types'

/** Mon 14 Sep 2026 IST. */
const DAY = Date.UTC(2026, 8, 14) - 330 * MINUTE_MS
const at = (h: number, m: number, s = 0) => istTime(DAY, h * 60 + m) + s * 1000

type Fill = number | null // ms after placing until it fills; null = never

/** A broker whose fills are scripted per side and attempt. Never touches the network. */
class FakeBroker implements Broker {
  readonly name = 'fake'
  readonly target = 'mock' as const
  readonly calls: { op: string; side?: string; qty?: number; price?: number; id: string; at: number }[] = []
  private readonly orders = new Map<string, { intent: BrokerIntent; status: string; placedAt: number }>()
  private seq = 0
  buyFill: Fill = 3_000
  sellFills: Fill[] = [3_000]
  /** The next cancel finds the order already filled. */
  fillOnCancel = false
  private readonly clock: () => number
  constructor(clock: () => number) {
    this.clock = clock
  }

  private sells = 0
  private due(o: { intent: BrokerIntent; placedAt: number }, n: number): Fill {
    return o.intent.side === 'BUY' ? this.buyFill : this.sellFills[Math.min(n, this.sellFills.length - 1)]
  }
  private sellIndex = new Map<string, number>()

  async placeOrder(i: BrokerIntent): Promise<BrokerAck> {
    const id = `F${++this.seq}`
    this.calls.push({ op: 'place', side: i.side, qty: i.quantity, price: i.price, id, at: this.clock() })
    this.orders.set(id, { intent: i, status: 'PENDING', placedAt: this.clock() })
    if (i.side === 'SELL') this.sellIndex.set(id, this.sells++)
    return { orderId: id, status: 'PENDING' }
  }
  async getOrder(id: string): Promise<BrokerOrder> {
    const o = this.orders.get(id)!
    const d = this.due(o, this.sellIndex.get(id) ?? 0)
    if (o.status === 'PENDING' && d !== null && this.clock() - o.placedAt >= d) o.status = 'TRADED'
    return { orderId: id, status: o.status, filledQty: o.status === 'TRADED' ? 1 : 0, averagePrice: o.status === 'TRADED' ? o.intent.price : null, message: null }
  }
  async cancelOrder(id: string): Promise<BrokerAck> {
    this.calls.push({ op: 'cancel', id, at: this.clock() })
    const o = this.orders.get(id)!
    if (this.fillOnCancel && o.status === 'PENDING') o.status = 'TRADED'
    else if (o.status === 'PENDING') o.status = 'CANCELLED'
    return { orderId: id, status: o.status }
  }
  describePlace(i: BrokerIntent) {
    return { method: 'POST' as const, url: 'mock://orders', headers: {}, body: { ...i } }
  }
  describeCancel(id: string) {
    return { method: 'DELETE' as const, url: `mock://orders/${id}`, headers: {} }
  }
  sent(side: 'BUY' | 'SELL') {
    return this.calls.filter(c => c.op === 'place' && c.side === side)
  }
}

const immediate = (over: Partial<StrategySpec> = {}): StrategySpec => ({
  ...defaultSpec('WIPRO', 500), entryMode: 'immediate', conditions: [], ...over,
})
const REAL = 'PLACE_REAL_ORDER'

function harness(o: { start?: number; dryRun?: boolean; env?: 'live' | 'sandbox'; store?: MemoryLiveRunStore; orderStore?: MemoryOrderStore; broker?: FakeBroker } = {}) {
  const h = {
    clock: o.start ?? at(10, 0),
    price: (_t: number): number | null => 500,
    /** Close of the 5-minute bar starting at t, or null when that bar isn't in the data (yet). */
    close: (_t: number): number | null => 99,
    barRequests: 0,
    tasks: [] as { at: number; fn: () => Promise<void> }[],
    vars: {} as Record<string, string | undefined>,
    logs: [] as string[],
  }
  const broker = o.broker ?? new FakeBroker(() => h.clock)
  const config = { env: o.env ?? 'live', dryRun: o.dryRun ?? false } as const
  const orders = new OrderManager({
    broker, config, store: o.orderStore ?? new MemoryOrderStore(),
    resolve: async () => ({ securityId: 3787, tick: 0.05 }),
    lastPrice: async (_s, t) => h.price(t),
    now: () => h.clock, env: h.vars, exists: () => false, log: m => h.logs.push(m),
  })
  const store = o.store ?? new MemoryLiveRunStore()
  const service = new LiveRunService({
    store, config,
    deps: {
      orders, lastPrice: async (_s, t) => h.price(t), tick: async () => 0.05, now: () => h.clock, log: m => h.logs.push(m),
      // Completed 5-minute bars of today from 09:15, as far as the data goes.
      bars: async (_s, _tf, count, now) => {
        h.barRequests++
        const out = []
        for (let t = at(9, 15); t + 5 * MINUTE_MS <= now; t += 5 * MINUTE_MS) {
          const c = h.close(t)
          if (c !== null) out.push({ t, o: c, h: c, l: c, c, v: 1000 })
        }
        return out.slice(-count)
      },
    },
    schedule: (fn, ms) => h.tasks.push({ at: h.clock + ms, fn }),
  })
  /** Runs scheduled steps in time order until `until` (or until nothing is scheduled). */
  const drive = async (until = h.clock + 6 * 3600_000) => {
    for (let n = 0; n < 20_000; n++) {
      h.tasks.sort((a, b) => a.at - b.at)
      const t = h.tasks[0]
      if (!t || t.at > until) break
      h.tasks.shift()
      h.clock = t.at
      await t.fn()
    }
    h.clock = Math.max(h.clock, Math.min(until, h.clock))
  }
  const start = async (spec = immediate(), confirm: string | null = REAL) => {
    const r = await service.start({ spec, confirm: confirm ?? undefined })
    if (r.kind !== 'started') throw new Error(`not started: ${JSON.stringify(r)}`)
    return r.id
  }
  const state = async (id: string) => (await service.get(id))!
  return { h, broker, orders, service, store, drive, start, state }
}

const sold = (b: FakeBroker) => b.sent('SELL').reduce((s, c) => s + (c.qty ?? 0), 0)

describe('live runner (REAL mode through OrderManager, fake broker)', () => {
  it('entry fill, then target exit', async () => {
    const t = harness()
    const id = await t.start()
    // 0.1% buffer, floored to the 0.05 tick: 500 × 1.001 = 500.5
    expect(t.broker.sent('BUY')).toEqual([expect.objectContaining({ qty: 1, price: 500.5 })])
    await t.drive(at(10, 0, 10))
    let s = await t.state(id)
    expect(s).toMatchObject({ status: 'holding', position: { qty: 1, entryPrice: 500.5 } })
    expect(s.targetPrice).toBeCloseTo(520.52, 2)
    expect(s.stopPrice).toBeCloseTo(490.49, 2)
    t.h.price = tt => (tt >= at(10, 5) ? 521 : 505)
    await t.drive()
    s = await t.state(id)
    expect(s).toMatchObject({ status: 'closed', exitReason: 'target', position: { qty: 0 }, exitPrice: 520.5 })
    expect(t.broker.sent('SELL')).toEqual([expect.objectContaining({ qty: 1, price: 520.5 })]) // 521 × 0.999 ceiled to tick
    expect(s.label).toBe('LIVE')
    expect(s.mode).toBe('REAL')
  })

  it('entry fill, then stop exit', async () => {
    const t = harness()
    const id = await t.start()
    t.h.price = tt => (tt >= at(10, 3) ? 489 : 500)
    await t.drive()
    expect(await t.state(id)).toMatchObject({ status: 'closed', exitReason: 'stop', position: { qty: 0 } })
    expect(sold(t.broker)).toBe(1)
  })

  it('squares off at 15:10 IST', async () => {
    const t = harness({ start: at(15, 5) })
    const id = await t.start()
    await t.drive()
    const s = await t.state(id)
    expect(s).toMatchObject({ status: 'closed', exitReason: 'squareoff' })
    const sell = t.broker.sent('SELL')[0]
    expect(sell.at).toBeGreaterThanOrEqual(at(15, 10))
    expect(sell.at).toBeLessThan(at(15, 10, 10))
  })

  it('cancels an entry not filled within 60 s and ends entry_not_filled', async () => {
    const t = harness()
    t.broker.buyFill = null
    const id = await t.start()
    await t.drive()
    const s = await t.state(id)
    expect(s).toMatchObject({ status: 'entry_not_filled', position: { qty: 0 } })
    const cancel = t.broker.calls.find(c => c.op === 'cancel')!
    expect(cancel.at - t.broker.sent('BUY')[0].at).toBeGreaterThanOrEqual(60_000)
    expect(cancel.at - t.broker.sent('BUY')[0].at).toBeLessThan(63_000)
    expect(t.broker.sent('SELL')).toEqual([])
  })

  it('an exit not filled is cancelled and re-placed once at a fresher price, then needs_attention', async () => {
    const t = harness()
    t.broker.sellFills = [null, null]
    const id = await t.start()
    t.h.price = tt => (tt >= at(10, 2) ? 490 : 500)
    await t.drive(at(10, 2, 30))
    t.h.price = () => 488 // fresher, lower price for the re-placement
    await t.drive()
    const s = await t.state(id)
    expect(s.status).toBe('needs_attention')
    expect(s.message).toMatch(/not filled after 2 attempts.*Dhan app/)
    const sells = t.broker.sent('SELL')
    expect(sells.map(x => x.price)).toEqual([489.55, 487.55])
    expect(t.broker.calls.filter(c => c.op === 'cancel')).toHaveLength(2)
    expect(s.position.qty).toBe(1)
  })

  it('never sells more than held: an exit that fills as it is cancelled is not re-placed, and a stop while exiting adds nothing', async () => {
    const t = harness()
    t.broker.sellFills = [null]
    const id = await t.start()
    t.h.price = tt => (tt >= at(10, 2) ? 490 : 500)
    await t.drive(at(10, 2, 20))
    expect((await t.state(id)).status).toBe('exiting')
    expect((await t.service.stop(id))?.status).toBe('exiting') // manual stop while exiting: no second SELL
    t.broker.fillOnCancel = true
    await t.drive()
    const s = await t.state(id)
    expect(s).toMatchObject({ status: 'closed', position: { qty: 0 } })
    expect(sold(t.broker)).toBe(1)
    expect(sold(t.broker)).toBeLessThanOrEqual(t.broker.sent('BUY').length)
  })

  it('rejects a second run while one is active (409 through the API too)', async () => {
    const t = harness()
    await t.start()
    expect((await t.service.start({ spec: immediate(), confirm: REAL })).kind).toBe('conflict')
    const app = createApp({ config: { env: 'live', dryRun: false }, apiToken: 'tok', market: null, runs: null, store: new MemoryRunStore(), live: t.service })
    const res = await app.request('/live-runs', { method: 'POST', headers: { 'x-api-token': 'tok' }, body: JSON.stringify({ spec: immediate() }) })
    expect(res.status).toBe(409)
  })

  it('kill switch before entry: nothing is placed', async () => {
    const t = harness()
    t.h.vars.NCT_KILL = '1'
    const id = await t.start()
    expect(await t.state(id)).toMatchObject({ status: 'entry_rejected', position: { qty: 0 } })
    expect((await t.state(id)).message).toMatch(/Kill switch/)
    expect(t.broker.calls).toEqual([])
  })

  it('kill switch while holding: stops, sends nothing, needs_attention with a manual-close message', async () => {
    const t = harness()
    const id = await t.start()
    await t.drive(at(10, 0, 10))
    expect((await t.state(id)).status).toBe('holding')
    const before = t.broker.calls.length
    t.h.vars.NCT_KILL = '1'
    await t.drive()
    const s = await t.state(id)
    expect(s.status).toBe('needs_attention')
    expect(s.message).toMatch(/Kill switch.*sent nothing.*1 × WIPRO bought at ₹500.5.*Close the position manually in the Dhan app/)
    expect(t.broker.calls.slice(before).filter(c => c.op === 'place')).toEqual([])
    expect(t.h.tasks).toEqual([])
  })

  it('restart marks an in-progress run needs_attention and sends nothing', async () => {
    const t = harness()
    const id = await t.start()
    await t.drive(at(10, 0, 10))
    expect((await t.state(id)).status).toBe('holding')
    const callsBefore = t.broker.calls.length

    // A new process: same stores, fresh service, nothing scheduled.
    const t2 = harness({ store: t.store, broker: t.broker })
    t2.h.clock = at(10, 5)
    const recovered = await t2.service.recover()
    expect(recovered.map(r => r.id)).toEqual([id])
    const s = (await t2.store.get(id))!
    expect(s.status).toBe('needs_attention')
    expect(s.message).toMatch(/restarted while this run was holding, position 1 × WIPRO bought at ₹500.5.*Nothing was sent automatically/)
    await t2.drive()
    expect(t.broker.calls).toHaveLength(callsBefore)
    expect(t2.h.logs.some(l => l.includes('needs_attention after restart'))).toBe(true)
    // Not left "active" in the new process, but blocked until acknowledged.
    expect(await t2.service.start({ spec: immediate(), confirm: REAL })).toMatchObject({ kind: 'conflict', reason: 'needs_attention', id })
    expect((await t2.service.ack(id)).kind).toBe('acknowledged')
    expect((await t2.service.start({ spec: immediate(), confirm: REAL })).kind).toBe('started')
  })

  it('a send that may have been placed ends needs_attention', async () => {
    const t = harness()
    const original = t.broker.placeOrder.bind(t.broker)
    t.broker.placeOrder = async () => { throw makeError('timeout', 'no response within 10000 ms', { endpoint: 'POST /orders' }) }
    const id = await t.start()
    const s = await t.state(id)
    expect(s.status).toBe('needs_attention')
    expect(s.message).toMatch(/may or may not have been placed/)
    t.broker.placeOrder = original
  })

  it('stop: cancels an unfilled entry; exits at once when holding', async () => {
    const t = harness()
    t.broker.buyFill = null
    const a = await t.start()
    await t.drive(at(10, 0, 10))
    expect((await t.service.stop(a))?.status).toBe('stopped')

    const t2 = harness()
    const b = await t2.start()
    await t2.drive(at(10, 0, 10))
    expect((await t2.service.stop(b))?.status).toBe('exiting')
    await t2.drive()
    expect(await t2.state(b)).toMatchObject({ status: 'closed', exitReason: 'manual_stop' })
  })

  it('accepts BUY specs with an exit; conditional ones start armed', async () => {
    const t = harness()
    const noExit = await t.service.start({ spec: immediate({ exits: { takeProfitPct: null, stopLossPct: null } }) })
    expect(noExit.kind === 'invalid' && noExit.errors.join(' ')).toMatch(/take profit or a stop loss/)
    const cond = await t.service.start({ spec: { ...defaultSpec('WIPRO', 500), conditions: [{ ...defaultSpec('WIPRO', 500).conditions[0], timeframe: '5m' }] } })
    expect(cond.kind === 'started' && cond.run.status).toBe('armed')
    expect(t.broker.calls).toEqual([])
    const short = await t.service.start({ spec: immediate({ action: { side: 'SELL', symbol: 'WIPRO', sizing: { mode: 'auto' } } }) })
    expect(short.kind === 'invalid' && short.errors.join(' ')).toMatch(/no short selling/)
    expect((await t.service.start({ spec: { nope: 1 } })).kind).toBe('invalid')
  })
})

describe('DRY mode', () => {
  const walk = async (t: ReturnType<typeof harness>, id: string) => {
    t.h.price = tt => (tt >= at(10, 4) ? 525 : 500)
    await t.drive()
    return t.state(id)
  }

  it('walks the full lifecycle with no sends when DRY_RUN=true', async () => {
    const t = harness({ dryRun: true })
    const id = await t.start(immediate(), REAL)
    const s = await walk(t, id)
    expect(s).toMatchObject({ mode: 'DRY', label: 'LIVE DATA', target: 'live', status: 'closed', exitReason: 'target', position: { qty: 0 }, exitPrice: 525 })
    expect(s.entry).toMatchObject({ outcome: 'dry_run', fillPrice: 500 })
    expect(s.exits).toEqual([expect.objectContaining({ outcome: 'dry_run', fillPrice: 525 })])
    expect(t.broker.calls).toEqual([])
    expect(s.history.map(e => e.event).join('\n')).toMatch(/simulated fill/)
  })

  it('a missing confirm phrase means a dry run, even with DRY_RUN=false', async () => {
    const t = harness()
    const id = await t.start(immediate(), null)
    const s = await walk(t, id)
    expect(s).toMatchObject({ mode: 'DRY', label: 'LIVE DATA', status: 'closed' })
    expect(s.message ?? s.history[0].event).toBeTruthy()
    expect(t.broker.calls).toEqual([])
  })

  it('labels a sandbox run SIMULATED and records the target', async () => {
    const t = harness({ env: 'sandbox', dryRun: true })
    const id = await t.start()
    expect(await t.state(id)).toMatchObject({ target: 'sandbox', label: 'SIMULATED', mode: 'DRY' })
  })

  it('persists every transition', async () => {
    const t = harness({ dryRun: true })
    const id = await t.start()
    const seen: string[] = []
    const put = t.store.put.bind(t.store)
    t.store.put = async (r: LiveRun) => {
      seen.push(r.status)
      return put(r)
    }
    await walk(t, id)
    expect(seen).toEqual(expect.arrayContaining(['holding', 'exiting', 'closed']))
    expect((await t.store.get(id))?.status).toBe('closed')
  })
})

describe('redaction', () => {
  it('keeps secrets out of saved state and logs', async () => {
    const SECRET = 'eyJ-live-token-zzzzzzzzzzzz'
    const store = new MemoryLiveRunStore()
    const logs: string[] = []
    let clock = at(10, 0)
    const broker = new FakeBroker(() => clock)
    broker.placeOrder = async () => { throw makeError('auth', `DH-901 token ${SECRET} expired`, { endpoint: 'POST /orders', code: 'DH-901' }) }
    const redact = (s: string) => s.split(SECRET).join('***')
    const orders = new OrderManager({
      broker, config: { env: 'live', dryRun: false }, store: new MemoryOrderStore(),
      resolve: async () => ({ securityId: 3787, tick: 0.05 }), lastPrice: async () => 500,
      now: () => clock, env: {}, exists: () => false, log: m => logs.push(m), redact,
    })
    const service = new LiveRunService({
      store, config: { env: 'live', dryRun: false }, redact,
      deps: { orders, lastPrice: async () => 500, tick: async () => 0.05, now: () => clock, log: m => logs.push(m) },
      schedule: () => undefined,
    })
    const r = await service.start({ spec: immediate(), confirm: REAL })
    clock += 1
    const saved = await store.get(r.kind === 'started' ? r.id : '')
    expect(saved?.status).toBe('entry_rejected')
    expect(JSON.stringify(saved) + logs.join('\n')).not.toContain(SECRET)
  })
})

describe('needs_attention blocks new runs until acknowledged', () => {
  const api = (t: ReturnType<typeof harness>) => {
    const app = createApp({ config: { env: 'live', dryRun: false }, apiToken: 'tok', market: null, runs: null, store: new MemoryRunStore(), live: t.service })
    return (path: string, body?: unknown) => app.request(path, {
      method: 'POST', headers: { 'x-api-token': 'tok' }, body: body === undefined ? undefined : JSON.stringify(body),
    })
  }
  /** A run that ends needs_attention: the kill switch turns on while holding. */
  const stuck = async (t: ReturnType<typeof harness>) => {
    const id = await t.start()
    await t.drive(at(10, 0, 10))
    t.h.vars.NCT_KILL = '1'
    await t.drive()
    delete t.h.vars.NCT_KILL
    expect((await t.state(id)).status).toBe('needs_attention')
    return id
  }

  it('POST /live-runs returns 409 naming the run that needs attention; nothing is sent', async () => {
    const t = harness()
    const id = await stuck(t)
    const calls = t.broker.calls.length
    const res = await api(t)('/live-runs', { spec: immediate(), confirm: REAL })
    expect(res.status).toBe(409)
    const body = (await res.json()) as { error: string; id: string; message: string }
    expect(body).toMatchObject({ error: 'live_run_needs_attention', id })
    expect(body.message).toContain(id)
    expect(body.message).toMatch(/needs attention.*Close the position manually in the Dhan app.*\/ack/)
    expect(t.broker.calls).toHaveLength(calls)
  })

  it('POST /live-runs/:id/ack clears it, records the acknowledgement, and allows a new run', async () => {
    const t = harness()
    const id = await stuck(t)
    t.h.clock = at(10, 30)
    const res = await api(t)(`/live-runs/${id}/ack`, { note: 'closed it in the Dhan app' })
    expect(res.status).toBe(200)
    const run = (await res.json()) as LiveRun
    expect(run.status).toBe('acknowledged')
    expect(run.history.at(-1)).toEqual({ at: at(10, 30), event: expect.stringMatching(/^acknowledged: closed it in the Dhan app \(was needs_attention: .*Kill switch/) })
    expect((await t.store.get(id))?.status).toBe('acknowledged')
    expect((await api(t)('/live-runs', { spec: immediate(), confirm: REAL })).status).toBe(202)
  })

  it('ack is only valid for a run that needs attention', async () => {
    const t = harness()
    const call = api(t)
    expect((await call('/live-runs/lrnope0000000/ack')).status).toBe(404)
    // An active run cannot be acknowledged.
    const active = await t.start()
    await t.drive(at(10, 0, 10))
    const res = await call(`/live-runs/${active}/ack`)
    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({ error: 'not_needs_attention' })
    expect((await t.state(active)).status).toBe('holding')
    // Nor a finished one, nor one already acknowledged.
    t.h.price = tt => (tt >= at(10, 3) ? 530 : 500)
    await t.drive()
    expect((await t.state(active)).status).toBe('closed')
    expect((await call(`/live-runs/${active}/ack`)).status).toBe(409)
    expect((await t.state(active)).history.some(e => e.event.startsWith('acknowledged'))).toBe(false)
    const id = await stuck(t)
    expect((await call(`/live-runs/${id}/ack`)).status).toBe(200)
    expect((await call(`/live-runs/${id}/ack`)).status).toBe(409)
  })
})

/* ---------------- armed: conditional entry ---------------- */

const rule = (over: Record<string, unknown> = {}) => ({
  kind: 'rule' as const, symbol: 'WIPRO', timeframe: '5m' as const,
  left: { kind: 'indicator' as const, indicator: 'price' as const, params: {} },
  comparator: 'is_above' as const, right: { kind: 'value' as const, value: 100 }, ...over,
}) as StrategySpec['conditions'][number]
const conditional = (conditions = [rule()], over: Partial<StrategySpec> = {}): StrategySpec => ({
  ...defaultSpec('WIPRO', 500), entryMode: 'condition', conditions, join: 'AND', ...over,
})

describe('armed: enters only when the conditions match on completed bars', () => {
  it('no match, then a match, then the entry, then the exit; every check is recorded', async () => {
    const t = harness({ start: at(10, 2) })
    t.h.close = tt => (tt >= at(10, 15) ? 101 : 99) // the 10:15 bar (closes 10:20) is the first above 100
    const id = await t.start(conditional())
    expect((await t.state(id)).status).toBe('armed')
    await t.drive(at(10, 20, 1))
    let s = await t.state(id)
    expect(s.status).toBe('armed')
    expect(s.checks!.map(c => c.outcome)).toEqual(['no_match', 'no_match', 'no_match']) // 10:05, 10:10, 10:15 closes
    expect(t.broker.calls).toEqual([])

    await t.drive(at(10, 20, 30))
    s = await t.state(id)
    expect(s.status).toBe('holding')
    const buy = t.broker.sent('BUY')
    expect(buy).toHaveLength(1)
    expect(buy[0].at).toBe(at(10, 20, 2)) // 2 s after the bar closed
    const last = s.checks!.at(-1)!
    expect(last).toMatchObject({
      at: at(10, 20, 2), boundary: at(10, 20), barTime: at(10, 15), matched: true, outcome: 'match',
      conditions: [{ pass: true, left: { label: 'Price', value: 101 }, right: { value: 100 }, lagBars: 0 }],
    })
    expect(s.checks).toHaveLength(4)
    expect(s.history.filter(h => h.event.startsWith('check at')).length).toBe(4)
    expect(s.history.some(h => /MATCH: entering/.test(h.event))).toBe(true)

    t.h.price = tt => (tt >= at(10, 30) ? 521 : 505)
    await t.drive()
    expect(await t.state(id)).toMatchObject({ status: 'closed', exitReason: 'target' })
    // GET /live-runs/:id returns the checks.
    const app = createApp({ config: { env: 'live', dryRun: false }, apiToken: 'tok-0123456789abcdef', market: null, runs: null, store: new MemoryRunStore(), live: t.service })
    const body = await (await app.request(`/live-runs/${id}`, { headers: { 'x-api-token': 'tok-0123456789abcdef' } })).json() as LiveRun
    expect(body.checks).toHaveLength(4)
  })

  it('an event fires once, on the bar where it happens', async () => {
    // The cross happens on the 10:15 bar, outside the time window (from 10:30): it is not taken then,
    // and it does not fire again later although the price stays above.
    const t = harness({ start: at(10, 2) })
    t.h.close = tt => (tt >= at(10, 15) ? 101 : 99)
    const id = await t.start(conditional([rule({ comparator: 'crosses_above' })], { window: { start: '10:30', end: '14:00', days: [1, 2, 3, 4, 5] } }))
    await t.drive(at(11, 0))
    const s = await t.state(id)
    expect(s.status).toBe('armed')
    expect(s.checks!.map(c => c.outcome)).toEqual([
      'no_match', 'no_match', 'no_match', 'outside_window', ...Array(7).fill('no_match'),
    ])
    expect(t.broker.calls).toEqual([])
  })

  it('AND needs every condition; OR needs one', async () => {
    const yes = rule()
    const no = rule({ right: { kind: 'value', value: 500 } })
    const a = harness({ start: at(10, 2) })
    a.h.close = () => 101
    const andId = await a.start(conditional([yes, no], { join: 'AND' }))
    await a.drive(at(10, 30))
    expect((await a.state(andId)).checks!.every(c => !c.matched && c.conditions[0].pass && !c.conditions[1].pass)).toBe(true)
    expect(a.broker.calls).toEqual([])

    const o = harness({ start: at(10, 2) })
    o.h.close = () => 101
    const orId = await o.start(conditional([yes, no], { join: 'OR' }))
    await o.drive(at(10, 5, 10))
    expect((await o.state(orId)).status).toBe('holding')
    expect(o.broker.sent('BUY')).toHaveLength(1)
  })

  it('ignores a signal on a stale bar and stays armed; enters once fresh data matches', async () => {
    const t = harness({ start: at(10, 2) })
    t.h.close = tt => (tt <= at(9, 50) ? 101 : null) // data stopped after the 09:50 bar
    const id = await t.start(conditional())
    await t.drive(at(10, 5, 30))
    let s = await t.state(id)
    expect(s.status).toBe('armed')
    expect(s.checks!.at(-1)).toMatchObject({ matched: true, outcome: 'stale', barTime: at(9, 50), conditions: [{ lagBars: 2 }] })
    // It looked again while the bar was late, then evaluated once at the late limit.
    expect(s.checks!.at(-1)!.at).toBe(at(10, 5, 20))
    expect(t.broker.calls).toEqual([])

    t.h.close = () => 101 // data back
    await t.drive(at(10, 10, 10))
    s = await t.state(id)
    expect(s.status).toBe('holding')
  })

  it('ends as no_signal at the 15:00 IST cutoff, having checked every 5-minute close', async () => {
    const t = harness({ start: at(10, 2) })
    const id = await t.start(conditional())
    await t.drive()
    const s = await t.state(id)
    expect(s).toMatchObject({ status: 'no_signal', position: { qty: 0 } })
    expect(s.message).toMatch(/15:00 IST entry cutoff after 59 checks/)
    expect(s.checks).toHaveLength(59) // 10:05 ... 14:55
    expect(t.broker.calls).toEqual([])
    expect(s.updatedAt).toBe(at(15, 0))
    // Only the bars the checks need: one request per check, none in between.
    expect(t.h.barRequests).toBe(59)
  })

  it('Stop while armed ends the run with nothing sent', async () => {
    const t = harness({ start: at(10, 2) })
    const id = await t.start(conditional())
    await t.drive(at(10, 12))
    const s = await t.service.stop(id)
    expect(s).toMatchObject({ status: 'stopped', stopRequested: true })
    expect(s!.message).toMatch(/Stopped while armed after 2 checks: no order was placed/)
    await t.drive()
    expect(t.broker.calls).toEqual([])
    expect((await t.state(id)).status).toBe('stopped')
  })

  it('a restart while armed marks the run needs_attention and sends nothing', async () => {
    const store = new MemoryLiveRunStore()
    const t = harness({ start: at(10, 2), store })
    const id = await t.start(conditional())
    await t.drive(at(10, 12))
    const after = harness({ start: at(10, 13), store })
    const recovered = await after.service.recover()
    expect(recovered.map(r => [r.id, r.status])).toEqual([[id, 'needs_attention']])
    expect(recovered[0].message).toMatch(/restarted while this run was armed/)
    await after.drive()
    expect(after.broker.calls).toEqual([])
    expect(t.broker.calls).toEqual([])
  })

  it('immediate entry is still available as an explicit choice', async () => {
    const t = harness()
    const id = await t.start(immediate())
    expect((await t.state(id)).entryMode).toBe('immediate')
    expect(t.broker.sent('BUY')).toHaveLength(1)
  })
})
