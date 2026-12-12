/**
 * Live run state. Saved to the JSON store on every transition.
 */
import type { StrategySpec } from '@nct/core'
import type { ModeLabel, OrderTargetName } from '../config'
import type { LiveCheck } from './armed'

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
  | 'armed' //           waiting for the strategy's conditions to match on real bars (no order yet)
  | 'entering' //        entry order placed (or about to be), waiting for the fill
  | 'holding' //         1 share held, watching target / stop / square-off
  | 'exiting' //         exit order placed, waiting for the fill
  | 'closed' //          entered and exited
  | 'entry_not_filled' // entry not filled in time (or refused by the exchange) and cancelled
  | 'entry_rejected' //  entry blocked by a guard (kill switch, hours, band, value, ...) or refused
  | 'stopped' //         stopped by request before any position
  | 'no_signal' //       armed until the 15:00 IST entry cutoff (or the day ended) without a match; nothing bought
  | 'needs_attention' // a person must check the Dhan app: see `message`; blocks new runs until acknowledged
  | 'acknowledged' //    was needs_attention; a person checked and acknowledged it (POST /live-runs/:id/ack)

export const ACTIVE: readonly LiveStatus[] = ['armed', 'entering', 'holding', 'exiting']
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
  target: OrderTargetName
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
  /**
   * 'condition': armed until the strategy's conditions match, then the entry.
   * 'immediate': the entry at once (an explicit test choice). Absent on runs
   * saved before conditional entry existed: those were immediate.
   */
  entryMode?: 'condition' | 'immediate'
  /** Armed only: the IST day it is armed for, the next check time, the event latch and the checks (newest last). */
  armedDay?: number
  nextCheckAt?: number | null
  seenEventBars?: (number | null)[]
  checks?: LiveCheck[]
}

/** SIMULATED for the sandbox and the demo's simulated broker, LIVE for real sends to live, LIVE DATA for a dry run on live data. */
export const runLabel = (target: OrderTargetName, mode: 'REAL' | 'DRY'): ModeLabel =>
  target === 'sandbox' || target === 'demo' ? 'SIMULATED' : mode === 'REAL' ? 'LIVE' : 'LIVE DATA'
