/**
 * Typed Dhan errors. Codes and meanings come from the DhanHQ v2 Annexure
 * (docs.dhanhq.co/api/v2/annexure: "Trading API Error", "Data API Error") and
 * the Rate Limits page ("RL001"). Three error body shapes are understood:
 *
 *   documented:      {"errorType": "...", "errorCode": "DH-901", "errorMessage": "..."}
 *   rate limit:      {"status": "failure", "errorType": "RATE_LIMIT_ERROR", "errorCode": "RL001", "errorMessage": "..."}
 *   seen on a live data call (not in the docs):
 *                    {"data": {"806": "Data APIs not Subscribed"}, "status": "failed"}
 *
 * Messages never include request headers, so they never carry the token;
 * callers still pass them through redact() before logging.
 */

export type DhanErrorKind =
  | 'not_subscribed' // 806, DH-902
  | 'auth' //           807, 808, 809, 810, DH-901, HTTP 401/403
  | 'rate_limit' //     805, DH-904, RL001, HTTP 429
  | 'bad_request' //    804, 811-814, DH-903, DH-905, DH-906, HTTP 400/404/422
  | 'no_data' //        DH-907: "incorrect parameters or no data present"
  | 'server' //         800, DH-908, DH-909, HTTP 5xx
  | 'network' //        fetch failed
  | 'timeout' //        no response in time
  | 'unavailable' //    endpoint not offered in this environment (e.g. LTP in the sandbox)
  | 'unknown'

export class DhanError extends Error {
  readonly kind: DhanErrorKind
  readonly code: string | null
  readonly status: number | null
  readonly endpoint: string
  constructor(kind: DhanErrorKind, message: string, opts: { code?: string | null; status?: number | null; endpoint: string }) {
    super(message)
    this.name = 'DhanError'
    this.kind = kind
    this.code = opts.code ?? null
    this.status = opts.status ?? null
    this.endpoint = opts.endpoint
  }
  /** Worth retrying after a pause. Auth, subscription and request errors never are. */
  get retryable(): boolean {
    return this.kind === 'rate_limit' || this.kind === 'server' || this.kind === 'network' || this.kind === 'timeout'
  }
}

export class DhanNotSubscribedError extends DhanError {}
export class DhanAuthError extends DhanError {}
export class DhanRateLimitError extends DhanError {}
export class DhanBadRequestError extends DhanError {}

const CODE_KIND: Record<string, DhanErrorKind> = {
  // Data API errors
  '800': 'server', '804': 'bad_request', '805': 'rate_limit', '806': 'not_subscribed',
  '807': 'auth', '808': 'auth', '809': 'auth', '810': 'auth',
  '811': 'bad_request', '812': 'bad_request', '813': 'bad_request', '814': 'bad_request',
  // Trading API errors
  'DH-901': 'auth', 'DH-902': 'not_subscribed', 'DH-903': 'bad_request', 'DH-904': 'rate_limit',
  'DH-905': 'bad_request', 'DH-906': 'bad_request', 'DH-907': 'no_data', 'DH-908': 'server',
  'DH-909': 'server', 'DH-910': 'unknown',
  // Rate limits page
  'RL001': 'rate_limit',
}

/** Annexure descriptions, used when the response carries a code without a message. */
export const CODE_TEXT: Record<string, string> = {
  '800': 'Internal Server Error',
  '804': 'Requested number of instruments exceeds limit',
  '805': 'Too many requests or connections — further requests may result in blocking',
  '806': 'Data APIs not subscribed',
  '807': 'Access token is expired',
  '808': 'Authentication Failed — Client ID or Access Token invalid',
  '809': 'Access token is invalid',
  '810': 'Client ID is invalid',
  '811': 'Invalid Expiry Date',
  '812': 'Invalid Date Format',
  '813': 'Invalid SecurityId',
  '814': 'Invalid Request',
  'DH-901': 'Client ID or user generated access token is invalid or expired',
  'DH-902': 'User has not subscribed to Data APIs or does not have access to Trading APIs',
  'DH-904': 'Too many requests — try throttling API calls',
  'DH-905': 'Missing required fields, bad values for parameters etc.',
  'DH-907': 'Unable to fetch data due to incorrect parameters or no data present',
  'DH-908': 'Server was not able to process request',
  'DH-909': 'API was unable to communicate with backend system',
}

function kindForStatus(status: number): DhanErrorKind | null {
  if (status === 401 || status === 403) return 'auth'
  if (status === 429) return 'rate_limit'
  if (status === 400 || status === 404 || status === 422) return 'bad_request'
  if (status >= 500) return 'server'
  return null
}

export function makeError(kind: DhanErrorKind, message: string, opts: { code?: string | null; status?: number | null; endpoint: string }): DhanError {
  switch (kind) {
    case 'not_subscribed': return new DhanNotSubscribedError(kind, message, opts)
    case 'auth': return new DhanAuthError(kind, message, opts)
    case 'rate_limit': return new DhanRateLimitError(kind, message, opts)
    case 'bad_request': return new DhanBadRequestError(kind, message, opts)
    default: return new DhanError(kind, message, opts)
  }
}

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)

/** The error code and message in a response body, in any of the three shapes, or null. */
export function errorInBody(body: unknown): { code: string | null; message: string } | null {
  if (!isObj(body)) return null
  if (typeof body.errorCode === 'string' || typeof body.errorType === 'string' || typeof body.errorMessage === 'string') {
    const code = typeof body.errorCode === 'string' && body.errorCode ? body.errorCode : null
    const message = typeof body.errorMessage === 'string' && body.errorMessage ? body.errorMessage : (code && CODE_TEXT[code]) || String(body.errorType ?? 'error')
    return { code, message }
  }
  if (body.status === 'failed' || body.status === 'failure') {
    // {"data": {"806": "Data APIs not Subscribed"}, "status": "failed"}
    if (isObj(body.data)) {
      const [code, text] = Object.entries(body.data)[0] ?? []
      if (code) return { code, message: typeof text === 'string' && text ? text : CODE_TEXT[code] ?? 'request failed' }
    }
    return { code: null, message: 'request failed' }
  }
  return null
}

/**
 * The typed error for a response, or null if it succeeded. The body is
 * checked even on HTTP 200, since a failed status can arrive with 200.
 */
export function errorForResponse(status: number, body: unknown, endpoint: string): DhanError | null {
  const found = errorInBody(body)
  if (!found && status >= 200 && status < 300) return null
  const code = found?.code ?? null
  const kind = (code && CODE_KIND[code]) || kindForStatus(status) || 'unknown'
  const message = `Dhan ${endpoint}: ${code ? `${code} ` : ''}${found?.message ?? `HTTP ${status}`} (HTTP ${status})`
  return makeError(kind, message, { code, status, endpoint })
}
