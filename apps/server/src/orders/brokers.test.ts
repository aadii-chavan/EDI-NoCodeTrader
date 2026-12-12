import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { DhanClient } from '../dhan/client'
import type { FetchLike } from '../dhan/client'
import { DhanBroker, MockBroker } from './brokers'
import type { BrokerIntent } from './types'

const TOKEN = 'eyJ-broker-test-token'
const CLIENT_ID = '1100088888'
const order: BrokerIntent = {
  side: 'BUY', symbol: 'WIPRO', securityId: 3787, quantity: 1, orderType: 'LIMIT', price: 480.5, product: 'INTRADAY', validity: 'DAY', correlationId: 'abc-1',
}

/** A DhanBroker over a real DhanClient whose fetch is a local fake: no network. */
function dhan(replies: { status: number; body: unknown }[], env: 'live' | 'sandbox' = 'live') {
  const calls: { url: string; init: RequestInit }[] = []
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, init })
    const r = replies.shift() ?? { status: 500, body: {} }
    return new Response(JSON.stringify(r.body), { status: r.status })
  }
  const client = new DhanClient({
    env, baseUrl: env === 'live' ? 'https://api.dhan.co/v2' : 'https://sandbox.dhan.co/v2',
    credentials: { clientId: CLIENT_ID, accessToken: TOKEN }, fetch, sleep: async () => undefined, retries: 3,
  })
  return { broker: new DhanBroker(client, CLIENT_ID), calls }
}

describe('DhanBroker (fake fetch, no network)', () => {
  it('places with the documented endpoint and body', async () => {
    const { broker, calls } = dhan([{ status: 200, body: { orderId: '112111182198', orderStatus: 'PENDING' } }])
    expect(await broker.placeOrder(order)).toEqual({ orderId: '112111182198', status: 'PENDING' })
    expect(calls[0].url).toBe('https://api.dhan.co/v2/orders')
    expect(calls[0].init.method).toBe('POST')
    expect(calls[0].init.headers).toMatchObject({ 'access-token': TOKEN, 'client-id': CLIENT_ID })
    expect(JSON.parse(String(calls[0].init.body))).toEqual({
      dhanClientId: CLIENT_ID, correlationId: 'abc-1', transactionType: 'BUY', exchangeSegment: 'NSE_EQ', productType: 'INTRADAY',
      orderType: 'LIMIT', validity: 'DAY', securityId: '3787', quantity: 1, disclosedQuantity: 0, price: 480.5, triggerPrice: 0,
      afterMarketOrder: false,
    })
  })

  it('refuses a client whose base URL is not its environment\'s', () => {
    const fake = (env: 'live' | 'sandbox', base: string) => ({ env, orderRequest: async () => ({}), urlFor: (p: string) => base + p })
    expect(() => new DhanBroker(fake('sandbox', 'https://api.dhan.co/v2'), 'x')).toThrow(/sandbox client must use https:\/\/sandbox.dhan.co\/v2/)
    expect(() => new DhanBroker(fake('live', 'https://sandbox.dhan.co/v2'), 'x')).toThrow(/live client/)
    expect(new DhanBroker(fake('sandbox', 'https://sandbox.dhan.co/v2'), 'x').target).toBe('sandbox')
  })

  it('uses the sandbox base URL with the same code', async () => {
    const { broker, calls } = dhan([{ status: 200, body: { orderId: '1', orderStatus: 'TRANSIT' } }], 'sandbox')
    await broker.placeOrder(order)
    expect(calls[0].url).toBe('https://sandbox.dhan.co/v2/orders')
    expect(broker.describePlace(order).url).toBe('https://sandbox.dhan.co/v2/orders')
  })

  it('never retries a placement, even on a 5xx or rate limit', async () => {
    for (const status of [500, 429]) {
      const { broker, calls } = dhan([{ status, body: {} }, { status: 200, body: { orderId: '2', orderStatus: 'PENDING' } }])
      await expect(broker.placeOrder(order)).rejects.toThrow()
      expect(calls).toHaveLength(1)
    }
  })

  it('cancels and reads orders by id; cancel retries only a rate limit', async () => {
    const { broker, calls } = dhan([
      { status: 429, body: { errorCode: 'RL001' } },
      { status: 202, body: { orderId: '9', orderStatus: 'CANCELLED' } },
      { status: 200, body: { orderId: '9', orderStatus: 'CANCELLED', filledQty: 0, averageTradedPrice: 0, omsErrorDescription: '' } },
    ])
    expect(await broker.cancelOrder('9')).toEqual({ orderId: '9', status: 'CANCELLED' })
    expect(calls.map(c => `${c.init.method} ${c.url}`)).toEqual(['DELETE https://api.dhan.co/v2/orders/9', 'DELETE https://api.dhan.co/v2/orders/9'])
    expect(calls[0].init.body).toBeUndefined()
    expect(await broker.getOrder('9')).toEqual({ orderId: '9', status: 'CANCELLED', filledQty: 0, averagePrice: 0, message: null })
    await expect(broker.cancelOrder('../trades')).rejects.toThrow(/Invalid broker order id/)
  })

  it('describes requests with every secret redacted', () => {
    const { broker } = dhan([])
    const text = JSON.stringify([broker.describePlace(order), broker.describeCancel('9')])
    expect(text).not.toContain(TOKEN)
    expect(text).not.toContain(CLIENT_ID)
    expect(broker.describeCancel('9')).toEqual({
      method: 'DELETE', url: 'https://api.dhan.co/v2/orders/9',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'access-token': '***', 'client-id': '***' },
    })
  })
})

describe('MockBroker', () => {
  it('places, fills, cancels and reports, recording every call', async () => {
    const b = new MockBroker()
    const a = await b.placeOrder(order)
    const c = await b.placeOrder({ ...order, correlationId: 'x' })
    expect([a.orderId, c.orderId]).toEqual(['M1', 'M2'])
    expect(await b.cancelOrder('M1')).toEqual({ orderId: 'M1', status: 'CANCELLED' })
    b.fill('M2', 480)
    expect(await b.getOrder('M2')).toMatchObject({ status: 'TRADED', filledQty: 1, averagePrice: 480 })
    expect(await b.cancelOrder('M2')).toEqual({ orderId: 'M2', status: 'TRADED' })
    await expect(b.getOrder('M9')).rejects.toThrow(/Unknown/)
    b.failNext = new Error('boom')
    await expect(b.placeOrder(order)).rejects.toThrow('boom')
    expect(b.calls.map(x => x.op)).toEqual(['place', 'place', 'cancel', 'get', 'cancel', 'get', 'place'])
  })
})

describe('only OrderManager calls a broker', () => {
  const root = path.resolve(import.meta.dirname, '..', '..')
  const files: string[] = []
  const walk = (d: string) => {
    for (const n of readdirSync(d)) {
      const p = path.join(d, n)
      if (n === 'node_modules' || n === '.cache' || n.startsWith('.')) continue
      if (statSync(p).isDirectory()) walk(p)
      else if (/\.ts$/.test(n) && !/\.test\.ts$/.test(n)) files.push(path.relative(root, p))
    }
  }
  walk(path.join(root, 'src'))
  walk(path.join(root, 'scripts'))
  const using = (re: RegExp) => files.filter(f => re.test(readFileSync(path.join(root, f), 'utf8'))).sort()

  it('finds the source files', () => {
    expect(files.length).toBeGreaterThan(10)
  })

  it('broker methods are called only in orders/manager.ts', () => {
    expect(using(/\.(placeOrder|cancelOrder|getOrder)\(/)).toEqual(['src/orders/manager.ts'])
  })

  it('a DhanBroker is created only in orders/wiring.ts, and order endpoints are reached only from brokers.ts', () => {
    expect(using(/new DhanBroker\(/)).toEqual(['src/orders/wiring.ts'])
    expect(using(/\.orderRequest\(/)).toEqual(['src/orders/brokers.ts'])
  })

  it('a SimulatedBroker is created only in demo/runtime.ts (DEMO_MODE wiring), and a DhanClient never in demo code', () => {
    expect(using(/new SimulatedBroker\(/)).toEqual(['src/demo/runtime.ts'])
    expect(using(/new DhanClient\(/).filter(f => f.startsWith('src/demo/') || f.includes('demo'))).toEqual([])
  })
})
