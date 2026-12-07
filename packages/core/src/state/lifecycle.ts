/**
 * Strategy lifecycle:
 *   draft -> paper_running -> paper_complete -> live <-> paused   (paper first)
 *   draft -> live <-> paused                                      (go live directly, real orders)
 * A strategy is never on paper and live at once: going live is refused
 * during a paper run, and a paper run only starts from a draft.
 * transition() is pure and returns the strategy unchanged (with a reason)
 * when an action isn't allowed, so the UI can explain why.
 */
import { closeOutPosition, createPaperRun, isRunComplete, requiredDays, stopPaperRun } from '../engine/paper'
import type { MarketFeed } from '../engine/feed'
import type { PaperRun } from '../engine/types'
import type { Instrument } from '../data/instruments'
import { specHash } from './strategy'
import type { Strategy } from './strategy'
import { errorsOf, validateSpec } from './strategyValidate'
import { REAL_TRADING } from './features'

export type LifecycleAction =
  | { type: 'start_paper' }
  | { type: 'stop_paper' }
  /** Engine-only: the paper run reached its target. */
  | { type: 'paper_completed' }
  | { type: 'activate' }
  /** Go live with real orders straight from a draft, skipping the paper run. */
  | { type: 'go_live' }
  | { type: 'pause' }
  | { type: 'resume' }
  | { type: 'edit' }

export type LifecycleContext = {
  now: number
  instruments: Instrument[]
  /** Issues an Algo-ID on activation. */
  newAlgoId: () => string
  /** Prices an open position that a pause or an edit closes. */
  feed: MarketFeed
  /** For go_live: a broker is connected. */
  brokerReady?: boolean
  /** For go_live: overrides REAL_TRADING (tests). */
  realTrading?: boolean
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

export type GoLiveOptions = {
  /** A broker is connected (not disconnected). */
  brokerReady: boolean
  /** Real order placement exists (the backend). Defaults to REAL_TRADING. */
  realTrading?: boolean
}

/**
 * Whether a strategy can go live directly, skipping the paper run. The
 * strategy-specific reasons come first, so the user sees what they can fix;
 * the missing backend is reported last.
 */
export function canGoLive(s: Strategy, instruments: Instrument[], opts: GoLiveOptions): { ok: boolean; reason: string } {
  if (s.status === 'live' || s.status === 'paused') return { ok: false, reason: 'Already live.' }
  if (s.status === 'paper_running') {
    return { ok: false, reason: 'Stop the paper run first: a strategy can\'t run on paper and live at the same time.' }
  }
  if (s.status !== 'draft') return { ok: false, reason: 'Only a draft can go live directly. This one has a completed paper run: activate it instead.' }
  const errors = errorsOf(validateSpec(s.spec, instruments))
  if (errors.length) return { ok: false, reason: `Fix ${errors.length === 1 ? 'the error' : `${errors.length} errors`} first: ${errors[0].message}` }
  if (!opts.brokerReady) return { ok: false, reason: 'Connect a broker first.' }
  if (!(opts.realTrading ?? REAL_TRADING)) {
    return { ok: false, reason: 'Real trading arrives with the backend and broker integration. Until then, use a paper run.' }
  }
  return { ok: true, reason: '' }
}

/** True when the latest paper run completed and tested exactly the current spec. */
export function hasVerifiedPaperRun(s: Strategy): boolean {
  const p = s.paper
  return !!p && p.mode === 'paper' && p.status === 'complete' && isRunComplete(p) && p.specHash === specHash(s.spec)
}

/**
 * Repairs a loaded strategy whose status its runs don't support (hand-edited
 * or older data): nothing is live, paused or paper-complete without a
 * completed paper run of its current spec. Returns the same object when the
 * status is consistent.
 */
export function reconcileStatus(s: Strategy): Strategy {
  const hash = specHash(s.spec)
  switch (s.status) {
    case 'live':
    case 'paused': {
      const l = s.live
      // Live needs a verified paper run, unless it went live directly (real orders).
      const vetted = s.liveSource === 'direct' || hasVerifiedPaperRun(s)
      const ok = vetted && !!s.algoId && !!l && l.mode === 'live' && l.status === 'running' && l.specHash === hash
      return ok ? s : { ...s, status: 'draft', live: l ? stopPaperRun(l) : null, algoId: null, liveSource: undefined }
    }
    case 'paper_complete':
      return hasVerifiedPaperRun(s) ? s : { ...s, status: 'draft' }
    case 'paper_running': {
      const p = s.paper
      const ok = !!p && p.mode === 'paper' && p.status === 'running' && p.specHash === hash
      return ok ? s : { ...s, status: 'draft', paper: null }
    }
    case 'draft':
      // A draft never has a run in progress.
      if (s.paper?.status === 'running') return { ...s, paper: null }
      if (s.live?.status === 'running') return { ...s, live: stopPaperRun(s.live) }
      if (s.liveSource !== undefined) return { ...s, liveSource: undefined }
      return s
  }
}

export function transition(s: Strategy, action: LifecycleAction, ctx: LifecycleContext): TransitionResult {
  const no = (reason: string): TransitionResult => ({ strategy: s, ok: false, reason })
  const yes = (patch: Partial<Strategy>): TransitionResult =>
    ({ strategy: { ...s, ...patch, updatedAt: ctx.now }, ok: true, reason: '' })
  /** A live run with any open position closed at the current price first. */
  const flat = (run: PaperRun | null, why: string) =>
    run && run.position ? closeOutPosition(run, s.spec, ctx.feed, ctx.now, 'manual_exit', `${why}: closed at`) : run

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
        liveSource: 'paper',
      })
    }
    case 'go_live': {
      const c = canGoLive(s, ctx.instruments, { brokerReady: ctx.brokerReady ?? false, realTrading: ctx.realTrading })
      if (!c.ok) return no(c.reason)
      // No paper run: any earlier one is dropped, so nothing suggests it was tested.
      // Order placement itself belongs to the backend; this records the live state.
      return yes({
        status: 'live',
        algoId: ctx.newAlgoId(),
        paper: null,
        live: createPaperRun(specHash(s.spec), ctx.now, { mode: 'live' }),
        liveSource: 'direct',
      })
    }
    case 'pause':
      if (s.status !== 'live') return no('Only a live strategy can be paused.')
      // An open position is closed at the current price before pausing.
      return yes({ status: 'paused', live: flat(s.live, 'Strategy paused') })
    case 'resume':
      if (s.status !== 'paused' || !s.live) return no('Only a paused strategy can be resumed.')
      // No catch-up for the paused period, and no position carried over: the run continues flat from now.
      return yes({ status: 'live', live: { ...s.live, position: null, cursor: Math.max(s.live.cursor, ctx.now) } })
    case 'edit':
      if (s.status === 'live') {
        // Going back to draft closes any position and ends the live run; the paper run is kept for re-activation.
        const live = flat(s.live, 'Strategy edited')
        return yes({ status: 'draft', live: live ? stopPaperRun(live) : null, liveSource: undefined })
      }
      if (s.status === 'paper_complete') return yes({ status: 'draft' })
      return no(s.status === 'draft' ? 'Already editable.' : 'Stop or finish the run before editing.')
  }
}
