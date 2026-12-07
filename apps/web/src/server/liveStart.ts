/**
 * What a "Run live" start sends. Pure and tested.
 *
 *   - A live run buys 1 share at once ("immediate" entry): the strategy's
 *     symbol and take-profit / stop-loss are used; its conditions are not.
 *   - Server in dry-run mode: the start carries no confirm field; the run is DRY.
 *   - Real sends enabled: the user must type the exact phrase; only then is
 *     it sent, as typed. It is never filled in or stored by the app.
 */
import type { StrategySpec } from '@nct/core'
import type { ModeInfo } from './api'
import { liveRunMode } from './mode'

export const CONFIRM_PHRASE = 'PLACE_REAL_ORDER'

/** Shown before a start: the server's order guards (apps/server/src/orders/guards.ts) and live runner limits. */
export const LIVE_LIMITS = [
  '1 share per run, BUY only (never short)',
  'Order value cap ₹2,000',
  'LIMIT orders only, within 0.1% of the last price and 10% of the market',
  'Orders only 09:15–15:15 IST on trading days; square-off at 15:10 IST',
  'One live run at a time; the kill switch blocks new entries',
] as const

/** Why this strategy can't run live, or null. */
export function liveIneligible(spec: StrategySpec): string | null {
  if (spec.action.side !== 'BUY') return 'Live runs only buy. Switch the action to BUY.'
  return null
}

/** The spec a live run uses: immediate entry, no conditions; symbol and exits from the strategy. */
export function liveSpecOf(spec: StrategySpec): StrategySpec {
  return { ...spec, entryMode: 'immediate', conditions: [] }
}

export type LiveStartPlan =
  | { ok: true; mode: 'DRY' | 'REAL'; spec: StrategySpec; confirm: string | undefined }
  | { ok: false; reason: string }

export function planLiveStart(spec: StrategySpec, mode: ModeInfo | null, typed: string): LiveStartPlan {
  if (!mode) return { ok: false, reason: 'The server is offline.' }
  const bad = liveIneligible(spec)
  if (bad) return { ok: false, reason: bad }
  if (liveRunMode(mode) === 'DRY') return { ok: true, mode: 'DRY', spec: liveSpecOf(spec), confirm: undefined }
  if (typed !== CONFIRM_PHRASE) return { ok: false, reason: `Real sends are enabled: type ${CONFIRM_PHRASE} exactly to start.` }
  return { ok: true, mode: 'REAL', spec: liveSpecOf(spec), confirm: typed }
}
