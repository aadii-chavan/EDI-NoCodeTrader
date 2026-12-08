/**
 * The price strip (pure, tested): last price, day change against the
 * previous session's close, and today's 1-minute closes for a sparkline.
 * Closed: the last close, its date, and that session's minutes.
 */
import { istDayStart } from '@nct/core'
import type { ApiResult, Bar, Bars, Quote } from './api'

/** A whole session of 1-minute bars (09:15 to 15:30). */
export const SESSION_MINUTES = 375
export const STRIP_OPEN_MS = 10_000
export const STRIP_CLOSED_MS = 60_000

export type StripView =
  | {
    kind: 'ok'
    symbol: string
    open: boolean
    /** Live price while open; the last close while closed. */
    price: number
    /** When `price` is from: quote time while open, the session's start while closed. */
    at: number | null
    change: number | null
    changePct: number | null
    /** Closes of the session the strip shows, oldest first. */
    spark: number[]
  }
  | { kind: 'unavailable'; symbol: string; open: boolean | null; message: string }

/** Bars of the latest IST day in `bars`. */
export function lastSession(bars: Bar[]): Bar[] {
  const last = bars.at(-1)
  if (!last) return []
  const day = istDayStart(last.t)
  return bars.filter(b => istDayStart(b.t) === day)
}

export function stripView(symbol: string, quote: ApiResult<Quote>, daily: ApiResult<Bars> | null, minutes: ApiResult<Bars> | null, now: number): StripView {
  if (!quote.ok) return { kind: 'unavailable', symbol, open: null, message: quote.message }
  const q = quote.data
  const days = daily?.ok ? daily.data.bars : []
  const mins = minutes?.ok ? minutes.data.bars : []
  const today = istDayStart(now)
  if (q.marketOpen) {
    if (q.price === null) return { kind: 'unavailable', symbol: q.symbol, open: true, message: 'The market is open but the server has no price yet.' }
    const prev = [...days].reverse().find(b => istDayStart(b.t) < today)?.c ?? null
    const todayMins = mins.filter(b => istDayStart(b.t) === today).map(b => b.c)
    return { kind: 'ok', symbol: q.symbol, open: true, price: q.price, at: q.at ?? null, ...change(q.price, prev), spark: [...todayMins, q.price] }
  }
  const last = days.at(-1)
  if (!last) {
    const why = daily && !daily.ok ? daily.message : 'No daily bars from the server.'
    return { kind: 'unavailable', symbol: q.symbol, open: false, message: `Market closed. Last close unavailable: ${why}` }
  }
  const prev = days.at(-2)?.c ?? null
  const session = lastSession(mins).filter(b => istDayStart(b.t) === istDayStart(last.t)).map(b => b.c)
  return { kind: 'ok', symbol: q.symbol, open: false, price: last.c, at: last.t, ...change(last.c, prev), spark: session }
}

function change(price: number, prev: number | null) {
  if (prev === null || prev <= 0) return { change: null, changePct: null }
  return { change: price - prev, changePct: ((price - prev) / prev) * 100 }
}

/** An SVG polyline `points` string for `values` in a w×h box (2 px inset); empty with fewer than 2 values. */
export function sparkPoints(values: number[], w: number, h: number): string {
  if (values.length < 2) return ''
  const lo = Math.min(...values)
  const hi = Math.max(...values)
  const span = hi - lo || 1
  const pad = 2
  return values
    .map((v, i) => {
      const x = pad + (i / (values.length - 1)) * (w - 2 * pad)
      const y = hi === lo ? h / 2 : pad + (1 - (v - lo) / span) * (h - 2 * pad)
      return `${round(x)},${round(y)}`
    })
    .join(' ')
}
const round = (n: number) => Math.round(n * 10) / 10
