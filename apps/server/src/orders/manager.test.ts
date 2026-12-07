import { describe, expect, it } from 'vitest'
import { MINUTE_MS, istTime } from '@nct/core'
import type { DhanEnv } from '../config'
import { makeError } from '../dhan/errors'
import { MockBroker } from './brokers'
import { floorToTick, onTick } from '@nct/core'
import { LIMITS, checkGuards, killSwitch, parseIntent, realSendAllowed } from './guards'
import { OrderManager } from './manager'
import { MemoryOrderStore } from './store'
import type { OrderIntent } from './types'

/** Mon 14 Sep 2026 IST (a trading day). 2 Oct 2026 is an NSE holiday in core's list. */
const DAY = Date.UTC(2026, 8, 14) - 330 * MINUTE_MS
const at = (h: number, m: number, day = DAY) => istTime(day, h * 60 + m)
const OPEN = at(11, 0)
const LAST = 500
const CLIENT_ID = '1100099999'
const TOKEN = 'eyJ-secret-access-token-for-tests'

const intent = (over: Partial<OrderIntent> = {}): OrderIntent & { confirm?: string } => ({
  side: 'BUY', symbol: 'WIPRO', quantity: 1, orderType: 'LIMIT', price: 480, product: 'INTRADAY', validity: 'DAY',
  correlationId: `t-${Math.random().toString(36).slice(2, 10)}`, ...over,
})
const REAL = { confirm: 'PLACE_REAL_ORDER' }

function harness(o: { env?: DhanEnv; dryRun?: boolean; now?: number; last?: number | null; vars?: Record<string, string>; killFile?: boolean } = {}) {
  const broker = new MockBroker()
  const store = new MemoryOrderStore()
  const logs: string[] = []
  const vars: Record<string, string | undefined> = { ...o.vars }
  let killFile = o.killFile ?? false
  let now = o.now ?? OPEN
  const mgr = new OrderManager({
    broker, store,
    config: { env: o.env ?? 'live', dryRun: o.dryRun ?? false },
    resolve: async () => ({ securityId: 3787, tick: 0.01 }),
    lastPrice: async () => (o.last === undefined ? LAST : o.last),
    now: () => now,
    env: vars,
    killFile: '/etc/nct/KILL',
    exists: p => p === '/etc/nct/KILL' && killFile,
    log: m => logs.push(m),
    redact: s => s.split(TOKEN).join('***').split(CLIENT_ID).join('***'),
  })
  return {
    mgr, broker, store, logs, vars,
    setKillFile: (v: boolean) => { killFile = v },
    setNow: (t: number) => { now = t },
  }
}

describe('guards', () => {
  const ok: { now: number; lastPrice: number | null; tick: number | null } = { now: OPEN, lastPrice: LAST, tick: 0.01 }
  const guardsOf = (i: OrderIntent, ctx = ok) => checkGuards(i, ctx).map(f => f.guard)

  it('passes a small LIMIT order inside the window and the band', () => {
    expect(checkGuards(intent(), ok)).toEqual([])
  })

  it('LIMIT only', () => {
    expect(guardsOf(intent({ orderType: 'MARKET' as 'LIMIT' }))).toEqual(['order_type'])
  })

  it('quantity at most 1', () => {
    expect(guardsOf(intent({ quantity: 2, price: 480 }))).toEqual(['max_quantity'])
  })

  it('order value at most ₹2,000', () => {
    expect(guardsOf(intent({ price: 2000 }), { ...ok, lastPrice: 2000 })).toEqual([])
    expect(guardsOf(intent({ price: 2000.05 }), { ...ok, lastPrice: 2000 })).toEqual(['max_order_value'])
  })

  it('only 09:15 to 15:15 IST on trading days', () => {
    expect(guardsOf(intent(), { ...ok, now: at(9, 14) })).toEqual(['market_hours'])
    expect(guardsOf(intent(), { ...ok, now: at(9, 15) })).toEqual([])
    expect(guardsOf(intent(), { ...ok, now: at(15, 14) + 59_000 })).toEqual([])
    expect(guardsOf(intent(), { ...ok, now: at(15, 15) })).toEqual(['market_hours'])
    expect(guardsOf(intent(), { ...ok, now: at(11, 0, DAY - DAY_MS_X(1)) })).toEqual(['market_hours']) // Sunday
    expect(checkGuards(intent(), { ...ok, now: at(11, 0, Date.UTC(2026, 9, 2) - 330 * MINUTE_MS) })[0].message).toMatch(/holiday/) // Gandhi Jayanti
  })

  it('limit within 10% of the last price, and a last price is required', () => {
    expect(guardsOf(intent({ price: 450 }))).toEqual([])
    expect(guardsOf(intent({ price: 449.99 }))).toEqual(['price_band'])
    expect(guardsOf(intent({ price: 550 }))).toEqual([])
    expect(guardsOf(intent({ price: 550.01 }))).toEqual(['price_band'])
    expect(guardsOf(intent(), { ...ok, lastPrice: null })).toEqual(['last_price'])
  })

  it('price on the tick grid', () => {
    expect(guardsOf(intent({ price: 480.05 }), { ...ok, tick: 0.05 })).toEqual([])
    expect(guardsOf(intent({ price: 480.03 }), { ...ok, tick: 0.05 })).toEqual(['tick_size'])
    expect(onTick(0.3, 0.1)).toBe(true)
    expect(floorToTick(500 * 0.96, 0.1)).toBe(480)
    expect(floorToTick(1234.567, 0.05)).toBe(1234.55)
    expect(floorToTick(4117.2 * 0.96, 0.1)).toBe(3952.5)
  })

  it('reports every failure at once', () => {
    expect(guardsOf(intent({ quantity: 3, price: 900, orderType: 'SL' as 'LIMIT' }), { now: at(20, 0), lastPrice: LAST, tick: 0.01 }))
      .toEqual(['order_type', 'max_quantity', 'max_order_value', 'market_hours', 'price_band'])
  })

  it('kill switch: file or NCT_KILL=1', () => {
    expect(killSwitch({ env: {}, exists: () => false })).toBeNull()
    expect(killSwitch({ env: { NCT_KILL: '1' }, exists: () => false })).toMatch(/NCT_KILL=1/)
    expect(killSwitch({ env: { NCT_KILL: '0' }, exists: () => false })).toBeNull()
    expect(killSwitch({ env: {}, exists: p => p === '/etc/nct/KILL' })).toMatch(/\/etc\/nct\/KILL exists/)
  })

  it('a send needs DRY_RUN=false and the confirm phrase, and goes to DHAN_ENV', () => {
    expect(realSendAllowed({ env: 'live', dryRun: false }, 'PLACE_REAL_ORDER')).toEqual({ allowed: true, target: 'live', reasons: [] })
    expect(realSendAllowed({ env: 'sandbox', dryRun: false }, 'PLACE_REAL_ORDER')).toEqual({ allowed: true, target: 'sandbox', reasons: [] })
    expect(realSendAllowed({ env: 'sandbox', dryRun: true }, 'PLACE_REAL_ORDER')).toMatchObject({ allowed: false, target: 'sandbox' })
    expect(realSendAllowed({ env: 'sandbox', dryRun: false }, null).allowed).toBe(false)
    expect(realSendAllowed({ env: 'live', dryRun: true }, 'PLACE_REAL_ORDER').allowed).toBe(false)
    expect(realSendAllowed({ env: 'live', dryRun: false }, 'place_real_order').allowed).toBe(false)
    expect(realSendAllowed({ env: 'live', dryRun: false }, null).allowed).toBe(false)
    expect(realSendAllowed({ env: 'sandbox', dryRun: true }, null).reasons).toHaveLength(2)
  })

  it('validates the request shape', () => {
    expect('errors' in parseIntent(null)).toBe(true)
    const bad = parseIntent({ side: 'HOLD', symbol: 'ACME', quantity: 1.5, price: -1, product: 'CNC', validity: 'IOC', correlationId: 'has space' })
    expect('errors' in bad && bad.errors).toHaveLength(8) // orderType is missing too
    expect('errors' in parseIntent(intent({ correlationId: 'x'.repeat(31) }))).toBe(true)
    const good = parseIntent({ ...intent(), symbol: 'hdfc bank', product: undefined, validity: undefined })
    expect('intent' in good && good.intent).toMatchObject({ symbol: 'HDFC BANK', product: 'INTRADAY', validity: 'DAY' })
  })
})

function DAY_MS_X(n: number) {
  return n * 86_400_000
}

describe('OrderManager', () => {
  it('sends a real order only when every condition holds', async () => {
    const h = harness()
    const r = await h.mgr.place({ ...intent(), ...REAL })
    expect(r.kind === 'done' && r.order).toMatchObject({ outcome: 'sent', status: 'PENDING', brokerOrderId: 'M1', securityId: 3787 })
    expect(h.broker.calls.map(c => c.op)).toEqual(['place'])
    expect(h.broker.calls[0].arg).toMatchObject({ side: 'BUY', securityId: 3787, quantity: 1, price: 480, orderType: 'LIMIT', product: 'INTRADAY', validity: 'DAY' })
  })

  it('sends to the sandbox only with DHAN_ENV=sandbox, DRY_RUN=false and the confirm phrase', async () => {
    const h = harness({ env: 'sandbox' })
    const r = await h.mgr.place({ ...intent(), ...REAL })
    expect(r.kind === 'done' && r.order).toMatchObject({ outcome: 'sent', target: 'sandbox' })
    expect(h.broker.calls.map(c => c.op)).toEqual(['place'])
    expect(h.logs.some(l => l.startsWith('[orders] SENDING') && l.includes('SANDBOX'))).toBe(true)
  })

  it.each([
    ['sandbox, DRY_RUN=true', { env: 'sandbox' as const, dryRun: true }, REAL],
    ['sandbox, no confirm', { env: 'sandbox' as const }, {}],
    ['live, DRY_RUN=true', { dryRun: true }, REAL],
    ['live, no confirm', {}, {}],
    ['live, wrong confirm', {}, { confirm: 'yes' }],
  ])('dry run (%s): logs the request it would send, sends nothing', async (_n, opts, extra) => {
    const h = harness(opts)
    const r = await h.mgr.place({ ...intent(), ...extra })
    expect(r.kind === 'done' && r.order.outcome).toBe('dry_run')
    expect(r.kind === 'done' && r.order.wouldSend?.body).toMatchObject({ securityId: 3787, price: 480 })
    expect(h.broker.calls).toEqual([])
    expect(h.logs.some(l => l.startsWith('[orders] DRY RUN') && l.includes('Would send'))).toBe(true)
  })

  it.each([
    ['market closed', { now: at(16, 0) }, intent()],
    ['quantity', {}, intent({ quantity: 2, price: 450 })],
    ['value', { last: 2100 }, intent({ price: 2100 })],
    ['band', {}, intent({ price: 440 })],
    ['order type', {}, intent({ orderType: 'MARKET' as 'LIMIT' })],
    ['no last price', { last: null }, intent()],
  ])('rejects (%s) even with every real-send condition met, and sends nothing', async (_n, opts, i) => {
    const h = harness(opts)
    const r = await h.mgr.place({ ...i, ...REAL })
    expect(r.kind === 'done' && r.order).toMatchObject({ outcome: 'rejected', status: 'REJECTED_BY_GUARD' })
    expect(h.broker.calls).toEqual([])
  })

  it('kill switch (NCT_KILL=1 or the file) rejects new orders, and nothing is sent', async () => {
    const h = harness()
    h.vars.NCT_KILL = '1'
    const r = await h.mgr.place({ ...intent(), ...REAL })
    expect(r.kind === 'done' && r.order).toMatchObject({ outcome: 'rejected', reasons: [{ guard: 'kill_switch' }] })

    delete h.vars.NCT_KILL
    h.setKillFile(true)
    const r2 = await h.mgr.place({ ...intent(), ...REAL })
    expect(r2.kind === 'done' && r2.order.reasons[0].message).toMatch(/KILL exists/)
    expect(h.broker.calls).toEqual([])
  })

  it('a cancel succeeds while the kill switch is on, outside the order window too', async () => {
    const h = harness()
    await h.mgr.place({ ...intent({ correlationId: 'k1' }), ...REAL })
    await h.mgr.place({ ...intent({ correlationId: 'k2' }) }) // dry run
    h.vars.NCT_KILL = '1'
    h.setKillFile(true)
    h.setNow(at(15, 25)) // after 15:15
    expect(await h.mgr.cancel('k1', 'PLACE_REAL_ORDER')).toMatchObject({ kind: 'cancelled', order: { status: 'CANCELLED' } })
    expect(await h.mgr.cancel('k2', null)).toMatchObject({ kind: 'cancelled', order: { status: 'DRY_RUN_CANCELLED' } })
    expect((await h.mgr.get('k1'))?.status).toBe('CANCELLED')
    expect(h.broker.calls.map(c => c.op)).toEqual(['place', 'cancel', 'get']) // reading status is allowed too
  })

  it('checks the kill switch again right before a real send', async () => {
    const h = harness()
    let reads = 0
    // The switch flips on between the first check and the send.
    Object.defineProperty(h.vars, 'NCT_KILL', { get: () => (++reads > 1 ? '1' : undefined), enumerable: true, configurable: true })
    const r = await h.mgr.place({ ...intent(), ...REAL })
    expect(r.kind === 'done' && r.order).toMatchObject({ outcome: 'rejected', reasons: [{ guard: 'kill_switch' }] })
    expect(h.broker.calls).toEqual([])
  })

  it('never sends the same correlationId twice (sequential, concurrent, any case)', async () => {
    const h = harness()
    const i = { ...intent({ correlationId: 'same-id' }), ...REAL }
    const first = await h.mgr.place(i)
    const again = await h.mgr.place(i)
    expect(again).toMatchObject({ kind: 'duplicate', order: { id: 'same-id', brokerOrderId: (first as { order: { brokerOrderId: string } }).order.brokerOrderId } })
    expect((await h.mgr.place({ ...i, correlationId: 'SAME-ID', price: 481 })).kind).toBe('duplicate')

    const c = { ...intent({ correlationId: 'race' }), ...REAL }
    const results = await Promise.all([h.mgr.place(c), h.mgr.place(c), h.mgr.place(c)])
    expect(results.map(r => r.kind).sort()).toEqual(['done', 'duplicate', 'duplicate'])
    expect(h.broker.calls.filter(x => x.op === 'place')).toHaveLength(2)
  })

  it('a rejected or dry-run id is also never reused', async () => {
    const h = harness({ now: at(20, 0) })
    await h.mgr.place({ ...intent({ correlationId: 'r1' }), ...REAL })
    h.setNow(OPEN)
    expect((await h.mgr.place({ ...intent({ correlationId: 'r1' }), ...REAL })).kind).toBe('duplicate')
    expect(h.broker.calls).toEqual([])
  })

  it('records an unclear send as send_unknown (may be placed) and a refusal as send_failed', async () => {
    const h = harness()
    h.broker.failNext = makeError('timeout', 'no response within 10000 ms', { endpoint: 'POST /orders' })
    const u = await h.mgr.place({ ...intent(), ...REAL })
    expect(u.kind === 'done' && u.order).toMatchObject({ outcome: 'send_unknown', status: 'UNKNOWN' })
    expect(u.kind === 'done' && u.order.error).toMatch(/check the Dhan order book/)

    h.broker.failNext = makeError('auth', `DH-901 token ${TOKEN} invalid`, { endpoint: 'POST /orders', code: 'DH-901' })
    const f = await h.mgr.place({ ...intent(), ...REAL })
    expect(f.kind === 'done' && f.order).toMatchObject({ outcome: 'send_failed' })
    expect(JSON.stringify(f)).not.toContain(TOKEN)
  })

  it('cancels: dry-run orders locally, real ones only under the real-send conditions', async () => {
    const h = harness()
    await h.mgr.place({ ...intent({ correlationId: 'dry' }) })
    expect(await h.mgr.cancel('dry', null)).toMatchObject({ kind: 'cancelled', order: { status: 'DRY_RUN_CANCELLED' } })

    await h.mgr.place({ ...intent({ correlationId: 'real' }), ...REAL })
    const d = await h.mgr.cancel('real', null)
    expect(d.kind).toBe('dry_run')
    expect(h.broker.calls.map(c => c.op)).toEqual(['place'])
    expect(await h.mgr.cancel('real', 'PLACE_REAL_ORDER')).toMatchObject({ kind: 'cancelled', order: { status: 'CANCELLED' } })
    expect((await h.mgr.cancel('real', 'PLACE_REAL_ORDER')).kind).toBe('not_cancellable')
    expect((await h.mgr.cancel('nope', null)).kind).toBe('not_found')
  })

  it('refreshes a sent order from the broker', async () => {
    const h = harness()
    const r = await h.mgr.place({ ...intent({ correlationId: 'fill' }), ...REAL })
    h.broker.fill((r as { order: { brokerOrderId: string } }).order.brokerOrderId, 479.5)
    const got = await h.mgr.get('fill')
    expect(got).toMatchObject({ status: 'TRADED', fill: { qty: 1, price: 479.5 } })
    expect(got?.history.map(e => e.event)).toEqual(['sending to live', 'placed: PENDING', 'status: TRADED'])
  })
})

describe('dry-run output', () => {
  it('contains the full payload but no token or client ID', async () => {
    const { DhanBroker } = await import('./brokers')
    const broker = new DhanBroker({ env: 'live', orderRequest: async () => { throw new Error('must not be called') }, urlFor: p => `https://api.dhan.co/v2${p}` }, CLIENT_ID)
    const logs: string[] = []
    const mgr = new OrderManager({
      broker, store: new MemoryOrderStore(), config: { env: 'live', dryRun: true },
      resolve: async () => ({ securityId: 3787, tick: 0.01 }), lastPrice: async () => LAST,
      now: () => OPEN, env: {}, exists: () => false, log: m => logs.push(m),
    })
    const r = await mgr.place({ ...intent({ correlationId: 'dry-out' }), confirm: 'PLACE_REAL_ORDER' })
    const text = logs.join('\n') + JSON.stringify(r)
    expect(text).not.toContain(CLIENT_ID)
    expect(text).not.toContain(TOKEN)
    const line = logs.find(l => l.includes('Would send'))!
    expect(line).toMatch(/^\[orders\] DRY RUN dry-out: target LIVE \(https:\/\/api\.dhan\.co\/v2\/orders\); not sent because DRY_RUN is not false\./)
    const payload = JSON.parse(line.slice(line.indexOf('Would send ') + 'Would send '.length))
    expect(payload).toEqual({
      method: 'POST', url: 'https://api.dhan.co/v2/orders',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'access-token': '***', 'client-id': '***' },
      body: {
        dhanClientId: '***', correlationId: 'dry-out', transactionType: 'BUY', exchangeSegment: 'NSE_EQ', productType: 'INTRADAY',
        orderType: 'LIMIT', validity: 'DAY', securityId: '3787', quantity: 1, disclosedQuantity: 0, price: 480, triggerPrice: 0,
        afterMarketOrder: false,
      },
    })
  })
})

it('limits are the agreed ones', () => {
  expect(LIMITS).toMatchObject({ maxQuantity: 1, maxOrderValue: 2000, maxPriceDeviation: 0.1, windowStartMin: 555, windowEndMin: 915 })
})
