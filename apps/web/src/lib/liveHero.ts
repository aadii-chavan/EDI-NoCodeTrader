/**
 * The live run hero (pure, tested): the stage as a stepper (Armed, Entry,
 * Holding, Exit, Closed) and where the price sits between stop and target.
 */
import type { LiveRun } from '../server/api'

export const STEPS = ['Armed', 'Entry', 'Holding', 'Exit', 'Closed'] as const
export type StepState = 'done' | 'current' | 'todo' | 'skipped' | 'ended' | 'attention'
export type Step = { label: (typeof STEPS)[number]; state: StepState }

type RunLike = Pick<LiveRun, 'status' | 'entryMode' | 'position' | 'entry' | 'exits'>

/** Index of the stage the run reached (or is at). */
function reached(r: RunLike): number {
  switch (r.status) {
    case 'armed': return 0
    case 'entering': case 'entry_not_filled': case 'entry_rejected': return 1
    case 'holding': return 2
    case 'exiting': return 3
    case 'closed': return 4
    case 'no_signal': return 0
    case 'stopped': return r.entry ? 1 : r.entryMode === 'condition' ? 0 : 1
    case 'needs_attention': case 'acknowledged':
      return r.exits.length ? 3 : r.position.qty > 0 ? 2 : r.entry ? 1 : r.entryMode === 'condition' ? 0 : 1
  }
}

export function stageSteps(r: RunLike): Step[] {
  const at = reached(r)
  const ended = ['no_signal', 'stopped', 'entry_not_filled', 'entry_rejected'].includes(r.status)
  const attention = r.status === 'needs_attention' || r.status === 'acknowledged'
  return STEPS.map((label, i) => {
    // Runs started with "Enter now" (or from before conditional entry) were never armed.
    if (i === 0 && r.entryMode !== 'condition') return { label, state: 'skipped' }
    if (r.status === 'closed') return { label, state: 'done' }
    if (i < at) return { label, state: 'done' }
    if (i === at) return { label, state: ended ? 'ended' : attention ? 'attention' : 'current' }
    return { label, state: 'todo' }
  })
}

export type PriceBar = {
  stop: number
  target: number
  /** 0 = at the stop, 1 = at the target; clamped. */
  pricePos: number
  /** The fill price on the same scale, when known. */
  entryPos: number | null
  price: number
  beyond: 'stop' | 'target' | null
}

/** Null unless the run has both a stop and a target and a price to place between them. */
export function priceBar(r: Pick<LiveRun, 'stopPrice' | 'targetPrice' | 'lastPrice' | 'position'>): PriceBar | null {
  const { stopPrice: stop, targetPrice: target, lastPrice: price } = r
  if (stop === null || target === null || price === null || !(target > stop)) return null
  const pos = (p: number) => Math.min(1, Math.max(0, (p - stop) / (target - stop)))
  return {
    stop, target, price, pricePos: pos(price),
    entryPos: r.position.entryPrice === null ? null : pos(r.position.entryPrice),
    beyond: price <= stop ? 'stop' : price >= target ? 'target' : null,
  }
}
