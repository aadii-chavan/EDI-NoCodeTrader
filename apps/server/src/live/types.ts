/**
 * Live run state. Saved to the JSON store on every transition.
 */
import type { StrategySpec } from '@nct/core'
import type { DhanEnv, ModeLabel } from '../config'

/** Timings and limits of the live runner. */
export const LIVE = {
  /** Entry limit = last price × (1 + this), floored to the tick: never more than 0.1% above. */
  entryBuffer: 0.001,
  /** Exit limit = last price × (1 − this), ceiled to the tick: never more than 0.1% below. */
  exitBuffer: 0.001,
  orderPollMs: 2_000,
  pricePollMs: 5_000,
  fillTimeoutMs: 60_000,
  /** Square-off time, minutes after IST midnight (15:10), inside the 09:15–15:15 order window. */
  squareOffMin: 15 * 60 + 10,
  /** Exit orders per run before giving up: the first and one re-placement. */
  maxExitAttempts: 2,
} as const

export type LiveStatus =
  | 'entering' //        entry order placed (or about to be), waiting for the fill
  | 'holding' //         1 share held, watching target / stop / square-off
  | 'exiting' //         exit order placed, waiting for the fill
  | 'closed' //          entered and exited
  | 'entry_not_filled' // entry not filled in time (or refused by the exchange) and cancelled
  | 'entry_rejected' //  entry blocked by a guard (kill switch, hours, band, value, ...) or refused
  | 'stopped' //         stopped by request before any position
  | 'needs_attention' // a person must check the Dhan app: see `message`; blocks new runs until acknowledged
  | 'acknowledged' //    was needs_attention; a person checked and acknowledged it (POST /live-runs/:id/ack)

export const ACTIVE: readonly LiveStatus[] = ['entering', 'holding', 'exiting']
export const isActive = (s: LiveStatus) => ACTIVE.includes(s)

export type ExitReason = 'target' | 'stop' | 'squareoff' | 'manual_stop'

export type LiveOrderRef = {
  correlationId: string
  side: 'BUY' | 'SELL'
  limit: number
  placedAt: number
  /** OrderManager's outcome: sent, dry_run, ... */
  outcome: string
  status: string
  fillPrice: number | null
  filledAt: number | null
}

export type LiveRun = {
  id: string
  createdAt: number
  updatedAt: number
  spec: StrategySpec
  specHash: string
  symbol: string
  /** Where orders go (DHAN_ENV). */
  target: DhanEnv
  /** REAL sends orders through OrderManager; DRY sends nothing and simulates fills at the last price. */
  mode: 'REAL' | 'DRY'
  label: ModeLabel
  status: LiveStatus
  /** Why the run is in its status, in words; always set for needs_attention. */
  message: string | null
  /** Never more than 1, never negative. */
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
}

/** SIMULATED for the sandbox, LIVE for real sends to live, LIVE DATA for a dry run on live data. */
export const runLabel = (target: DhanEnv, mode: 'REAL' | 'DRY'): ModeLabel =>
  target === 'sandbox' ? 'SIMULATED' : mode === 'REAL' ? 'LIVE' : 'LIVE DATA'
