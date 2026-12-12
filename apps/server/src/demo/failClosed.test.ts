/**
 * DEMO_MODE fails closed: whatever else the environment says, a demo server
 * is SIMULATED, reads no DHAN_* variable, builds no Dhan client, and its
 * order path can only reach the simulated broker.
 */
import { describe, expect, it, afterEach } from 'vitest'
import { demoModeOn, describeConfig, loadConfig, modeLabel, orderTarget } from '../config'
import { DhanClient } from '../dhan/client'
import { dhanServices } from '../dhan/setup'
import { realSendAllowed } from '../orders/guards'
import { OrderManager } from '../orders/manager'
import { MemoryOrderStore } from '../orders/store'
import { MockBroker } from '../orders/brokers'
import type { Broker } from '../orders/types'
import { runLabel } from '../live/types'

const LIVE_ENV = {
  DHAN_ENV: 'live', DRY_RUN: 'false',
  DHAN_CLIENT_ID: '1100000001', DHAN_ACCESS_TOKEN: 'live-token-abcdefgh',
  DHAN_SANDBOX_CLIENT_ID: 'sb-1', DHAN_SANDBOX_ACCESS_TOKEN: 'sandbox-token-xyz',
}

describe('DEMO_MODE fail-closed', () => {
  afterEach(() => {
    delete process.env.DEMO_MODE
  })

  it('treats every value but unset, empty or "false" as on', () => {
    for (const v of ['true', 'TRUE', '1', 'yes', 'ture', ' true ']) expect(demoModeOn({ DEMO_MODE: v })).toBe(true)
    for (const v of [undefined, '', 'false', 'FALSE', ' false ']) expect(demoModeOn({ DEMO_MODE: v })).toBe(false)
  })

  it('can never reach LIVE or LIVE DATA, even with live credentials and DHAN_ENV=live', () => {
    for (const dry of ['true', 'false', undefined]) {
      // DEMO_CLEAN_UI is UI-only: on or off, the server fails closed the same way.
      for (const clean of ['true', 'false', undefined]) {
      const c = loadConfig({ ...LIVE_ENV, DRY_RUN: dry, DEMO_MODE: 'true', DEMO_CLEAN_UI: clean })
      expect(c.demo).toBe(true)
      expect(modeLabel(c)).toBe('SIMULATED')
      expect(c.credentials).toBeNull()
      expect(c.baseUrl).not.toMatch(/dhan/)
      expect(orderTarget(c).target).toBe('demo')
      expect(realSendAllowed(c, 'PLACE_REAL_ORDER').target).toBe('demo')
      expect(runLabel(realSendAllowed(c, 'PLACE_REAL_ORDER').target, 'REAL')).toBe('SIMULATED')
      expect(runLabel(realSendAllowed(c, null).target, 'DRY')).toBe('SIMULATED')
      expect(c.warnings.join(' ')).toMatch(/DHAN_ENV=live was ignored/)
      }
    }
  })

  it('DEMO_CLEAN_UI never turns DEMO_MODE on or off: without DEMO_MODE the server is the normal one', () => {
    expect(loadConfig({ DEMO_CLEAN_UI: 'true' }).demo).toBe(false)
    expect(loadConfig({ DEMO_MODE: 'true', DEMO_CLEAN_UI: 'false' }).demo).toBe(true)
  })

  it('does not read any DHAN_* variable', () => {
    const read: string[] = []
    const env = new Proxy({ ...LIVE_ENV, DEMO_MODE: 'true' } as Record<string, string | undefined>, {
      get(t, k: string) {
        read.push(k)
        return t[k]
      },
    })
    loadConfig(env)
    // DHAN_ENV is looked at only to warn that it was ignored; no credential variable is touched.
    expect(read.filter(k => k.startsWith('DHAN_') && k !== 'DHAN_ENV')).toEqual([])
  })

  it('prints the demo mode and never a credential', () => {
    const text = describeConfig(loadConfig({ ...LIVE_ENV, DEMO_MODE: 'true' }))
    expect(text).toMatch(/DEMO \/ SIMULATED/)
    expect(text).toMatch(/Fail-closed/)
    expect(text).not.toMatch(/live-token|1100000001|api\.dhan\.co/)
  })

  it('builds no Dhan services, and DhanClient refuses to construct', () => {
    process.env.DEMO_MODE = 'true'
    const c = loadConfig({ ...LIVE_ENV, DEMO_MODE: 'true' })
    expect(dhanServices({ ...c, credentials: { clientId: 'x', accessToken: 'y' } }, () => undefined)).toBeNull()
    expect(() => new DhanClient({ env: 'live', baseUrl: 'https://api.dhan.co/v2', credentials: { clientId: 'x', accessToken: 'y' } })).toThrow(/DEMO_MODE/)
  })

  it('OrderManager in DEMO_MODE refuses a non-simulated broker, and the simulated broker outside it', async () => {
    const fakeLive = Object.assign(new MockBroker(), { target: 'live' as const }) as unknown as Broker
    const fakeDemo = Object.assign(new MockBroker(), { target: 'demo' as const }) as unknown as Broker
    const base = {
      store: new MemoryOrderStore(),
      resolve: async () => ({ securityId: 3787, tick: 0.05 }),
      lastPrice: async () => 200,
      // Tuesday 1 Dec 2026, 10:00 IST
      now: () => Date.parse('2026-12-01T10:00:00+05:30'),
      env: {},
      exists: () => false,
    }
    const order = (id: string) => ({ side: 'BUY', symbol: 'WIPRO', quantity: 1, orderType: 'LIMIT', price: 200, correlationId: id, confirm: 'PLACE_REAL_ORDER' })

    const demoWithLive = new OrderManager({ ...base, broker: fakeLive, config: { env: 'sandbox', dryRun: false, demo: true } })
    const r1 = await demoWithLive.place(order('a1'))
    expect(r1.kind === 'done' && r1.order.outcome).toBe('rejected')
    expect(r1.kind === 'done' && r1.order.reasons[0].message).toMatch(/DEMO_MODE is on/)
    expect((fakeLive as unknown as MockBroker).calls).toEqual([])

    const realWithDemo = new OrderManager({ ...base, store: new MemoryOrderStore(), broker: fakeDemo, config: { env: 'live', dryRun: false } })
    const r2 = await realWithDemo.place(order('a2'))
    expect(r2.kind === 'done' && r2.order.outcome).toBe('rejected')
    expect((fakeDemo as unknown as MockBroker).calls).toEqual([])
  })
})
