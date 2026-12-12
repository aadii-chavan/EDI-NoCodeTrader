/**
 * A small typed client for the DhanHQ v2 endpoints NoCodeTrader uses.
 * Market data has typed methods here. Order endpoints go only through
 * orderRequest(), whose only caller is DhanBroker; OrderManager is the only
 * code that holds a broker.
 *
 *   POST /marketfeed/ltp     docs.dhanhq.co/api/v2/market-quote/get-ltp
 *   POST /charts/intraday    docs.dhanhq.co/api/v2/historical-data/get-intraday-historical
 *   POST /charts/historical  docs.dhanhq.co/api/v2/historical-data/get-daily-historical
 *
 * Every request carries `access-token` and `client-id` (the LTP page shows
 * both; the historical pages show only access-token, and a live call with
 * both worked). Requests go through a per-category RateQueue, time out, and
 * are retried with exponential backoff on rate-limit, 5xx, network and
 * timeout errors. Auth, subscription and bad-request errors are not retried.
 */
import type { Credentials, DhanEnv } from '../config'
import { demoModeOn, redact } from '../config'
import { DhanError, errorForResponse, makeError } from './errors'
import type { DhanErrorKind } from './errors'
import {
  ACCOUNT_MIN_INTERVAL_MS, DATA_DAILY_LIMIT, DATA_MIN_INTERVAL_MS, ORDER_DAILY_LIMIT, ORDER_MIN_INTERVAL_MS, QUOTE_MIN_INTERVAL_MS, RateQueue,
  realSleep,
} from './rateQueue'
import type { Sleep } from './rateQueue'

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>

/** The read-only account endpoints (docs.dhanhq.co: Funds, Orders → Order Book / Trade Book, Portfolio → Positions). */
export const ACCOUNT_PATHS = ['/fundlimit', '/orders', '/trades', '/positions'] as const
export type AccountPath = (typeof ACCOUNT_PATHS)[number]

/** Exchange segments (Annexure → Exchange Segment). Only NSE_EQ is used so far. */
export type ExchangeSegment = 'NSE_EQ' | 'NSE_FNO' | 'BSE_EQ' | 'BSE_FNO' | 'MCX_COMM' | 'IDX_I'

/** The columnar candle response of both chart endpoints: parallel arrays, one entry per candle. */
export type ColumnarCandles = {
  open: unknown
  high: unknown
  low: unknown
  close: unknown
  volume: unknown
  timestamp: unknown
  open_interest?: unknown
}

export type IntradayRequest = {
  securityId: string
  exchangeSegment: ExchangeSegment
  instrument: 'EQUITY'
  /** Documented values: 1, 5, 15, 25, 60 (minutes), sent as a string. */
  interval: '1' | '5' | '15' | '25' | '60'
  /** YYYY-MM-DD. */
  fromDate: string
  toDate: string
}

export type DailyRequest = Omit<IntradayRequest, 'interval'>

export type ClientOptions = {
  env: DhanEnv
  baseUrl: string
  credentials: Credentials
  fetch?: FetchLike
  timeoutMs?: number
  /** Retries after the first attempt. */
  retries?: number
  backoffMs?: number
  sleep?: Sleep
  now?: () => number
  onWarn?: (msg: string) => void
}

const MAX_BACKOFF_MS = 8000

export class DhanClient {
  readonly env: DhanEnv
  private readonly baseUrl: string
  private readonly creds: Credentials
  private readonly doFetch: FetchLike
  private readonly timeoutMs: number
  private readonly retries: number
  private readonly backoffMs: number
  private readonly sleep: Sleep
  private readonly onWarn: (msg: string) => void
  readonly dataQueue: RateQueue
  readonly quoteQueue: RateQueue
  readonly orderQueue: RateQueue
  readonly accountQueue: RateQueue

  constructor(o: ClientOptions) {
    // Fail closed: with DEMO_MODE on nothing may reach Dhan, so no client is ever built.
    if (demoModeOn(process.env)) throw new Error('DEMO_MODE is on: refusing to construct a DhanClient (no broker network calls in demo mode).')
    this.env = o.env
    this.baseUrl = o.baseUrl.replace(/\/+$/, '')
    this.creds = o.credentials
    this.doFetch = o.fetch ?? ((url, init) => fetch(url, init))
    this.timeoutMs = o.timeoutMs ?? 10_000
    this.retries = o.retries ?? 3
    this.backoffMs = o.backoffMs ?? 500
    this.sleep = o.sleep ?? realSleep
    this.onWarn = o.onWarn ?? (() => undefined)
    const q = { now: o.now, sleep: this.sleep, onWarn: (m: string) => this.warn(m) }
    this.dataQueue = new RateQueue('Data APIs', DATA_MIN_INTERVAL_MS, { ...q, dailyLimit: DATA_DAILY_LIMIT })
    this.quoteQueue = new RateQueue('Market Quote', QUOTE_MIN_INTERVAL_MS, q)
    this.orderQueue = new RateQueue('Order APIs', ORDER_MIN_INTERVAL_MS, { ...q, dailyLimit: ORDER_DAILY_LIMIT })
    this.accountQueue = new RateQueue('Account reads', ACCOUNT_MIN_INTERVAL_MS, q)
  }

  /**
   * Last traded prices, keyed by security ID. The LTP endpoint is not
   * sandbox-enabled (docs: Sandbox → sandbox-enabled endpoints), so in the
   * sandbox this throws an 'unavailable' error without calling Dhan.
   */
  async ltp(segment: ExchangeSegment, securityIds: number[]): Promise<Map<number, number>> {
    const endpoint = 'POST /marketfeed/ltp'
    if (this.env === 'sandbox') {
      throw makeError('unavailable', `Dhan ${endpoint}: not available in the sandbox (only sandbox-enabled endpoints are)`, { endpoint })
    }
    if (securityIds.length === 0) return new Map()
    if (securityIds.length > 1000) throw makeError('bad_request', `Dhan ${endpoint}: at most 1,000 instruments per request`, { endpoint })
    const body = await this.request(this.quoteQueue, '/marketfeed/ltp', { [segment]: securityIds })
    const data = (body as { data?: Record<string, Record<string, { last_price?: unknown }>> }).data?.[segment]
    if (!data || typeof data !== 'object') throw makeError('unknown', `Dhan ${endpoint}: response has no data.${segment}`, { endpoint })
    const out = new Map<number, number>()
    for (const [id, v] of Object.entries(data)) {
      const p = v?.last_price
      if (typeof p === 'number' && Number.isFinite(p) && p > 0) out.set(Number(id), p)
    }
    return out
  }

  /** Intraday candles (columnar). Docs: at most 90 days per request; the last 5 years are available. */
  intraday(req: IntradayRequest): Promise<ColumnarCandles> {
    return this.request(this.dataQueue, '/charts/intraday', req) as Promise<ColumnarCandles>
  }

  /** Daily candles (columnar). Docs: toDate is non-inclusive; data goes back to the scrip's inception. */
  historical(req: DailyRequest): Promise<ColumnarCandles> {
    // expiryCode and oi as in the documented sample request.
    return this.request(this.dataQueue, '/charts/historical', { ...req, expiryCode: 0, oi: 'false' }) as Promise<ColumnarCandles>
  }

  /**
   * An order endpoint call, on the Order APIs rate queue. `retryKinds` lists
   * the error kinds worth retrying; pass [] for anything that could place an
   * order twice (a timed-out POST /orders may still have been accepted).
   */
  orderRequest(method: 'GET' | 'POST' | 'DELETE', path: string, payload: unknown, retryKinds: readonly DhanErrorKind[]): Promise<unknown> {
    return this.request(this.orderQueue, path, payload, { method, retryKinds })
  }

  /**
   * Read-only account data: GET of one of ACCOUNT_PATHS only (fund limit,
   * order book, trade book, positions), on its own rate queue. Nothing here
   * can place, modify or cancel an order.
   */
  accountRead(path: AccountPath): Promise<unknown> {
    if (!ACCOUNT_PATHS.includes(path)) throw makeError('bad_request', `Not an account read: ${String(path)}`, { endpoint: `GET ${String(path)}` })
    return this.request(this.accountQueue, path, undefined, { method: 'GET' })
  }

  /** `text` with the access token and client id replaced (for anything returned or logged). */
  redactSecrets(text: string): string {
    return this.redact(text)
  }

  /** Full URL of a path, for logging what would be sent. */
  urlFor(path: string): string {
    return this.baseUrl + path
  }

  private warn(msg: string) {
    this.onWarn(this.redact(msg))
  }

  private redact(text: string): string {
    return redact(text, [this.creds.accessToken, this.creds.clientId])
  }

  private async request(
    queue: RateQueue, path: string, payload: unknown,
    opts: { method?: 'GET' | 'POST' | 'DELETE'; retryKinds?: readonly DhanErrorKind[] } = {},
  ): Promise<unknown> {
    const method = opts.method ?? 'POST'
    const endpoint = `${method} ${path}`
    let attempt = 0
    for (;;) {
      try {
        return await queue.run(() => this.once(method, path, endpoint, payload))
      } catch (e) {
        const err = this.toDhanError(e, endpoint)
        const retry = opts.retryKinds ? opts.retryKinds.includes(err.kind) : err.retryable
        if (!retry || attempt >= this.retries) throw err
        // RL001 says "retry after 1 second": never back off less than that on a rate limit.
        const base = this.backoffMs * 2 ** attempt
        const wait = Math.min(MAX_BACKOFF_MS, err.kind === 'rate_limit' ? Math.max(1000, base) : base)
        this.warn(`${err.message}; retry ${attempt + 1} of ${this.retries} in ${wait} ms`)
        attempt += 1
        await this.sleep(wait)
      }
    }
  }

  private async once(method: string, path: string, endpoint: string, payload: unknown): Promise<unknown> {
    const res = await this.doFetch(this.baseUrl + path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'access-token': this.creds.accessToken,
        'client-id': this.creds.clientId,
      },
      body: payload === undefined ? undefined : JSON.stringify(payload),
      signal: AbortSignal.timeout(this.timeoutMs),
    })
    const text = await res.text()
    let body: unknown = null
    try {
      body = text ? JSON.parse(text) : null
    } catch {
      // Not JSON: judged by the HTTP status alone below.
    }
    const err = errorForResponse(res.status, body, endpoint)
    if (err) throw err
    if (body === null) throw makeError('unknown', `Dhan ${endpoint}: response was not JSON (HTTP ${res.status})`, { status: res.status, endpoint })
    return body
  }

  /** Any thrown value as a redacted DhanError. */
  private toDhanError(e: unknown, endpoint: string): DhanError {
    if (e instanceof DhanError) {
      const msg = this.redact(e.message)
      return msg === e.message ? e : makeError(e.kind, msg, { code: e.code, status: e.status, endpoint: e.endpoint })
    }
    const name = (e as { name?: string })?.name
    const text = this.redact(String((e as Error)?.message ?? e))
    if (name === 'TimeoutError' || name === 'AbortError') {
      return makeError('timeout', `Dhan ${endpoint}: no response within ${this.timeoutMs} ms`, { endpoint })
    }
    return makeError('network', `Dhan ${endpoint}: network error (${text})`, { endpoint })
  }
}
