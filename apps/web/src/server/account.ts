/** Display logic for "Your Dhan account" (pure, tested). */
import type { AccountAnswer, AccountKind, AccountOrder, ApiResult } from './api'

export const ACCOUNT_REFRESH_MS = 10_000

export const ACCOUNT_EMPTY: Record<AccountKind, string> = {
  funds: 'No fund details returned.',
  orders: 'No orders today.',
  trades: 'No trades today.',
  positions: 'No open positions.',
}
export const ACCOUNT_TITLE: Record<AccountKind, string> = {
  funds: 'Available funds', orders: "Today's orders", trades: "Today's trades", positions: 'Open positions',
}

export type Tone = 'good' | 'bad' | 'warn' | 'neutral'
/** Dhan order statuses (TRANSIT, PENDING, PART_TRADED, TRADED, REJECTED, CANCELLED, EXPIRED) as a tone, so a rejection stands out. */
export function orderTone(status: string | null): Tone {
  switch ((status ?? '').toUpperCase()) {
    case 'TRADED': return 'good'
    case 'REJECTED': return 'bad'
    case 'CANCELLED': case 'EXPIRED': return 'warn'
    default: return 'neutral'
  }
}
/** "PART_TRADED" -> "Part traded". */
export const statusLabel = (s: string | null) => (s ? s.charAt(0).toUpperCase() + s.slice(1).toLowerCase().replace(/_/g, ' ') : 'Unknown')

/** Orders newest first (Dhan's times are "YYYY-MM-DD HH:MM:SS", so text order is time order). */
export const ordersNewestFirst = (orders: AccountOrder[]) => [...orders].sort((a, b) => (b.time ?? '').localeCompare(a.time ?? ''))

/** One section's state: the last good answer is kept while a refresh fails, so nothing jumps. */
export type Slot<K extends AccountKind> = {
  answer: AccountAnswer<K> | null
  error: string | null
  loading: boolean
}
export const emptySlot = <K extends AccountKind>(): Slot<K> => ({ answer: null, error: null, loading: true })

export function nextSlot<K extends AccountKind>(prev: Slot<K>, r: ApiResult<AccountAnswer<K>>): Slot<K> {
  if (r.ok) return { answer: r.data, error: null, loading: false }
  return { answer: prev.answer, error: r.message, loading: false }
}

/** "Dhan GET /v2/orders · updated 10:20:05 IST": where the data came from and when Dhan answered. */
export const sourceLine = (a: { source: string; fetchedAt: number }, clock: (t: number) => string) => `${a.source} · updated ${clock(a.fetchedAt)} IST`
