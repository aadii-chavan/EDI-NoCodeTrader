/**
 * What a "Run live" start sends. Pure and tested.
 *
 *   - "Enter when conditions match" (default): the strategy as it is; the
 *     server arms the run and buys 1 share only when its conditions match
 *     on real completed bars.
 *   - "Enter now (test only)": an immediate entry of 1 share; the
 *     strategy's symbol and exits are used, its conditions are not.
 *   - Server in dry-run mode: the start carries no confirm field; the run is DRY.
 *   - Real sends enabled: the user must type the exact phrase; only then is
 *     it sent, as typed. It is never filled in or stored by the app.
 */
import { INSTRUMENTS, errorsOf, validateSpec } from '@nct/core'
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

const setPct = (p: number | null | undefined): p is number => typeof p === 'number' && Number.isFinite(p) && p > 0

export const NO_EXIT_REASON =
  'Set a take profit or a stop loss (section 4, Exits) first: a live run must know when to sell, besides the 15:10 IST square-off.'

export type LiveEntry = 'conditions' | 'now'

/** "Enter when conditions match" needs conditions; a strategy without them can only enter now. */
export const entryChoices = (spec: StrategySpec): LiveEntry[] =>
  spec.entryMode === 'condition' && spec.conditions.length > 0 ? ['conditions', 'now'] : ['now']

/**
 * Why this strategy can't run live, or null: it must buy, have an exit %,
 * and be valid (which includes every stock being a supported one).
 */
export function liveIneligible(spec: StrategySpec, entry: LiveEntry = entryChoices(spec)[0]): string | null {
  if (spec.action.side !== 'BUY') return 'Live runs only buy. Switch the action to BUY.'
  if (!setPct(spec.exits.takeProfitPct) && !setPct(spec.exits.stopLossPct)) return NO_EXIT_REASON
  const errors = errorsOf(validateSpec(entry === 'now' ? liveSpecOf(spec, 'now') : spec, INSTRUMENTS))
  if (errors.length) return `Fix the strategy first: ${errors[0].message}`
  if (entry === 'conditions' && !entryChoices(spec).includes('conditions')) return 'This strategy has no conditions: choose Enter now.'
  return null
}

/** Shown before a start, not blocking: slow timeframes are checked rarely. */
export function liveWarnings(spec: StrategySpec, entry: LiveEntry): string[] {
  if (entry !== 'conditions') return []
  return spec.conditions.some(c => c.timeframe === '1D')
    ? ['Daily conditions are checked once per completed daily bar: once a day, at 09:16 IST, on the previous session\'s bar. If that check does not match, the run ends without buying at 15:00 IST.']
    : []
}

/**
 * The exits a live run of `spec` uses, in words, listing only the ones set:
 * "take profit at +0.3% or stop loss at −0.5%". Null when neither is set
 * (a start is then refused).
 */
export function exitsText(spec: StrategySpec): string | null {
  const parts: string[] = []
  if (setPct(spec.exits.takeProfitPct)) parts.push(`take profit at +${spec.exits.takeProfitPct}%`)
  if (setPct(spec.exits.stopLossPct)) parts.push(`stop loss at −${spec.exits.stopLossPct}%`)
  return parts.length ? parts.join(' or ') : null
}

/** The spec a live run uses: the strategy itself, or for "Enter now" an immediate entry without conditions. */
export function liveSpecOf(spec: StrategySpec, entry: LiveEntry): StrategySpec {
  return entry === 'now' ? { ...spec, entryMode: 'immediate', conditions: [] } : spec
}

export type LiveStartPlan =
  | { ok: true; mode: 'DRY' | 'REAL'; spec: StrategySpec; confirm: string | undefined }
  | { ok: false; reason: string }

export function planLiveStart(spec: StrategySpec, mode: ModeInfo | null, typed: string, entry: LiveEntry = entryChoices(spec)[0]): LiveStartPlan {
  if (!mode) return { ok: false, reason: 'The server is offline.' }
  const bad = liveIneligible(spec, entry)
  if (bad) return { ok: false, reason: bad }
  if (liveRunMode(mode) === 'DRY') return { ok: true, mode: 'DRY', spec: liveSpecOf(spec, entry), confirm: undefined }
  if (typed !== CONFIRM_PHRASE) return { ok: false, reason: `Real sends are enabled: type ${CONFIRM_PHRASE} exactly to start.` }
  return { ok: true, mode: 'REAL', spec: liveSpecOf(spec, entry), confirm: typed }
}

/**
 * DEMO_MODE only: typing the confirm phrase starts the run at once (no button
 * press). The plan, or null: not a demo server, not the exact phrase, or the
 * plan itself refuses. A real server never auto-starts: there the button is
 * the deliberate act that sends a real order.
 */
export function demoAutoStart(spec: StrategySpec, mode: ModeInfo | null, value: string, entry: LiveEntry = entryChoices(spec)[0]): Extract<LiveStartPlan, { ok: true }> | null {
  if (!mode?.demo?.on || mode.orders.target !== 'demo' || value.trim() !== CONFIRM_PHRASE) return null
  const p = planLiveStart(spec, mode, CONFIRM_PHRASE, entry)
  return p.ok ? p : null
}
