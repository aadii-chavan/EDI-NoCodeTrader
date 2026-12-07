import { describe, expect, it } from 'vitest'
import { MARKET_OPEN_MIN, MINUTE_MS, defaultSpec, istTime } from '@nct/core'
import type { Bar, StrategySpec, Timeframe } from '@nct/core'
import { makeError } from '../dhan/errors'
import type { Market } from '../market'
import type { RealPaperResult } from '../paperRun'
import { RunService } from '../runs/service'
import { MemoryRunStore } from '../runs/store'
import { createApp } from './app'
import type { AppDeps } from './app'
import { tokenMatches } from './auth'

const TOKEN = 'test-api-token-0123456789abcdef'

// oxlint-disable-next-line no-explicit-any -- response bodies are checked field by field
type Json = Record<string, any>
const json = async (r: Response | Promise<Response>): Promise<Json> => (await (await r).json()) as Json
/** Mon 14 Sep 2026 IST. */
const DAY = Date.UTC(2026, 8, 14) - 330 * MINUTE_MS
const OPEN = istTime(DAY, 11 * 60)
const CLOSED = istTime(DAY, 20 * 60)

function fakeMarket(): Market & { calls: string[] } {
  const calls: string[] = []
  return {
    calls,
    async quote(symbol) {
      calls.push(`quote ${symbol}`)
      return 4123.5
    },
    async bars(symbol: string, tf: Timeframe, count: number, now: number): Promise<Bar[]> {
      calls.push(`bars ${symbol} ${tf} ${count}`)
      return [{ t: istTime(now, MARKET_OPEN_MIN), o: 1, h: 2, l: 0.5, c: 1.5, v: 10 }]
    },
  }
}

function setup(over: Partial<AppDeps> = {}, at = OPEN) {
  const store = new MemoryRunStore()
  const market = fakeMarket()
  const executed: StrategySpec[] = []
  const runs = new RunService({
    store, now: () => at,
    execute: async spec => {
      executed.push(spec)
      return {
        run: { status: 'complete', trades: [], events: [] },
        report: { tradingDays: 3, checks: 3, signals: 0, rejections: 0, trades: 0, winRate: 0, netPnl: 0, avgPerTrade: 0, maxDrawdown: 0, worstTrade: null, smallSample: true, verdict: 'no_signals', message: 'x' },
        window: { start: 1, end: 2, sessions: 3 },
        lastClose: { symbol: spec.action.symbol, price: 2900, at: 1 },
      } as unknown as RealPaperResult
    },
  })
  const app = createApp({ config: { env: 'live', dryRun: true }, apiToken: TOKEN, market, runs, store, now: () => at, ...over })
  const req = (path: string, init: RequestInit = {}, token: string | null = TOKEN) =>
    app.request(path, { ...init, headers: { ...(token === null ? {} : { 'x-api-token': token }), 'content-type': 'application/json', ...init.headers } })
  return { app, req, store, market, runs, executed }
}

describe('auth', () => {
  it('lets /health through without a token', async () => {
    const { req } = setup()
    const res = await req('/health', {}, null)
    expect(res.status).toBe(200)
    expect(await json(res)).toEqual({ ok: true })
  })

  it('rejects every other route without the right token, including unknown ones', async () => {
    const { req, market } = setup()
    for (const token of [null, '', 'wrong', `${TOKEN}x`, TOKEN.slice(0, -1)]) {
      for (const [path, method] of [['/mode', 'GET'], ['/quote/TCS', 'GET'], ['/bars/TCS?tf=1m', 'GET'], ['/runs', 'POST'], ['/runs/abc', 'GET'], ['/nope', 'GET'], ['/health', 'POST']]) {
        const res = await req(path, { method, body: method === 'POST' ? '{}' : undefined }, token)
        expect(res.status, `${method} ${path} with ${JSON.stringify(token)}`).toBe(401)
      }
    }
    expect(market.calls).toEqual([])
    expect((await req('/mode')).status).toBe(200)
  })

  it('compares tokens by hash, in constant time, and never accepts an empty token', () => {
    expect(tokenMatches(TOKEN, TOKEN)).toBe(true)
    expect(tokenMatches('a', TOKEN)).toBe(false)
    expect(tokenMatches(undefined, TOKEN)).toBe(false)
    expect(tokenMatches('', '')).toBe(false)
  })
})

describe('GET /mode', () => {
  it.each([
    ['sandbox', true, 'SIMULATED'],
    ['sandbox', false, 'SIMULATED'],
    ['live', true, 'LIVE DATA'],
    ['live', false, 'LIVE'],
  ] as const)('%s with dryRun=%s is %s', async (env, dryRun, label) => {
    const { req } = setup({ config: { env, dryRun } })
    const body = await json(req('/mode'))
    expect(body).toMatchObject({ env, dryRun, label })
    expect(body.orders).toEqual({
      target: env,
      url: env === 'live' ? 'https://api.dhan.co/v2/orders' : 'https://sandbox.dhan.co/v2/orders',
      credentials: env === 'live' ? 'DHAN_CLIENT_ID / DHAN_ACCESS_TOKEN' : 'DHAN_SANDBOX_CLIENT_ID / DHAN_SANDBOX_ACCESS_TOKEN',
      realSends: dryRun ? 'off (DRY_RUN is not false)' : 'on, only for requests with confirm="PLACE_REAL_ORDER"',
    })
  })
})

describe('GET /quote/:symbol', () => {
  it('returns price null without calling Dhan when the market is closed', async () => {
    const { req, market } = setup({}, CLOSED)
    expect(await json(req('/quote/TCS'))).toEqual({ symbol: 'TCS', price: null, marketOpen: false })
    expect(market.calls).toEqual([])
  })

  it('returns the feed price when open, and accepts the listed spelling in any case', async () => {
    const { req } = setup()
    expect(await json(req('/quote/hdfc%20bank'))).toEqual({ symbol: 'HDFC BANK', price: 4123.5, marketOpen: true, at: OPEN })
  })

  it('404s an unlisted symbol and 503s without Dhan credentials', async () => {
    expect((await setup().req('/quote/ACME')).status).toBe(404)
    const res = await setup({ market: null }).req('/quote/TCS')
    expect(res.status).toBe(503)
    expect((await json(res)).error).toBe('dhan_not_configured')
  })

  it('maps a Dhan error to 502 with its kind and no secret', async () => {
    const market: Market = {
      quote: async () => { throw makeError('auth', 'Dhan POST /marketfeed/ltp: 807 Access token is expired', { endpoint: 'x', code: '807' }) },
      bars: async () => [],
    }
    const res = await setup({ market }).req('/quote/TCS')
    expect(res.status).toBe(502)
    expect(await json(res)).toMatchObject({ error: 'dhan_error', kind: 'auth', code: '807' })
  })
})

describe('GET /bars/:symbol', () => {
  it('maps tf to core timeframes and defaults count', async () => {
    const { req, market } = setup()
    const res = await req('/bars/TCS?tf=1d')
    expect(res.status).toBe(200)
    expect((await json(res)).bars).toHaveLength(1)
    await req('/bars/WIPRO?tf=15m&count=30')
    expect(market.calls).toEqual(['bars TCS 1D 100', 'bars WIPRO 15m 30'])
  })

  it('rejects a bad timeframe or count', async () => {
    const { req } = setup()
    for (const q of ['', '?tf=2m', '?tf=1m&count=0', '?tf=1m&count=2001', '?tf=1m&count=1.5', '?tf=1m&count=x']) {
      expect((await req(`/bars/TCS${q}`)).status, q).toBe(400)
    }
  })
})

describe('POST /runs validation', () => {
  const post = (r: ReturnType<typeof setup>, body: unknown) => r.req('/runs', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) })

  it('rejects malformed JSON and non-spec bodies', async () => {
    const r = setup()
    expect(await (await post(r, '{nope')).json()).toEqual({ error: 'invalid_json' })
    for (const body of [{}, [], { ...defaultSpec(), riskCeiling: 0 }, { ...defaultSpec(), join: 'XOR' }]) {
      const res = await post(r, body)
      expect(res.status).toBe(400)
      expect((await json(res)).error).toBe('invalid_spec')
    }
    expect(r.executed).toHaveLength(0)
  })

  it('returns core validation errors with their paths', async () => {
    const r = setup()
    const spec = defaultSpec()
    const bad = { ...spec, action: { ...spec.action, symbol: 'ACME' }, conditions: [] }
    const res = await post(r, bad)
    expect(res.status).toBe(400)
    const body = await json(res)
    expect(body.error).toBe('invalid_spec')
    expect(body.issues.map((i: { path: string }) => i.path)).toEqual(expect.arrayContaining(['conditions', 'action.symbol']))
    expect(body.issues.every((i: { severity: string }) => i.severity === 'error')).toBe(true)
  })

  it('rejects bodies over 64 KiB', async () => {
    const res = await post(setup(), JSON.stringify({ pad: 'x'.repeat(70_000) }))
    expect(res.status).toBe(413)
  })

  it('normalises symbols, queues a valid spec and reports it at /runs/:id', async () => {
    const r = setup()
    const spec = defaultSpec('TCS', 4000)
    const lower = { ...spec, action: { ...spec.action, symbol: ' tcs ' } }
    const res = await post(r, lower)
    expect(res.status).toBe(202)
    const { id } = await json(res)
    await r.runs.idle()
    expect(r.executed[0].action.symbol).toBe('TCS')
    const got = await json(r.req(`/runs/${id}`))
    expect(got).toMatchObject({ id, status: 'complete', error: null, summary: { runStatus: 'complete', trades: 0, lastClose: { symbol: 'TCS', price: 2900 } } })
    expect((await r.req('/runs/00000000-0000-4000-8000-000000000000')).status).toBe(404)
    expect((await r.req('/runs/..%2F..%2Fetc')).status).toBe(404)
  })

  it('503s a valid spec without Dhan credentials', async () => {
    expect((await post(setup({ runs: null }), defaultSpec())).status).toBe(503)
  })
})

describe('order routes', async () => {
  const { MockBroker } = await import('../orders/brokers')
  const { OrderManager } = await import('../orders/manager')
  const { MemoryOrderStore } = await import('../orders/store')

  function withOrders(o: { env?: 'live' | 'sandbox'; dryRun?: boolean; vars?: Record<string, string> } = {}) {
    const broker = new MockBroker()
    const orders = new OrderManager({
      broker, store: new MemoryOrderStore(), config: { env: o.env ?? 'live', dryRun: o.dryRun ?? false },
      resolve: async () => ({ securityId: 3787, tick: 0.01 }), lastPrice: async () => 500,
      now: () => OPEN, env: o.vars ?? {}, exists: () => false,
    })
    return { ...setup({ orders }), broker }
  }
  const body = (over: Record<string, unknown> = {}) => JSON.stringify({
    side: 'BUY', symbol: 'WIPRO', quantity: 1, orderType: 'LIMIT', price: 480, correlationId: `api-${Math.random().toString(36).slice(2, 9)}`, ...over,
  })

  it('needs the API token', async () => {
    const r = withOrders()
    for (const [method, path] of [['POST', '/orders'], ['GET', '/orders/x'], ['DELETE', '/orders/x']]) {
      expect((await r.req(path, { method, body: method === 'POST' ? body() : undefined }, 'wrong')).status).toBe(401)
    }
    expect(r.broker.calls).toEqual([])
  })

  it('400 for a bad body, 422 for a guard, 200 for a dry run, 201 for a real send, 200 duplicate', async () => {
    const r = withOrders()
    expect((await r.req('/orders', { method: 'POST', body: '{x' })).status).toBe(400)
    const bad = await r.req('/orders', { method: 'POST', body: JSON.stringify({ side: 'BUY' }) })
    expect(bad.status).toBe(400)
    expect((await json(bad)).error).toBe('invalid_order')
    const big = await r.req('/orders', { method: 'POST', body: body({ quantity: 5 }) })
    expect(big.status).toBe(422)
    expect((await json(big)).order.reasons.map((x: { guard: string }) => x.guard)).toEqual(['max_quantity', 'max_order_value'])
    const dry = await r.req('/orders', { method: 'POST', body: body() })
    expect(dry.status).toBe(200)
    expect((await json(dry)).dryRun).toBe(true)
    expect(r.broker.calls).toEqual([])

    const b = body({ correlationId: 'api-real', confirm: 'PLACE_REAL_ORDER' })
    const real = await r.req('/orders', { method: 'POST', body: b })
    expect(real.status).toBe(201)
    const dup = await json(r.req('/orders', { method: 'POST', body: b }))
    expect(dup.duplicate).toBe(true)
    expect(r.broker.calls.map(c => c.op)).toEqual(['place'])

    expect((await json(r.req('/orders/api-real'))).order.status).toBe('PENDING')
    const dryCancel = await json(r.req('/orders/api-real', { method: 'DELETE' }))
    expect(dryCancel.dryRun).toBe(true)
    expect((await json(r.req('/orders/api-real?confirm=PLACE_REAL_ORDER', { method: 'DELETE' }))).order.status).toBe('CANCELLED')
    expect((await r.req('/orders/api-real?confirm=PLACE_REAL_ORDER', { method: 'DELETE' })).status).toBe(409)
    expect((await r.req('/orders/missing')).status).toBe(404)
  })

  it('sends nothing with DRY_RUN on or without confirm, in the sandbox or live', async () => {
    for (const [o, extra] of [
      [{ env: 'sandbox' as const, dryRun: true }, { confirm: 'PLACE_REAL_ORDER' }],
      [{ env: 'sandbox' as const }, {}],
      [{ dryRun: true }, { confirm: 'PLACE_REAL_ORDER' }],
    ] as const) {
      const r = withOrders(o)
      const res = await json(r.req('/orders', { method: 'POST', body: body(extra) }))
      expect(res.order).toMatchObject({ outcome: 'dry_run', target: o.env ?? 'live' })
      expect(r.broker.calls).toEqual([])
    }
  })

  it('sends to the sandbox with DRY_RUN=false and confirm', async () => {
    const r = withOrders({ env: 'sandbox' })
    const res = await r.req('/orders', { method: 'POST', body: body({ confirm: 'PLACE_REAL_ORDER' }) })
    expect(res.status).toBe(201)
    expect((await json(res)).order).toMatchObject({ outcome: 'sent', target: 'sandbox' })
  })

  it('kill switch: a new order is rejected (422), a cancel still works', async () => {
    const vars: Record<string, string> = {}
    const r = withOrders({ vars })
    await r.req('/orders', { method: 'POST', body: body({ correlationId: 'before-kill', confirm: 'PLACE_REAL_ORDER' }) })
    vars.NCT_KILL = '1'
    const res = await r.req('/orders', { method: 'POST', body: body({ correlationId: 'killed', confirm: 'PLACE_REAL_ORDER' }) })
    expect(res.status).toBe(422)
    expect((await json(res)).order.reasons[0].guard).toBe('kill_switch')
    const del = await r.req('/orders/before-kill?confirm=PLACE_REAL_ORDER', { method: 'DELETE' })
    expect(del.status).toBe(200)
    expect((await json(del)).order.status).toBe('CANCELLED')
    expect(r.broker.calls.map(c => c.op)).toEqual(['place', 'cancel'])
  })

  it('503 without Dhan credentials', async () => {
    expect((await setup().req('/orders', { method: 'POST', body: body() })).status).toBe(503)
  })
})

describe('GET /instruments/search', () => {
  const list = [
    { tradingSymbol: 'TCS', name: 'TATA CONSULTANCY SERV LT', securityId: 11536, tick: 0.1 },
    { tradingSymbol: 'TATASTEEL', name: 'TATA STEEL LIMITED', securityId: 3499, tick: 0.01 },
  ]

  it('needs the API token', async () => {
    const { req } = setup({ equities: async () => list })
    expect((await req('/instruments/search?q=tata', {}, null)).status).toBe(401)
    expect((await req('/instruments/search?q=tata', {}, 'wrong-token')).status).toBe(401)
  })

  it('returns symbol, name, security id, tick and whether the stock is supported', async () => {
    const { req } = setup({ equities: async () => list })
    const res = await req('/instruments/search?q=tata&limit=5')
    expect(res.status).toBe(200)
    expect(await json(res)).toEqual({
      query: 'tata', total: 2,
      results: [
        { symbol: 'TATASTEEL', tradingSymbol: 'TATASTEEL', name: 'TATA STEEL LIMITED', securityId: 3499, tick: 0.01, supported: false, reason: expect.stringMatching(/Not supported yet/) },
        { symbol: 'TCS', tradingSymbol: 'TCS', name: 'TATA CONSULTANCY SERV LT', securityId: 11536, tick: 0.1, supported: true, reason: null },
      ],
    })
  })

  it('validates the query and limit', async () => {
    const { req } = setup({ equities: async () => list })
    expect((await req('/instruments/search?q=' + encodeURIComponent('tata;drop'))).status).toBe(400)
    expect((await req('/instruments/search?q=' + 'a'.repeat(41))).status).toBe(400)
    for (const l of ['0', '51', '2.5', 'x']) expect((await req(`/instruments/search?q=t&limit=${l}`)).status).toBe(400)
    expect((await req('/instruments/search')).status).toBe(200)
  })

  it('503 when not set up, 502 (redacted, logged) when the master cannot be loaded', async () => {
    expect((await setup().req('/instruments/search?q=t')).status).toBe(503)
    const logs: string[] = []
    const { req } = setup({
      equities: async () => { throw new Error('fetch failed for secret-xyz') },
      log: m => logs.push(m), redact: s => s.replace('secret-xyz', '***'),
    })
    const res = await req('/instruments/search?q=t')
    expect(res.status).toBe(502)
    expect(JSON.stringify(await json(res))).not.toContain('secret')
    expect(logs.join('\n')).toContain('***')
    expect(logs.join('\n')).not.toContain('secret-xyz')
  })
})
