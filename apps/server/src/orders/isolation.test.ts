/**
 * End to end through the real wiring (loadConfig -> dhanServices ->
 * createOrderManager -> DhanBroker -> DhanClient) with only `fetch` faked:
 * the sandbox path uses only the sandbox URL and DHAN_SANDBOX_* credentials,
 * the live path only api.dhan.co and DHAN_CLIENT_ID / DHAN_ACCESS_TOKEN, and
 * neither path even reads the other's variables.
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MINUTE_MS, istTime } from '@nct/core'
import { loadConfig } from '../config'
import type { FetchLike } from '../dhan/client'
import { symbolFilePath } from '../dhan/instruments'
import { dhanServices } from '../dhan/setup'
import type { Market } from '../market'
import { createOrderManager } from './wiring'

const LIVE = { id: '1100000001', token: 'LIVE-token-aaaaaaaaaaaaaaaa' }
const SANDBOX = { id: '2200000002', token: 'SANDBOX-token-bbbbbbbbbbbbbb' }
/** Mon 14 Sep 2026, 11:00 IST. */
const OPEN = istTime(Date.UTC(2026, 8, 14) - 330 * MINUTE_MS, 11 * 60)

let cacheDir = ''
beforeEach(async () => {
  cacheDir = await mkdtemp(path.join(tmpdir(), 'nct-iso-'))
  // The small symbol file, so nothing downloads the instrument master.
  await mkdir(path.dirname(symbolFilePath(cacheDir)), { recursive: true })
  await writeFile(symbolFilePath(cacheDir), JSON.stringify({
    savedAt: Date.now(),
    symbols: { WIPRO: { symbol: 'WIPRO', securityId: 3787, tradingSymbol: 'WIPRO', tick: 0.01 } },
  }))
})
afterEach(async () => {
  await rm(cacheDir, { recursive: true, force: true })
})

/** process.env stand-in holding BOTH credential sets, recording every variable read. */
function trackedEnv(vars: Record<string, string>) {
  const reads = new Set<string>()
  const env = new Proxy({ ...vars }, {
    get(t, k) {
      if (typeof k === 'string') reads.add(k)
      return t[k as string]
    },
  })
  return { env, reads }
}

function run(envVars: Record<string, string>) {
  const { env, reads } = trackedEnv({
    DHAN_CLIENT_ID: LIVE.id, DHAN_ACCESS_TOKEN: LIVE.token,
    DHAN_SANDBOX_CLIENT_ID: SANDBOX.id, DHAN_SANDBOX_ACCESS_TOKEN: SANDBOX.token,
    DHAN_CACHE_DIR: cacheDir, ...envVars,
  })
  const config = loadConfig(env)
  const calls: { url: string; method: string; headers: Record<string, string>; body: unknown }[] = []
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, method: String(init.method), headers: init.headers as Record<string, string>, body: init.body ? JSON.parse(String(init.body)) : undefined })
    if (!/\/orders(\/|$)/.test(url)) throw new Error(`unexpected request to ${url}`)
    const status = init.method === 'DELETE' ? 'CANCELLED' : 'PENDING'
    return new Response(JSON.stringify({ orderId: '777', orderStatus: status }), { status: 200 })
  }
  const logs: string[] = []
  const dhan = dhanServices(config, m => logs.push(m), { fetch })!
  const market: Market = { quote: async () => 500, bars: async () => [] }
  const orders = createOrderManager({
    config, dhan, market, log: m => logs.push(m), redact: s => s,
    now: () => OPEN, env: {}, exists: () => false,
  })
  return { config, orders, calls, logs, reads }
}

const order = (id: string, confirm?: string) => ({
  side: 'BUY', symbol: 'WIPRO', quantity: 1, orderType: 'LIMIT', price: 480, correlationId: id, confirm,
})

describe.each([
  ['sandbox', SANDBOX, LIVE, 'https://sandbox.dhan.co/v2', ['DHAN_CLIENT_ID', 'DHAN_ACCESS_TOKEN']],
  ['live', LIVE, SANDBOX, 'https://api.dhan.co/v2', ['DHAN_SANDBOX_CLIENT_ID', 'DHAN_SANDBOX_ACCESS_TOKEN']],
] as const)('%s path', (target, mine, other, base, otherVars) => {
  it(`places and cancels at ${base} with only its own credentials`, async () => {
    const r = run({ DHAN_ENV: target, DRY_RUN: 'false' })
    expect(r.config).toMatchObject({ env: target, dryRun: false, baseUrl: base })

    const placed = await r.orders.place(order('iso-1', 'PLACE_REAL_ORDER'))
    expect(placed.kind === 'done' && placed.order).toMatchObject({ outcome: 'sent', target, brokerOrderId: '777' })
    const cancelled = await r.orders.cancel('iso-1', 'PLACE_REAL_ORDER')
    expect(cancelled).toMatchObject({ kind: 'cancelled', order: { status: 'CANCELLED' } })

    expect(r.calls.map(c => `${c.method} ${c.url}`)).toEqual([`POST ${base}/orders`, `DELETE ${base}/orders/777`])
    for (const c of r.calls) {
      expect(c.headers['access-token']).toBe(mine.token)
      expect(c.headers['client-id']).toBe(mine.id)
    }
    expect((r.calls[0].body as { dhanClientId: string }).dhanClientId).toBe(mine.id)

    const everything = JSON.stringify({ calls: r.calls, logs: r.logs, config: r.config })
    expect(everything).not.toContain(other.token)
    expect(everything).not.toContain(other.id)
    for (const v of otherVars) expect(r.reads.has(v), `read ${v}`).toBe(false)
  })

  it('sends nothing with DRY_RUN=true or without the confirm phrase, and says where it would go', async () => {
    for (const [vars, confirm] of [
      [{ DHAN_ENV: target, DRY_RUN: 'true' }, 'PLACE_REAL_ORDER'],
      [{ DHAN_ENV: target, DRY_RUN: 'false' }, undefined],
      [{ DHAN_ENV: target, DRY_RUN: 'false' }, 'place_real_order'],
    ] as const) {
      const r = run(vars)
      const res = await r.orders.place(order(`dry-${Math.random().toString(36).slice(2, 8)}`, confirm))
      expect(res.kind === 'done' && res.order).toMatchObject({ outcome: 'dry_run', target })
      expect(r.calls).toEqual([])
      const line = r.logs.find(l => l.startsWith('[orders] DRY RUN'))!
      expect(line).toContain(`target ${target.toUpperCase()} (${base}/orders)`)
      expect(line).not.toContain(mine.token)
      expect(line).not.toContain(mine.id)
      expect(line).not.toContain(other.token)
    }
  })
})

it('a missing or odd DHAN_ENV / DRY_RUN falls back to sandbox + dry run: nothing is sent, live credentials unread', async () => {
  const cases: Record<string, string>[] = [{}, { DHAN_ENV: 'live' }, { DHAN_ENV: 'prod', DRY_RUN: 'false' }, { DHAN_ENV: 'sandbox', DRY_RUN: 'no' }]
  for (const vars of cases) {
    const r = run(vars)
    expect(r.config).toMatchObject({ env: 'sandbox', dryRun: true })
    const res = await r.orders.place(order(`fs-${Math.random().toString(36).slice(2, 8)}`, 'PLACE_REAL_ORDER'))
    expect(res.kind === 'done' && res.order.outcome).toBe('dry_run')
    expect(r.calls).toEqual([])
    expect(r.reads.has('DHAN_ACCESS_TOKEN')).toBe(false)
  }
})
