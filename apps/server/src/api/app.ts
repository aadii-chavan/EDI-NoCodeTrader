/**
 * The HTTP API (Hono): market data, mode, paper runs and the guarded order
 * path. Orders go only through OrderManager, which applies every guard.
 *
 *   GET  /health          {ok: true}                                   (no auth)
 *   GET  /mode            {env, dryRun, label, orders: {target, url, credentials, realSends}}
 *   GET  /quote/:symbol   {symbol, price, marketOpen, at}
 *   GET  /bars/:symbol    ?tf=1m|5m|15m|1h|1d&count=N  -> completed bars
 *   GET  /instruments/search ?q=&limit=  NSE equities: symbol, name, security id, tick, supported (+ reason)
 *   POST /runs            strategy spec -> {id}  (a paper run on real data)
 *   GET  /runs/:id        status and result summary
 *   POST   /orders        an order intent (+ confirm) -> guarded by OrderManager; dry-run unless every condition holds
 *   GET    /orders/:id    the order (refreshed from the broker if it was really sent)
 *   POST   /live-runs              {spec, confirm?} -> {id}; 409 while a run is active or needs attention
 *   GET    /live-runs/:id          state, position, fills, targets, history, exit reason
 *   POST   /live-runs/:id/stop     cancel an unfilled entry, or exit now if holding
 *   POST   /live-runs/:id/ack      {note?} clear needs_attention after checking the Dhan app
 *   DELETE /orders/:id    cancel; ?confirm=PLACE_REAL_ORDER is needed for a real cancel (allowed while the kill switch is on)
 *
 * Every route but /health needs the x-api-token header. Dhan-backed routes
 * answer 503 when Dhan credentials aren't configured.
 */
import { Hono } from 'hono'
import type { Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import {
  INSTRUMENTS, errorsOf, findInstrument, isMarketOpen, normSymbol, validateSpec,
} from '@nct/core'
import type { Timeframe } from '@nct/core'
import type { Config } from '../config'
import { modeLabel, orderTarget } from '../config'
import { DhanError } from '../dhan/errors'
import type { Market } from '../market'
import type { RunService } from '../runs/service'
import type { LiveRunService } from '../live/service'
import type { DhanEquity } from '../dhan/instruments'
import { SEARCH_DEFAULT_LIMIT, SEARCH_MAX_LIMIT, SEARCH_MAX_QUERY, SEARCH_QUERY, searchEquities } from '../dhan/search'
import type { OrderManager } from '../orders/manager'
import { ACCOUNT_KINDS } from '../account/service'
import type { AccountKind, AccountService } from '../account/service'
import { prepareSpec } from '../specInput'
import type { RunStore } from '../runs/store'
import { tokenMatches } from './auth'

export type AppDeps = {
  config: Pick<Config, 'env' | 'dryRun'> & { demo?: boolean }
  apiToken: string
  /** DEMO_MODE only: the replay clock and demo settings, added to GET /mode. */
  demo?: (() => Record<string, unknown>) | null
  /** null when Dhan credentials are missing. */
  market: Market | null
  runs: RunService | null
  /** null when Dhan credentials are missing. */
  orders?: OrderManager | null
  /** null when Dhan credentials are missing. */
  live?: LiveRunService | null
  /** Read-only Dhan account data; null when Dhan credentials are missing. */
  account?: AccountService | null
  /** The NSE equity list for stock search (public instrument master; no credentials). */
  equities?: (() => Promise<DhanEquity[]>) | null
  store: RunStore
  now?: () => number
  redact?: (s: string) => string
  log?: (m: string) => void
  /** Log one line per request: method, path, status, time. Never headers or query strings. */
  logRequests?: boolean
}

const TIMEFRAMES: Record<string, Timeframe> = { '1m': '1m', '5m': '5m', '15m': '15m', '1h': '1h', '1d': '1D', '1D': '1D' }
export const DEFAULT_BARS = 100
export const MAX_BARS = 2000

export function createApp(deps: AppDeps) {
  const now = deps.now ?? Date.now
  const redact = deps.redact ?? (s => s)
  const log = deps.log ?? (() => undefined)
  const app = new Hono()

  const fail = (c: Context, status: 400 | 401 | 404 | 409 | 413 | 422 | 429 | 500 | 502 | 503, error: string, extra: Record<string, unknown> = {}) =>
    c.json({ error, ...extra }, status)

  if (deps.logRequests) {
    app.use('*', async (c, next) => {
      const t0 = performance.now()
      await next()
      log(`[api] ${c.req.method} ${c.req.path} ${c.res.status} ${Math.round(performance.now() - t0)}ms`)
    })
  }

  app.use('*', async (c, next) => {
    if (c.req.method === 'GET' && c.req.path === '/health') return next()
    if (!tokenMatches(c.req.header('x-api-token'), deps.apiToken)) return fail(c, 401, 'unauthorized')
    return next()
  })

  app.get('/health', c => c.json({ ok: true }))

  app.get('/mode', c => c.json({
    env: deps.config.env, dryRun: deps.config.dryRun, label: modeLabel(deps.config), orders: orderTarget(deps.config),
    ...(deps.demo ? { demo: deps.demo() } : {}),
  }))

  /** The listed instrument for a path symbol ("TCS", "hdfc%20bank"), or null. */
  const symbolOf = (raw: string) => findInstrument(normSymbol(raw))?.symbol ?? null
  const dhanMissing = (c: Context) => fail(c, 503, 'dhan_not_configured', { message: 'Dhan credentials are not set on the server.' })

  app.get('/quote/:symbol', async c => {
    const symbol = symbolOf(c.req.param('symbol'))
    if (!symbol) return fail(c, 404, 'unknown_symbol', { message: `Not a listed instrument. Listed: ${INSTRUMENTS.map(i => i.symbol).join(', ')}` })
    const at = now()
    if (!isMarketOpen(at)) return c.json({ symbol, price: null, marketOpen: false })
    if (!deps.market) return dhanMissing(c)
    const price = await deps.market.quote(symbol, at)
    return c.json({ symbol, price, marketOpen: true, at })
  })

  app.get('/instruments/search', async c => {
    const q = c.req.query('q') ?? ''
    if (q.length > SEARCH_MAX_QUERY || !SEARCH_QUERY.test(q)) {
      return fail(c, 400, 'invalid_query', { message: `q: up to ${SEARCH_MAX_QUERY} letters, digits, spaces, & . or -.` })
    }
    const rawLimit = c.req.query('limit')
    const limit = rawLimit === undefined ? SEARCH_DEFAULT_LIMIT : Number(rawLimit)
    if (!Number.isInteger(limit) || limit < 1 || limit > SEARCH_MAX_LIMIT) {
      return fail(c, 400, 'invalid_limit', { message: `limit must be a whole number from 1 to ${SEARCH_MAX_LIMIT}.` })
    }
    if (!deps.equities) return fail(c, 503, 'instruments_unavailable', { message: 'Stock search is not set up on the server.' })
    let equities: DhanEquity[]
    try {
      equities = await deps.equities()
    } catch (e) {
      log(redact(`[api] stock list unavailable: ${(e as Error)?.message ?? e}`))
      return fail(c, 502, 'instruments_unavailable', { message: 'The instrument master could not be loaded. Try again shortly.' })
    }
    return c.json({ query: q, ...searchEquities(equities, q, limit) })
  })

  app.get('/bars/:symbol', async c => {
    const symbol = symbolOf(c.req.param('symbol'))
    if (!symbol) return fail(c, 404, 'unknown_symbol')
    const tf = TIMEFRAMES[c.req.query('tf') ?? '']
    if (!tf) return fail(c, 400, 'invalid_timeframe', { message: 'tf must be one of 1m, 5m, 15m, 1h, 1d.' })
    const rawCount = c.req.query('count')
    const count = rawCount === undefined ? DEFAULT_BARS : Number(rawCount)
    if (!Number.isInteger(count) || count < 1 || count > MAX_BARS) {
      return fail(c, 400, 'invalid_count', { message: `count must be a whole number from 1 to ${MAX_BARS}.` })
    }
    if (!deps.market) return dhanMissing(c)
    const at = now()
    const bars = await deps.market.bars(symbol, tf, count, at)
    return c.json({ symbol, tf: c.req.query('tf'), at, bars })
  })

  app.post('/runs', bodyLimit({ maxSize: 64 * 1024, onError: c => fail(c, 413, 'body_too_large') }), async c => {
    let body: unknown
    try {
      body = await c.req.json()
    } catch {
      return fail(c, 400, 'invalid_json')
    }
    const prepared = prepareSpec(body)
    if ('message' in prepared) return fail(c, 400, 'invalid_spec', { message: prepared.message })
    const spec = prepared.spec
    const issues = errorsOf(validateSpec(spec, INSTRUMENTS))
    if (issues.length) return fail(c, 400, 'invalid_spec', { issues })
    if (!deps.runs) return dhanMissing(c)
    const id = await deps.runs.submit(spec)
    return c.json({ id }, 202)
  })

  app.get('/runs/:id', async c => {
    const r = await deps.store.get(c.req.param('id'))
    if (!r) return fail(c, 404, 'not_found')
    return c.json({
      id: r.id, status: r.status, createdAt: r.createdAt, startedAt: r.startedAt, finishedAt: r.finishedAt,
      specHash: r.specHash, error: r.error, summary: r.result,
    })
  })

  const ordersMissing = (c: Context) => fail(c, 503, 'orders_unavailable', { message: 'Dhan credentials are not set on the server.' })

  app.post('/orders', bodyLimit({ maxSize: 8 * 1024, onError: c => fail(c, 413, 'body_too_large') }), async c => {
    if (!deps.orders) return ordersMissing(c)
    let body: unknown
    try {
      body = await c.req.json()
    } catch {
      return fail(c, 400, 'invalid_json')
    }
    const r = await deps.orders.place(body)
    if (r.kind === 'invalid') return fail(c, 400, 'invalid_order', { errors: r.errors })
    if (r.kind === 'duplicate') return c.json({ duplicate: true, order: r.order }, 200)
    const o = r.order
    switch (o.outcome) {
      case 'rejected': return c.json({ error: 'rejected', order: o }, 422)
      case 'dry_run': return c.json({ dryRun: true, order: o }, 200)
      case 'sent': return c.json({ order: o }, 201)
      default: return c.json({ error: o.outcome, order: o }, 502)
    }
  })

  app.get('/orders/:id', async c => {
    if (!deps.orders) return ordersMissing(c)
    const o = await deps.orders.get(c.req.param('id'))
    return o ? c.json({ order: o }) : fail(c, 404, 'not_found')
  })

  app.delete('/orders/:id', async c => {
    if (!deps.orders) return ordersMissing(c)
    const r = await deps.orders.cancel(c.req.param('id'), c.req.query('confirm') ?? null)
    switch (r.kind) {
      case 'not_found': return fail(c, 404, 'not_found')
      case 'not_cancellable': return fail(c, 409, 'not_cancellable', { message: r.message, order: r.order })
      case 'dry_run': return c.json({ dryRun: true, reasons: r.reasons, wouldSend: r.wouldSend, order: r.order })
      case 'cancelled': return c.json({ order: r.order })
      case 'failed': return fail(c, 502, 'cancel_failed', { message: r.message, order: r.order })
    }
  })

  const liveMissing = (c: Context) => fail(c, 503, 'live_runs_unavailable', { message: 'Dhan credentials are not set on the server.' })

  app.post('/live-runs', bodyLimit({ maxSize: 64 * 1024, onError: c => fail(c, 413, 'body_too_large') }), async c => {
    if (!deps.live) return liveMissing(c)
    let body: unknown
    try {
      body = await c.req.json()
    } catch {
      return fail(c, 400, 'invalid_json')
    }
    const r = await deps.live.start(body)
    if (r.kind === 'invalid') return fail(c, 400, 'invalid_live_run', { errors: r.errors })
    if (r.kind === 'conflict') {
      return fail(c, 409, r.reason === 'needs_attention' ? 'live_run_needs_attention' : 'live_run_active', { id: r.id, message: r.message })
    }
    return c.json({ id: r.id, status: r.run.status, mode: r.run.mode, target: r.run.target, label: r.run.label }, 202)
  })

  app.get('/live-runs/:id', async c => {
    if (!deps.live) return liveMissing(c)
    const r = await deps.live.get(c.req.param('id'))
    return r ? c.json(r) : fail(c, 404, 'not_found')
  })

  app.post('/live-runs/:id/stop', async c => {
    if (!deps.live) return liveMissing(c)
    const r = await deps.live.stop(c.req.param('id'))
    return r ? c.json(r) : fail(c, 404, 'not_found')
  })

  app.post('/live-runs/:id/ack', bodyLimit({ maxSize: 8 * 1024, onError: c => fail(c, 413, 'body_too_large') }), async c => {
    if (!deps.live) return liveMissing(c)
    let note: string | undefined
    const text = await c.req.text()
    if (text.trim()) {
      try {
        const b = JSON.parse(text) as { note?: unknown }
        if (b && typeof b.note === 'string') note = b.note
      } catch {
        return fail(c, 400, 'invalid_json')
      }
    }
    const r = await deps.live.ack(c.req.param('id'), note)
    if (r.kind === 'not_found') return fail(c, 404, 'not_found')
    if (r.kind === 'invalid_state') return fail(c, 409, 'not_needs_attention', { message: `Live run is ${r.run.status}; only a run that needs attention can be acknowledged.` })
    return c.json(r.run)
  })

  // Read-only account data: GET only, cached in AccountService, nothing that can send an order.
  for (const kind of ACCOUNT_KINDS) {
    app.get(`/account/${kind}`, async c => {
      if (!deps.account) return fail(c, 503, 'account_unavailable', { message: 'Dhan credentials are not set on the server.' })
      try {
        return c.json(await deps.account.get(kind as AccountKind))
      } catch (e) {
        const message = redact(String((e as Error)?.message ?? e))
        if (!(e instanceof DhanError)) {
          log(`[api] GET /account/${kind} failed: ${message}`)
          return fail(c, 502, 'dhan_bad_response', { message: 'Dhan answered in an unexpected shape.' })
        }
        if (e.kind === 'auth') return fail(c, 502, 'dhan_auth', { kind: e.kind, code: e.code, message: 'Dhan refused the credentials (expired or invalid access token).' })
        if (e.kind === 'rate_limit') return fail(c, 429, 'dhan_rate_limit', { kind: e.kind, code: e.code, message: 'Dhan rate limit reached; try again shortly.' })
        if (['network', 'timeout', 'server', 'unavailable'].includes(e.kind)) {
          return fail(c, 503, 'dhan_unavailable', { kind: e.kind, code: e.code, message })
        }
        return fail(c, 502, 'dhan_error', { kind: e.kind, code: e.code, message })
      }
    })
  }

  app.notFound(c => fail(c, 404, 'not_found'))

  app.onError((e, c) => {
    const message = redact(String(e?.message ?? e))
    if (e instanceof DhanError) return fail(c, 502, 'dhan_error', { kind: e.kind, code: e.code, message })
    log(`[api] ${c.req.method} ${c.req.path} failed: ${message}`)
    return fail(c, 500, 'internal_error')
  })

  return app
}
