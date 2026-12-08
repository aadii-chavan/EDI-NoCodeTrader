import { describe, expect, it } from 'vitest'
import { DhanClient } from '../dhan/client'
import type { FetchLike } from '../dhan/client'
import { createApp } from '../api/app'
import { MemoryRunStore } from '../runs/store'
import { AccountService, CACHE_MS, normFunds, normOrders, normPositions, normTrades } from './service'

const TOKEN = 'eyJ-test-token-not-real-0123456789'
const CLIENT = '1100000001'
const API = 'tok-0123456789abcdef'

// Sample answers shaped like Dhan's v2 docs (fields as documented, including their spelling).
const FUNDS = { dhanClientId: CLIENT, availabelBalance: 98440.0, sodLimit: 113642, collateralAmount: 0, receiveableAmount: 0, utilizedAmount: 15202, blockedPayoutAmount: 0, withdrawableBalance: 98310 }
const ORDERS = [
  { dhanClientId: CLIENT, orderId: '112111182198', correlationId: 'nct-abc', orderStatus: 'TRADED', transactionType: 'BUY', exchangeSegment: 'NSE_EQ', productType: 'INTRADAY', orderType: 'LIMIT', validity: 'DAY', tradingSymbol: 'TCS', securityId: '11536', quantity: 1, disclosedQuantity: 0, price: 3400.5, triggerPrice: 0, afterMarketOrder: false, createTime: '2026-12-08 10:20:02', updateTime: '2026-12-08 10:20:03', exchangeTime: '2026-12-08 10:20:03', omsErrorCode: '', omsErrorDescription: '', remainingQuantity: 0, averageTradedPrice: 3400.1, filledQty: 1 },
  { dhanClientId: CLIENT, orderId: '112111182199', orderStatus: 'REJECTED', transactionType: 'SELL', tradingSymbol: 'TCS', quantity: 1, filledQty: 0, price: 3420, orderType: 'LIMIT', productType: 'INTRADAY', createTime: '2026-12-08 10:30:00', omsErrorDescription: `Insufficient funds for ${CLIENT}` },
]
const TRADES = [{ dhanClientId: CLIENT, orderId: '112111182198', exchangeOrderId: '1', exchangeTradeId: '15912', transactionType: 'BUY', exchangeSegment: 'NSE_EQ', productType: 'INTRADAY', orderType: 'LIMIT', tradingSymbol: 'TCS', securityId: '11536', tradedQuantity: 1, tradedPrice: 3400.1, createTime: '2026-12-08 10:20:03', updateTime: '2026-12-08 10:20:03', exchangeTime: '2026-12-08 10:20:03' }]
const POSITIONS = [
  { dhanClientId: CLIENT, tradingSymbol: 'TCS', securityId: '11536', positionType: 'LONG', exchangeSegment: 'NSE_EQ', productType: 'INTRADAY', buyAvg: 3400.1, buyQty: 1, sellAvg: 0, sellQty: 0, netQty: 1, realizedProfit: 0, unrealizedProfit: 4.9 },
  { dhanClientId: CLIENT, tradingSymbol: 'INFY', positionType: 'CLOSED', productType: 'INTRADAY', netQty: 0, realizedProfit: -2.5, unrealizedProfit: 0 },
]
const ANSWERS: Record<string, unknown> = { '/fundlimit': FUNDS, '/orders': ORDERS, '/trades': TRADES, '/positions': POSITIONS }

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any
const wrap = (r: Response) => ({ status: r.status, json: () => r.clone().json() as Promise<Json>, text: () => r.clone().text() })

function harness(fail: (path: string) => { status: number; body: unknown } | Error | null = () => null) {
  let clock = 1_000_000
  const calls: { url: string; method: string; body: unknown; headers: Record<string, string> }[] = []
  const fetch: FetchLike = async (url, init) => {
    const path = url.replace('https://api.dhan.co/v2', '')
    calls.push({ url, method: String(init.method), body: init.body, headers: init.headers as Record<string, string> })
    const f = fail(path)
    if (f instanceof Error) throw f
    if (f) return new Response(JSON.stringify(f.body), { status: f.status })
    return new Response(JSON.stringify(ANSWERS[path]), { status: 200 })
  }
  const client = new DhanClient({
    env: 'live', baseUrl: 'https://api.dhan.co/v2', credentials: { clientId: CLIENT, accessToken: TOKEN }, fetch, retries: 0,
    now: () => clock, sleep: async ms => { clock += ms },
  })
  const account = new AccountService({ read: p => client.accountRead(p), redact: s => client.redactSecrets(s), now: () => clock })
  const app = createApp({ config: { env: 'live', dryRun: true }, apiToken: API, market: null, runs: null, store: new MemoryRunStore(), account })
  const get = async (path: string, token: string | null = API) => wrap(await app.request(path, token ? { headers: { 'x-api-token': token } } : {}))
  return { client, account, app, get, calls, tick: (ms: number) => { clock += ms } }
}

describe('normalising Dhan account answers', () => {
  it('keeps the shown fields, accepts the documented spelling, never keeps the client id', () => {
    expect(normFunds(FUNDS)).toEqual({ availableBalance: 98440, sodLimit: 113642, utilizedAmount: 15202, withdrawableBalance: 98310, collateralAmount: 0 })
    expect(normFunds({ availableBalance: '120.5' }).availableBalance).toBe(120.5)
    expect(normFunds(null)).toMatchObject({ availableBalance: null })
    const o = normOrders(ORDERS)
    expect(o[0]).toMatchObject({ orderId: '112111182198', status: 'TRADED', side: 'BUY', symbol: 'TCS', quantity: 1, filledQty: 1, averagePrice: 3400.1, time: '2026-12-08 10:20:03', reason: null })
    expect(o[1]).toMatchObject({ status: 'REJECTED', time: '2026-12-08 10:30:00' })
    expect(normTrades(TRADES)[0]).toEqual({ orderId: '112111182198', tradeId: '15912', side: 'BUY', symbol: 'TCS', quantity: 1, price: 3400.1, time: '2026-12-08 10:20:03' })
    expect(normPositions(POSITIONS).map(p => [p.symbol, p.open])).toEqual([['TCS', true], ['INFY', false]])
    for (const v of [normFunds(FUNDS), normOrders(ORDERS), normTrades(TRADES), normPositions(POSITIONS)]) expect(JSON.stringify(v)).not.toContain('dhanClientId')
    expect(normOrders({ data: ORDERS })).toHaveLength(2)
    expect(() => normOrders({ errorCode: 'x' })).toThrow(/without a list/)
    expect(normOrders([])).toEqual([])
  })
})

describe('GET /account/*', () => {
  it('needs the API token', async () => {
    const t = harness()
    for (const k of ['funds', 'orders', 'trades', 'positions']) {
      expect((await t.get(`/account/${k}`, null)).status).toBe(401)
      expect((await t.get(`/account/${k}`, 'wrong-token-0000000')).status).toBe(401)
    }
    expect(t.calls).toEqual([])
  })

  it('reads each endpoint with GET only, and labels the source', async () => {
    const t = harness()
    const funds = await (await t.get('/account/funds')).json()
    expect(funds).toMatchObject({ kind: 'funds', source: 'Dhan GET /v2/fundlimit', cached: false, data: { availableBalance: 98440 } })
    const orders = await (await t.get('/account/orders')).json()
    expect(orders.data.map((o: { status: string }) => o.status)).toEqual(['TRADED', 'REJECTED'])
    expect((await (await t.get('/account/trades')).json()).data).toHaveLength(1)
    expect((await (await t.get('/account/positions')).json()).data).toHaveLength(2)
    expect(t.calls.map(c => `${c.method} ${c.url}`)).toEqual([
      'GET https://api.dhan.co/v2/fundlimit', 'GET https://api.dhan.co/v2/orders', 'GET https://api.dhan.co/v2/trades', 'GET https://api.dhan.co/v2/positions',
    ])
    expect(t.calls.every(c => c.body === undefined)).toBe(true)
    // Write methods on these paths are not routes.
    expect((await t.app.request('/account/orders', { method: 'POST', headers: { 'x-api-token': API } })).status).toBe(404)
  })

  it('caches each answer for a few seconds and shares concurrent requests', async () => {
    const t = harness()
    await Promise.all([t.get('/account/orders'), t.get('/account/orders'), t.get('/account/orders')])
    expect(t.calls).toHaveLength(1)
    t.tick(CACHE_MS - 1)
    const again = await (await t.get('/account/orders')).json()
    expect(again.cached).toBe(true)
    expect(t.calls).toHaveLength(1)
    t.tick(2)
    expect((await (await t.get('/account/orders')).json()).cached).toBe(false)
    expect(t.calls).toHaveLength(2)
    expect(CACHE_MS).toBeGreaterThanOrEqual(5000)
    expect(CACHE_MS).toBeLessThanOrEqual(10000)
  })

  it('never returns the client id or the token, even inside Dhan text', async () => {
    const t = harness()
    const body = await (await t.get('/account/orders')).text()
    expect(body).not.toContain(CLIENT)
    expect(body).toContain('Insufficient funds for')
    const errored = harness(() => ({ status: 500, body: { errorCode: 'DH-908', errorMessage: `internal for ${CLIENT} ${TOKEN}` } }))
    const e = await (await errored.get('/account/funds')).text()
    expect(e).not.toContain(CLIENT)
    expect(e).not.toContain(TOKEN)
  })

  it('maps failures to clear status codes, never a crash', async () => {
    const cases: [ReturnType<typeof harness>, number, string][] = [
      [harness(() => ({ status: 401, body: { errorCode: 'DH-901', errorMessage: 'Invalid token' } })), 502, 'dhan_auth'],
      [harness(() => ({ status: 429, body: { errorCode: 'DH-904', errorMessage: 'Too many' } })), 429, 'dhan_rate_limit'],
      [harness(() => new TypeError('fetch failed')), 503, 'dhan_unavailable'],
      [harness(() => ({ status: 503, body: {} })), 503, 'dhan_unavailable'],
      [harness(() => ({ status: 200, body: { unexpected: true } })), 502, 'dhan_bad_response'],
    ]
    for (const [t, status, error] of cases) {
      const r = await t.get('/account/orders')
      expect([r.status, (await r.json()).error]).toEqual([status, error])
    }
    // A failure is not cached: the next request asks again.
    const flaky = harness(() => new TypeError('fetch failed'))
    await flaky.get('/account/trades')
    await flaky.get('/account/trades')
    expect(flaky.calls).toHaveLength(2)
  })

  it('answers 503 without credentials', async () => {
    const app = createApp({ config: { env: 'live', dryRun: true }, apiToken: API, market: null, runs: null, store: new MemoryRunStore(), account: null })
    const r = await app.request('/account/funds', { headers: { 'x-api-token': API } })
    expect(r.status).toBe(503)
    expect(await r.json()).toMatchObject({ error: 'account_unavailable' })
  })

  it('the client refuses anything but the four read paths', () => {
    const t = harness()
    expect(() => t.client.accountRead('/orders/123' as never)).toThrow(/Not an account read/)
  })
})
