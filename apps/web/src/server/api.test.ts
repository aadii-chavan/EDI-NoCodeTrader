import { describe, expect, it } from 'vitest'
import { defaultSpec } from '@nct/core'
import { createApi } from './api'

type Call = { url: string; init: RequestInit }

/** A fetch that records calls and answers from a script. */
function fakeFetch(answer: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const calls: Call[] = []
  const f = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input)
    calls.push({ url, init })
    return answer(url, init)
  }) as typeof fetch
  return { f, calls }
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

describe('api client', () => {
  it('calls the typed routes under /api with no token and no credentials', async () => {
    const { f, calls } = fakeFetch(() => json({ ok: true }))
    const api = createApi({ fetch: f })
    const spec = defaultSpec('WIPRO', 500)
    await api.mode()
    await api.quote('HDFC BANK')
    await api.bars('WIPRO', '1d', 1)
    await api.startRun(spec)
    await api.getRun('r/1')
    await api.startLiveRun(spec)
    await api.startLiveRun(spec, 'PLACE_REAL_ORDER')
    await api.getLiveRun('lr1')
    await api.stopLiveRun('lr1')
    await api.ackLiveRun('lr1', 'closed it')
    expect(calls.map(c => `${c.init.method} ${c.url}`)).toEqual([
      'GET /api/mode', 'GET /api/quote/HDFC%20BANK', 'GET /api/bars/WIPRO?tf=1d&count=1', 'POST /api/runs', 'GET /api/runs/r%2F1',
      'POST /api/live-runs', 'POST /api/live-runs', 'GET /api/live-runs/lr1', 'POST /api/live-runs/lr1/stop', 'POST /api/live-runs/lr1/ack',
    ])
    for (const c of calls) {
      expect(JSON.stringify(c.init.headers).toLowerCase()).not.toContain('token')
      expect(c.init.credentials).toBe('omit')
    }
    expect(JSON.parse(String(calls[3].init.body))).toEqual(spec)
    // A dry-run start carries no confirm field at all; a real one carries exactly what the user typed.
    expect(JSON.parse(String(calls[5].init.body))).toEqual({ spec })
    expect(JSON.parse(String(calls[6].init.body))).toEqual({ spec, confirm: 'PLACE_REAL_ORDER' })
    expect(JSON.parse(String(calls[9].init.body))).toEqual({ note: 'closed it' })
  })

  it('searches stocks with an encoded query', async () => {
    const { f, calls } = fakeFetch(() => json({ query: 'm&m', total: 0, results: [] }))
    await createApi({ fetch: f }).searchStocks('m&m bank', 5)
    expect(calls[0].url).toBe('/api/instruments/search?q=m%26m%20bank&limit=5')
    expect(JSON.stringify(calls[0].init.headers).toLowerCase()).not.toContain('token')
  })

  it('returns data on success', async () => {
    const mode = { env: 'sandbox', dryRun: true, label: 'SIMULATED', orders: { target: 'sandbox', url: 'x', credentials: 'A / B', realSends: 'off' } }
    const api = createApi({ fetch: fakeFetch(() => json(mode)).f })
    expect(await api.mode()).toEqual({ ok: true, status: 200, data: mode })
  })

  it('treats a refused connection, the proxy 502, a timeout and an HTML answer as offline', async () => {
    const refused = createApi({ fetch: fakeFetch(() => { throw new TypeError('fetch failed') }).f })
    expect(await refused.mode()).toMatchObject({ ok: false, kind: 'offline' })

    const proxy = createApi({ fetch: fakeFetch(() => json({ error: 'server_offline' }, 502)).f })
    expect(await proxy.mode()).toMatchObject({ ok: false, kind: 'offline', status: 502 })

    const html = createApi({ fetch: fakeFetch(() => new Response('<!doctype html>', { status: 404 })).f })
    expect(await html.mode()).toMatchObject({ ok: false, kind: 'offline' })

    const slow = createApi({
      timeoutMs: 20,
      fetch: fakeFetch((_u, init) => new Promise<Response>((_r, reject) => init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))))).f,
    })
    expect(await slow.mode()).toMatchObject({ ok: false, kind: 'offline', message: expect.stringMatching(/did not answer/) })
  })

  it('reports a bad token as unauthorized, and other errors with the server message', async () => {
    const bad = createApi({ fetch: fakeFetch(() => json({ error: 'unauthorized' }, 401)).f })
    expect(await bad.mode()).toMatchObject({ ok: false, kind: 'unauthorized', message: expect.stringMatching(/NCT_API_TOKEN/) })

    const conflict = createApi({ fetch: fakeFetch(() => json({ error: 'live_run_needs_attention', id: 'lr9', message: 'Live run lr9 needs attention.' }, 409)).f })
    expect(await conflict.startLiveRun(defaultSpec())).toEqual({
      ok: false, kind: 'http', status: 409, error: 'live_run_needs_attention', message: 'Live run lr9 needs attention.',
      body: { error: 'live_run_needs_attention', id: 'lr9', message: 'Live run lr9 needs attention.' },
    })

    const invalid = createApi({ fetch: fakeFetch(() => json({ error: 'invalid_live_run', errors: ['entryMode: only immediate.', 'side: BUY only.'] }, 400)).f })
    expect(await invalid.startLiveRun(defaultSpec())).toMatchObject({ kind: 'http', message: 'entryMode: only immediate. side: BUY only.' })

    const issues = createApi({ fetch: fakeFetch(() => json({ error: 'invalid_spec', issues: [{ path: 'x', message: 'Bad x.' }] }, 400)).f })
    expect(await issues.startRun(defaultSpec())).toMatchObject({ message: 'Bad x.' })
  })
})
