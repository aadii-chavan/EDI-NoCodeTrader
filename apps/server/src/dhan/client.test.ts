import { describe, expect, it } from 'vitest'
import { DhanClient } from './client'
import type { FetchLike } from './client'
import {
  DhanAuthError, DhanBadRequestError, DhanError, DhanNotSubscribedError, DhanRateLimitError, errorForResponse,
} from './errors'
import { RateQueue } from './rateQueue'

const TOKEN = 'eyJ-test-token-not-real-0123456789'
const CLIENT = '1100000001'

type Reply = { status: number; body: unknown } | Error

function harness(replies: Reply[], env: 'live' | 'sandbox' = 'live') {
  const calls: { url: string; init: RequestInit }[] = []
  const sleeps: number[] = []
  let clock = 1_000_000
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, init })
    const r = replies.shift()
    if (!r) throw new Error('no more replies')
    if (r instanceof Error) throw r
    return new Response(typeof r.body === 'string' ? r.body : JSON.stringify(r.body), { status: r.status })
  }
  const client = new DhanClient({
    env, baseUrl: env === 'live' ? 'https://api.dhan.co/v2' : 'https://sandbox.dhan.co/v2',
    credentials: { clientId: CLIENT, accessToken: TOKEN }, fetch, retries: 3, backoffMs: 100,
    now: () => clock,
    sleep: async ms => {
      sleeps.push(ms)
      clock += ms
    },
  })
  return { client, calls, sleeps }
}

const intradayReq = { securityId: '11536', exchangeSegment: 'NSE_EQ', instrument: 'EQUITY', interval: '1', fromDate: '2026-12-07', toDate: '2026-12-08' } as const

describe('error mapping', () => {
  it('806 in the shape seen live: {"data":{"806":...},"status":"failed"}', () => {
    const e = errorForResponse(200, { data: { 806: 'Data APIs not Subscribed' }, status: 'failed' }, 'POST /marketfeed/ltp')
    expect(e).toBeInstanceOf(DhanNotSubscribedError)
    expect(e?.code).toBe('806')
    expect(e?.message).toMatch(/806 Data APIs not Subscribed/)
    expect(e?.retryable).toBe(false)
  })

  it('expired / invalid token, in the data and trading code sets and as a bare 401', () => {
    for (const [status, body] of [
      [400, { data: { 807: 'Access token is expired' }, status: 'failed' }],
      [401, { errorType: 'Invalid_Authentication', errorCode: 'DH-901', errorMessage: 'Client ID or user generated access token is invalid or expired.' }],
      [401, null],
      [200, { errorCode: '809' }],
    ] as const) {
      const e = errorForResponse(status, body, 'x')
      expect(e).toBeInstanceOf(DhanAuthError)
      expect(e?.retryable).toBe(false)
    }
  })

  it('rate limits: RL001, DH-904, 805 and a bare 429', () => {
    const rl = { status: 'failure', errorType: 'RATE_LIMIT_ERROR', errorCode: 'RL001', errorMessage: 'Too many requests. Please retry after 1 second.' }
    for (const [status, body] of [[429, rl], [429, { errorCode: 'DH-904' }], [200, { data: { 805: 'x' }, status: 'failed' }], [429, null]] as const) {
      const e = errorForResponse(status, body, 'x')
      expect(e).toBeInstanceOf(DhanRateLimitError)
      expect(e?.retryable).toBe(true)
    }
  })

  it('bad requests, no data and server errors', () => {
    expect(errorForResponse(400, { errorCode: 'DH-905', errorMessage: 'Missing required fields' }, 'x')).toBeInstanceOf(DhanBadRequestError)
    expect(errorForResponse(200, { data: { 813: 'Invalid SecurityId' }, status: 'failed' }, 'x')).toBeInstanceOf(DhanBadRequestError)
    expect(errorForResponse(400, { errorCode: 'DH-907' }, 'x')?.kind).toBe('no_data')
    expect(errorForResponse(503, '<html>', 'x')?.kind).toBe('server')
    expect(errorForResponse(200, { data: { NSE_EQ: {} }, status: 'success' }, 'x')).toBeNull()
  })
})

describe('DhanClient', () => {
  it('sends the documented request with auth headers, and parses LTP', async () => {
    const h = harness([{ status: 200, body: { data: { NSE_EQ: { 11536: { last_price: 2664.6 } } }, status: 'success' } }])
    const p = await h.client.ltp('NSE_EQ', [11536])
    expect(p.get(11536)).toBe(2664.6)
    const { url, init } = h.calls[0]
    expect(url).toBe('https://api.dhan.co/v2/marketfeed/ltp')
    expect(init.method).toBe('POST')
    expect(init.headers).toMatchObject({ 'access-token': TOKEN, 'client-id': CLIENT, 'Content-Type': 'application/json' })
    expect(JSON.parse(String(init.body))).toEqual({ NSE_EQ: [11536] })
  })

  it('adds expiryCode and oi to daily requests, as in the docs sample', async () => {
    const h = harness([{ status: 200, body: { open: [], high: [], low: [], close: [], volume: [], timestamp: [] } }])
    await h.client.historical({ securityId: '11536', exchangeSegment: 'NSE_EQ', instrument: 'EQUITY', fromDate: '2026-12-01', toDate: '2026-12-05' })
    expect(h.calls[0].url).toBe('https://api.dhan.co/v2/charts/historical')
    expect(JSON.parse(String(h.calls[0].init.body))).toEqual({ securityId: '11536', exchangeSegment: 'NSE_EQ', instrument: 'EQUITY', fromDate: '2026-12-01', toDate: '2026-12-05', expiryCode: 0, oi: 'false' })
  })

  it('does not retry 806, and the error never contains the token', async () => {
    const h = harness([{ status: 200, body: { data: { 806: 'Data APIs not Subscribed' }, status: 'failed' } }])
    const e = await h.client.intraday(intradayReq).catch(x => x)
    expect(e).toBeInstanceOf(DhanNotSubscribedError)
    expect(h.calls).toHaveLength(1)
    expect(String(e.message) + String(e.stack)).not.toContain(TOKEN)
  })

  it('retries 429 after at least 1 s, then succeeds', async () => {
    const rl = { status: 429, body: { status: 'failure', errorType: 'RATE_LIMIT_ERROR', errorCode: 'RL001', errorMessage: 'Too many requests. Please retry after 1 second.' } }
    const ok = { status: 200, body: { open: [], high: [], low: [], close: [], volume: [], timestamp: [] } }
    const h = harness([rl, rl, ok])
    await expect(h.client.intraday(intradayReq)).resolves.toMatchObject({ timestamp: [] })
    expect(h.calls).toHaveLength(3)
    expect(h.sleeps.filter(ms => ms >= 1000)).toHaveLength(2)
  })

  it('backs off exponentially on 5xx and gives up after the retries', async () => {
    const h = harness([500, 502, 503, 504].map(status => ({ status, body: 'oops' })))
    const e = await h.client.intraday(intradayReq).catch(x => x)
    expect(e).toBeInstanceOf(DhanError)
    expect(e.kind).toBe('server')
    expect(h.calls).toHaveLength(4)
    // Backoff sleeps double; the other sleeps are the rate queue's spacing between attempts.
    expect(h.sleeps.filter(ms => [100, 200, 400].includes(ms))).toEqual([100, 200, 400])
  })

  it('redacts the token from network error messages', async () => {
    const h = harness([new Error(`socket hang up access-token: ${TOKEN}`), new Error('x'), new Error('x'), new Error('x')])
    const e = await h.client.intraday(intradayReq).catch(x => x)
    expect(e.kind).toBe('network')
    expect(e.message).not.toContain(TOKEN)
  })

  it('does not call LTP in the sandbox (not a sandbox-enabled endpoint)', async () => {
    const h = harness([], 'sandbox')
    const e = await h.client.ltp('NSE_EQ', [11536]).catch(x => x)
    expect(e.kind).toBe('unavailable')
    expect(h.calls).toHaveLength(0)
  })
})

describe('RateQueue', () => {
  it('serialises tasks and spaces their starts', async () => {
    let clock = 0
    const starts: number[] = []
    const q = new RateQueue('t', 220, { now: () => clock, sleep: async ms => { clock += ms } })
    await Promise.all([1, 2, 3, 4, 5, 6].map(() => q.run(async () => { starts.push(clock) })))
    for (let i = 1; i < starts.length; i++) expect(starts[i] - starts[i - 1]).toBeGreaterThanOrEqual(220)
    expect(q.startedToday).toBe(6)
  })

  it('keeps going after a failed task', async () => {
    const q = new RateQueue('t', 0)
    await expect(q.run(async () => { throw new Error('boom') })).rejects.toThrow('boom')
    await expect(q.run(async () => 7)).resolves.toBe(7)
  })
})
