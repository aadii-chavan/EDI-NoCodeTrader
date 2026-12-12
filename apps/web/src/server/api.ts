/**
 * Typed client for the NoCodeTrader API (apps/server), reached through the
 * dev proxy at /api (see serverProxy.ts). The browser never holds the API
 * token: the proxy adds it.
 *
 * Every call resolves (never throws) to { ok: true, data } or
 * { ok: false, kind, ... }. kind 'offline' covers a refused connection, the
 * proxy's 502 server_offline, a timeout, and a non-JSON answer (a static
 * build with no proxy), so callers can fall back to simulated data.
 */
import type { ChainStatus, LedgerEntry, PaperReport, Strategy, StrategySpec } from '@nct/core'

/* ── response shapes (mirroring apps/server/src/api/app.ts) ── */

export type ModeLabel = 'SIMULATED' | 'LIVE DATA' | 'LIVE'
export type OrderTarget = 'sandbox' | 'live' | 'demo'

/** DEMO_MODE (apps/server/src/demo): the offline demo's replay clock and settings. */
export type DemoInfo = {
  on: true
  /** DEMO_CLEAN_UI: recording mode. Hides the demo banner and floating badge; UI only. */
  cleanUi?: boolean
  seed: string
  date: string
  clock: { now: number; speed: number; paused: boolean; dateKey: string; startDay: number; mode: string }
  killSwitch: boolean
  broker: string
  marketData: string
  symbols: { symbol: string; listed: boolean }[]
}

export type ModeInfo = {
  env: OrderTarget
  dryRun: boolean
  label: ModeLabel
  /** credentials names the env variables (never values); realSends describes the rule in words. */
  orders: { target: OrderTarget; url: string; credentials: string; realSends: string }
  /** Present only when the server runs with DEMO_MODE=true (offline, simulated broker). */
  demo?: DemoInfo
}

/** GET /audit (DEMO_MODE): the server's hash-chained ledger of live-run decisions. */
export type ServerLedger = { source: string; entries: LedgerEntry[]; status: ChainStatus }
/** GET /demo/strategy-stats: per sample strategy, a backtest on the simulated data and today's price path (apps/server/src/demo/strategyStats.ts). */
export type DemoStrategyStats = {
  id: string
  symbol: string
  backtest: { sessions: number; from: number; to: number; trades: number; winRate: number; netPnl: number; maxDrawdown: number; signals: number }
  today: { dateKey: string; open: boolean; last: number | null; prevClose: number | null; changePct: number | null; spark: number[]; at: number }
}
export type DemoStatsAnswer = { at: number; sessions: number; strategies: DemoStrategyStats[] }
export type DemoRunRow = { id: string; status: LiveStatus; symbol: string; createdAt: number; updatedAt: number }

export type Quote = { symbol: string; price: number | null; marketOpen: boolean; at?: number }

export type Bar = { t: number; o: number; h: number; l: number; c: number; v: number }
export type BarsTf = '1m' | '5m' | '15m' | '1h' | '1d'
export type Bars = { symbol: string; tf: string; at: number; bars: Bar[] }

export type StockHit = {
  /** What a strategy uses: core's spelling for a supported stock ("HDFC BANK"), else the NSE symbol. */
  symbol: string
  tradingSymbol: string
  name: string
  securityId: number
  tick: number | null
  /** Only stocks core lists can be traded by the engine and the order guards. */
  supported: boolean
  reason: string | null
}
export type StockSearch = { query: string; total: number; results: StockHit[] }

export type RunStatus = 'queued' | 'running' | 'complete' | 'failed'
export type RunSummary = {
  runStatus: string
  window: { start: number; end: number; sessions: number[] }
  report: PaperReport
  lastClose: { symbol: string; price: number; at: number } | null
  trades: number
  events: number
}
export type RunInfo = {
  id: string
  status: RunStatus
  createdAt: number
  startedAt: number | null
  finishedAt: number | null
  specHash: string
  error: string | null
  summary: RunSummary | null
}

export type LiveStatus =
  | 'armed' | 'entering' | 'holding' | 'exiting' | 'closed' | 'entry_not_filled' | 'entry_rejected'
  | 'stopped' | 'no_signal' | 'needs_attention' | 'acknowledged'

/** One armed check (apps/server/src/live/armed.ts LiveCheck). */
export type LiveCheckSide = { label: string; value: number | null }
export type LiveCheck = {
  at: number
  boundary: number
  barTime: number | null
  join: 'AND' | 'OR'
  conditions: { text: string; pass: boolean; left: LiveCheckSide; right: LiveCheckSide; timeframe: string; barTime: number | null; lagBars: number | null }[]
  matched: boolean
  outcome: 'no_match' | 'match' | 'stale' | 'outside_window' | 'after_cutoff'
}
export type ExitReason = 'target' | 'stop' | 'squareoff' | 'manual_stop'
export type LiveOrderRef = {
  correlationId: string
  side: 'BUY' | 'SELL'
  limit: number
  placedAt: number
  outcome: string
  status: string
  fillPrice: number | null
  filledAt: number | null
}
export type LiveRun = {
  id: string
  createdAt: number
  updatedAt: number
  symbol: string
  target: OrderTarget
  mode: 'REAL' | 'DRY'
  label: ModeLabel
  status: LiveStatus
  message: string | null
  position: { qty: number; entryPrice: number | null; entryAt: number | null }
  targetPrice: number | null
  stopPrice: number | null
  lastPrice: number | null
  lastPriceAt: number | null
  entry: LiveOrderRef | null
  exits: LiveOrderRef[]
  exitReason: ExitReason | null
  exitPrice: number | null
  stopRequested: boolean
  history: { at: number; event: string }[]
  /** Absent on runs from before conditional entry (they were immediate). */
  entryMode?: 'condition' | 'immediate'
  nextCheckAt?: number | null
  checks?: LiveCheck[]
}
/** Read-only Dhan account data (apps/server/src/account/service.ts). */
export type AccountKind = 'funds' | 'orders' | 'trades' | 'positions'
export type Funds = { availableBalance: number | null; sodLimit: number | null; utilizedAmount: number | null; withdrawableBalance: number | null; collateralAmount: number | null }
export type AccountOrder = {
  orderId: string | null; correlationId: string | null; status: string | null; side: string | null; symbol: string | null
  quantity: number | null; filledQty: number | null; price: number | null; averagePrice: number | null
  orderType: string | null; productType: string | null; time: string | null; reason: string | null
}
export type AccountTrade = { orderId: string | null; tradeId: string | null; side: string | null; symbol: string | null; quantity: number | null; price: number | null; time: string | null }
export type AccountPosition = {
  symbol: string | null; positionType: string | null; productType: string | null; netQty: number | null
  buyAvg: number | null; sellAvg: number | null; realizedProfit: number | null; unrealizedProfit: number | null; open: boolean
}
export type AccountData = { funds: Funds; orders: AccountOrder[]; trades: AccountTrade[]; positions: AccountPosition[] }
export type AccountAnswer<K extends AccountKind> = { kind: K; source: string; fetchedAt: number; cached: boolean; data: AccountData[K] }

export type LiveStarted = { id: string; status: LiveStatus; mode: 'REAL' | 'DRY'; target: OrderTarget; label: ModeLabel }

/* ── results ── */

export type ApiFailure = {
  ok: false
  /** offline: no server; unauthorized: the proxy's token is missing or wrong; http: any other error answer. */
  kind: 'offline' | 'unauthorized' | 'http'
  status: number
  /** The server's error code (e.g. live_run_active), or the kind. */
  error: string
  /** Something a person can read. */
  message: string
  /** The whole error body, for callers that need more (e.g. the run id of a 409). */
  body: Record<string, unknown> | null
}
export type ApiResult<T> = { ok: true; status: number; data: T } | ApiFailure

export type ApiOptions = {
  /** Defaults to the global fetch. */
  fetch?: typeof fetch
  /** Defaults to /api (the dev proxy). */
  base?: string
  timeoutMs?: number
}

export const API_BASE = '/api'
const TIMEOUT_MS = 8_000

const offline = (message: string, status = 0): ApiFailure => ({ ok: false, kind: 'offline', status, error: 'server_offline', message, body: null })

export function createApi(o: ApiOptions = {}) {
  const base = (o.base ?? API_BASE).replace(/\/+$/, '')
  const timeoutMs = o.timeoutMs ?? TIMEOUT_MS
  const doFetch = o.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a))
  const seg = (s: string) => encodeURIComponent(s)

  async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<ApiResult<T>> {
    const ctl = new AbortController()
    const timer = setTimeout(() => ctl.abort(), timeoutMs)
    let res: Response
    try {
      res = await doFetch(`${base}${path}`, {
        method,
        headers: body === undefined ? { accept: 'application/json' } : { accept: 'application/json', 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: ctl.signal,
        credentials: 'omit',
      })
    } catch {
      return offline(ctl.signal.aborted ? `The server did not answer within ${timeoutMs / 1000} s.` : 'The server is not reachable.')
    } finally {
      clearTimeout(timer)
    }
    let json: unknown
    try {
      json = await res.json()
    } catch {
      // A static host (no proxy) answers HTML: treat it as no server at all.
      return offline('No API server behind /api.', res.status)
    }
    if (res.ok) return { ok: true, status: res.status, data: json as T }
    const b = (json && typeof json === 'object' ? json : {}) as Record<string, unknown>
    const error = typeof b.error === 'string' ? b.error : `http_${res.status}`
    if (error === 'server_offline' || res.status === 502 || res.status === 504) return offline('The server is not reachable.', res.status)
    if (res.status === 401) {
      return { ok: false, kind: 'unauthorized', status: 401, error, message: 'The server refused the API token. Set NCT_API_TOKEN for the web dev server to the server\'s token.', body: b }
    }
    return { ok: false, kind: 'http', status: res.status, error, message: messageOf(b, error), body: b }
  }

  return {
    mode: () => call<ModeInfo>('GET', '/mode'),
    quote: (symbol: string) => call<Quote>('GET', `/quote/${seg(symbol)}`),
    bars: (symbol: string, tf: BarsTf = '1d', count = 1) => call<Bars>('GET', `/bars/${seg(symbol)}?tf=${tf}&count=${count}`),
    searchStocks: (q: string, limit = 20) => call<StockSearch>('GET', `/instruments/search?q=${encodeURIComponent(q)}&limit=${limit}`),
    startRun: (spec: StrategySpec) => call<{ id: string }>('POST', '/runs', spec),
    getRun: (id: string) => call<RunInfo>('GET', `/runs/${seg(id)}`),
    /** confirm is sent only when given; leave it out for a dry run. */
    startLiveRun: (spec: StrategySpec, confirm?: string) =>
      call<LiveStarted>('POST', '/live-runs', confirm === undefined ? { spec } : { spec, confirm }),
    getLiveRun: (id: string) => call<LiveRun>('GET', `/live-runs/${seg(id)}`),
    stopLiveRun: (id: string) => call<LiveRun>('POST', `/live-runs/${seg(id)}/stop`),
    account: <K extends AccountKind>(kind: K) => call<AccountAnswer<K>>('GET', `/account/${kind}`),
    ackLiveRun: (id: string, note?: string) => call<LiveRun>('POST', `/live-runs/${seg(id)}/ack`, note ? { note } : {}),
    /* DEMO_MODE only (404 elsewhere). */
    audit: () => call<ServerLedger>('GET', '/audit'),
    demoLiveRuns: () => call<{ runs: DemoRunRow[] }>('GET', '/demo/live-runs'),
    demoStrategies: () => call<{ strategies: Strategy[] }>('GET', '/demo/strategies'),
    demoStrategyStats: () => call<DemoStatsAnswer>('GET', '/demo/strategy-stats'),
    demoClock: (o: { speed?: number; paused?: boolean }) => call<DemoInfo>('POST', '/demo/clock', o),
    demoKill: (on: boolean) => call<{ killSwitch: boolean }>('POST', '/demo/kill', { on }),
  }
}

export type Api = ReturnType<typeof createApi>

/** A readable message from an error body: message, then errors[] / issues[], then the code. */
function messageOf(b: Record<string, unknown>, error: string): string {
  if (typeof b.message === 'string' && b.message) return b.message
  const list = Array.isArray(b.errors) ? b.errors : Array.isArray(b.issues) ? b.issues : null
  if (list?.length) {
    return list.map(x => (typeof x === 'string' ? x : x && typeof x === 'object' && 'message' in x ? String((x as { message: unknown }).message) : '')).filter(Boolean).join(' ')
  }
  return error.replace(/_/g, ' ')
}
