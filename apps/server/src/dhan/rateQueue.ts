/**
 * Serialises requests and spaces their starts at least `minIntervalMs`
 * apart. One queue per Dhan rate-limit category (docs.dhanhq.co Rate Limits):
 *   Data APIs (historical charts): 5 req/sec, 100,000 per day
 *   Market Quote (LTP/OHLC/Quote):  1 req/sec, up to 1,000 instruments per request
 *   Order APIs:                     10 req/sec, 7,000 per day
 * Requests run one at a time, so a slow response also delays the next start.
 */
export type Sleep = (ms: number) => Promise<void>
export const realSleep: Sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

export type RateQueueOptions = { dailyLimit?: number; now?: () => number; sleep?: Sleep; onWarn?: (msg: string) => void }

export class RateQueue {
  private tail: Promise<unknown> = Promise.resolve()
  private lastStart = -Infinity
  private day = ''
  private countToday = 0

  readonly name: string
  private readonly minIntervalMs: number
  private readonly opts: RateQueueOptions

  constructor(name: string, minIntervalMs: number, opts: RateQueueOptions = {}) {
    this.name = name
    this.minIntervalMs = minIntervalMs
    this.opts = opts
  }

  /** Requests started today (UTC day), for the daily limit. */
  get startedToday(): number {
    return this.countToday
  }

  run<T>(task: () => Promise<T>): Promise<T> {
    const now = this.opts.now ?? Date.now
    const sleep = this.opts.sleep ?? realSleep
    const next = this.tail.then(async () => {
      const wait = this.lastStart + this.minIntervalMs - now()
      if (wait > 0) await sleep(wait)
      this.lastStart = now()
      this.count(new Date(this.lastStart).toISOString().slice(0, 10))
      return task()
    })
    // Keep the chain alive after a failure; the caller still sees the rejection.
    this.tail = next.catch(() => undefined)
    return next
  }

  private count(day: string) {
    if (day !== this.day) {
      this.day = day
      this.countToday = 0
    }
    this.countToday += 1
    const limit = this.opts.dailyLimit
    if (limit && this.countToday === Math.floor(limit * 0.9)) {
      this.opts.onWarn?.(`${this.name}: ${this.countToday} requests today, 90% of the documented daily limit of ${limit}`)
    }
  }
}

/** Documented limits, with a small margin so clock jitter can't push us over. */
export const DATA_MIN_INTERVAL_MS = 220 // 5 req/sec
export const QUOTE_MIN_INTERVAL_MS = 1050 // 1 req/sec
export const DATA_DAILY_LIMIT = 100_000
export const ORDER_MIN_INTERVAL_MS = 110 // 10 req/sec
export const ORDER_DAILY_LIMIT = 7_000
/**
 * Account reads (fund limit, order book, trade book, positions). Dhan's docs do not say which
 * category these count under, so they get their own queue at 2 req/sec, well under every
 * category's per-second limit, and never share the order queue's daily budget.
 */
export const ACCOUNT_MIN_INTERVAL_MS = 500
