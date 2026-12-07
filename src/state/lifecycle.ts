/**
 * Strategy lifecycle: draft -> paper_running -> paper_complete -> live <-> paused.
 * transition() is pure and returns the strategy unchanged (with a reason)
 * when an action isn't allowed, so the UI can explain why.
 */
import { createPaperRun, isRunComplete, requiredDays, stopPaperRun } from '../engine/paper'
import type { Instrument } from '../data/instruments'
import { specHash } from './strategy'
import type { Strategy } from './strategy'
import { errorsOf, validateSpec } from './strategyValidate'

export type LifecycleAction =
  | { type: 'start_paper' }
  | { type: 'stop_paper' }
  /** Engine-only: the paper run reached its target. */
  | { type: 'paper_completed' }
  | { type: 'activate' }
  | { type: 'pause' }
  | { type: 'resume' }
  | { type: 'edit' }

export type LifecycleContext = {
  now: number
  instruments: Instrument[]
  /** Issues an Algo-ID on activation. */
  newAlgoId: () => string
}

export type TransitionResult = { strategy: Strategy; ok: boolean; reason: string }

/** Spec edits are refused while a strategy is running in any form. */
export function isLocked(s: Strategy): boolean {
  return s.status === 'paper_running' || s.status === 'live' || s.status === 'paused'
}

export function canStartPaper(s: Strategy, instruments: Instrument[]): { ok: boolean; reason: string } {
  if (s.status !== 'draft') return { ok: false, reason: 'Only drafts can start a paper run.' }
  const errors = errorsOf(validateSpec(s.spec, instruments))
  if (errors.length) return { ok: false, reason: `Fix ${errors.length === 1 ? 'the error' : `${errors.length} errors`} first: ${errors[0].message}` }
  return { ok: true, reason: '' }
}

export function canActivate(s: Strategy, instruments: Instrument[]): { ok: boolean; reason: string } {
  if (s.status === 'live' || s.status === 'paused') return { ok: false, reason: 'Already active.' }
  if (s.status === 'paper_running') return { ok: false, reason: 'Wait for the paper run to finish.' }
  const p = s.paper
  if (!p || p.status !== 'complete') return { ok: false, reason: 'Complete a paper run of this exact strategy first.' }
  if (p.specHash !== specHash(s.spec)) return { ok: false, reason: 'The strategy changed since its paper run. Run it again, or restore the tested version.' }
  if (p.tradingDaysCompleted < requiredDays(p) || !isRunComplete(p)) return { ok: false, reason: `The paper run needs ${requiredDays(p)} trading days.` }
  const errors = errorsOf(validateSpec(s.spec, instruments))
  if (errors.length) return { ok: false, reason: errors[0].message }
  return { ok: true, reason: '' }
}

export function transition(s: Strategy, action: LifecycleAction, ctx: LifecycleContext): TransitionResult {
  const no = (reason: string): TransitionResult => ({ strategy: s, ok: false, reason })
  const yes = (patch: Partial<Strategy>): TransitionResult =>
    ({ strategy: { ...s, ...patch, updatedAt: ctx.now }, ok: true, reason: '' })

  switch (action.type) {
    case 'start_paper': {
      const c = canStartPaper(s, ctx.instruments)
      if (!c.ok) return no(c.reason)
      return yes({ status: 'paper_running', paper: createPaperRun(specHash(s.spec), ctx.now) })
    }
    case 'stop_paper':
      if (s.status !== 'paper_running') return no('No paper run in progress.')
      // Stopping discards the run.
      return yes({ status: 'draft', paper: null })
    case 'paper_completed':
      if (s.status !== 'paper_running' || !s.paper || !isRunComplete(s.paper)) return no('The paper run has not finished.')
      return yes({ status: 'paper_complete', paper: { ...s.paper, status: 'complete' } })
    case 'activate': {
      const c = canActivate(s, ctx.instruments)
      if (!c.ok) return no(c.reason)
      return yes({
        status: 'live',
        algoId: ctx.newAlgoId(),
        live: createPaperRun(specHash(s.spec), ctx.now, { mode: 'live' }),
      })
    }
    case 'pause':
      if (s.status !== 'live') return no('Only a live strategy can be paused.')
      return yes({ status: 'paused' })
    case 'resume':
      if (s.status !== 'paused' || !s.live) return no('Only a paused strategy can be resumed.')
      // No catch-up for the paused period: the run continues from now.
      return yes({ status: 'live', live: { ...s.live, cursor: Math.max(s.live.cursor, ctx.now) } })
    case 'edit':
      if (s.status === 'live') {
        // Going back to draft ends the live run; the paper run is kept for re-activation.
        return yes({ status: 'draft', live: s.live ? stopPaperRun(s.live) : null })
      }
      if (s.status === 'paper_complete') return yes({ status: 'draft' })
      return no(s.status === 'draft' ? 'Already editable.' : 'Stop or finish the run before editing.')
  }
}
