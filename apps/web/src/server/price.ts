/**
 * The strategy symbol's price from the server: the live quote while the
 * market is open, otherwise "market closed" with the last daily close.
 */
import type { ApiResult, Bars, Quote } from './api'

export const QUOTE_OPEN_MS = 10_000
export const QUOTE_CLOSED_MS = 60_000

export type PriceView =
  | { kind: 'live'; symbol: string; price: number; at: number | null }
  | { kind: 'closed'; symbol: string; lastClose: number | null; closeAt: number | null; note: string | null }
  | { kind: 'unavailable'; symbol: string; message: string }

/** `bars` is the 1-day bars answer, fetched only when the market is closed. */
export function priceView(symbol: string, quote: ApiResult<Quote>, bars: ApiResult<Bars> | null): PriceView {
  if (!quote.ok) return { kind: 'unavailable', symbol, message: quote.message }
  const q = quote.data
  if (q.marketOpen) {
    return q.price === null
      ? { kind: 'unavailable', symbol: q.symbol, message: 'The market is open but the server has no price yet.' }
      : { kind: 'live', symbol: q.symbol, price: q.price, at: q.at ?? null }
  }
  if (!bars) return { kind: 'closed', symbol: q.symbol, lastClose: null, closeAt: null, note: null }
  if (!bars.ok) return { kind: 'closed', symbol: q.symbol, lastClose: null, closeAt: null, note: `Last close unavailable: ${bars.message}` }
  const last = bars.data.bars.at(-1)
  return last
    ? { kind: 'closed', symbol: q.symbol, lastClose: last.c, closeAt: last.t, note: null }
    : { kind: 'closed', symbol: q.symbol, lastClose: null, closeAt: null, note: 'No daily bars from the server.' }
}

/** Refresh often while open (a live price), rarely while closed (to notice the open). */
export const priceRefreshMs = (v: PriceView | null) => (v?.kind === 'live' ? QUOTE_OPEN_MS : QUOTE_CLOSED_MS)
