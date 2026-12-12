/**
 * Polling state for server runs, as pure reducers: a paper run on real data
 * (POST /runs, GET /runs/:id) and a live run (POST /live-runs, GET
 * /live-runs/:id every 2 s). The hooks only feed them results and ask
 * whether to poll again.
 */
import type { ApiFailure, ApiResult, LiveRun, LiveStatus, RunInfo } from './api'

/** Consecutive failed polls before giving up on a paper run. */
export const MAX_POLL_FAILURES = 10
export const RUN_POLL_MS = 2_000
export const LIVE_POLL_MS = 2_000

/* ── paper run on real data ── */

export type RunPoll =
  | { phase: 'idle' }
  | { phase: 'starting' }
  | { phase: 'polling'; id: string; info: RunInfo | null; failures: number; note: string | null }
  | { phase: 'complete'; id: string; info: RunInfo }
  | { phase: 'failed'; id: string | null; message: string }

export type RunEvent =
  | { type: 'start' }
  | { type: 'started'; result: ApiResult<{ id: string }> }
  | { type: 'polled'; result: ApiResult<RunInfo> }
  | { type: 'reset' }

export const RUN_IDLE: RunPoll = { phase: 'idle' }

export function runPoll(s: RunPoll, e: RunEvent): RunPoll {
  switch (e.type) {
    case 'reset':
      return RUN_IDLE
    case 'start':
      return s.phase === 'starting' || s.phase === 'polling' ? s : { phase: 'starting' }
    case 'started':
      if (s.phase !== 'starting') return s
      return e.result.ok
        ? { phase: 'polling', id: e.result.data.id, info: null, failures: 0, note: null }
        : { phase: 'failed', id: null, message: e.result.message }
    case 'polled': {
      if (s.phase !== 'polling') return s
      const r = e.result
      if (!r.ok) {
        if (r.kind === 'http' && r.status === 404) return { phase: 'failed', id: s.id, message: 'The server no longer knows this run (was it restarted with a different cache?).' }
        const failures = s.failures + 1
        return failures >= MAX_POLL_FAILURES
          ? { phase: 'failed', id: s.id, message: `Lost touch with the server: ${r.message}` }
          : { ...s, failures, note: r.message }
      }
      const info = r.data
      if (info.status === 'complete' && info.summary) return { phase: 'complete', id: s.id, info }
      if (info.status === 'failed') return { phase: 'failed', id: s.id, message: info.error ?? 'The run failed on the server.' }
      return { ...s, info, failures: 0, note: null }
    }
  }
}

export const runPollsAgain = (s: RunPoll) => s.phase === 'polling'

export function runPollText(s: RunPoll): string {
  switch (s.phase) {
    case 'idle': return ''
    case 'starting': return 'Sending the strategy to the server…'
    case 'polling': {
      const st = s.info?.status ?? 'queued'
      const base = st === 'running' ? 'Running on the last sessions of real market data…' : 'Queued on the server…'
      return s.note ? `${base} (${s.note} Retrying.)` : base
    }
    case 'complete': return 'Paper run on real data complete.'
    case 'failed': return `Paper run on real data failed: ${s.message}`
  }
}

/* ── live run ── */

export const ACTIVE_LIVE: readonly LiveStatus[] = ['armed', 'entering', 'holding', 'exiting']
export const isLiveActive = (s: LiveStatus) => ACTIVE_LIVE.includes(s)
/** Stop is offered while armed (ends with nothing sent), entering or holding; exiting is already selling. */
export const liveStoppable = (s: LiveStatus) => s === 'armed' || s === 'entering' || s === 'holding'

export type LivePoll = {
  id: string | null
  run: LiveRun | null
  /** A request in flight that the user started (start, stop, ack): buttons wait. */
  busy: 'start' | 'stop' | 'ack' | null
  /** The last error to show (a refused start, a failed poll, ...). */
  error: string | null
  failures: number
}

export type LiveEvent =
  | { type: 'resume'; id: string }
  | { type: 'request'; busy: 'start' | 'stop' | 'ack' }
  | { type: 'started'; result: ApiResult<{ id: string }> }
  | { type: 'polled'; result: ApiResult<LiveRun> }
  /** The answer to stop or ack: the run's new state. */
  | { type: 'acted'; result: ApiResult<LiveRun> }
  | { type: 'clear' }

export const LIVE_IDLE: LivePoll = { id: null, run: null, busy: null, error: null, failures: 0 }

const failureText = (r: ApiFailure) => (r.kind === 'http' ? r.message : `${r.message}`)

export function livePoll(s: LivePoll, e: LiveEvent): LivePoll {
  switch (e.type) {
    case 'clear':
      return LIVE_IDLE
    case 'resume':
      return { ...LIVE_IDLE, id: e.id }
    case 'request':
      return s.busy ? s : { ...s, busy: e.busy, error: null }
    case 'started': {
      if (s.busy !== 'start') return s
      const r = e.result
      if (!r.ok) {
        // A 409 names the run that blocks: follow it, so its banner (and Acknowledge) shows.
        const blocking = r.status === 409 && typeof r.body?.id === 'string' ? r.body.id : null
        return blocking && blocking !== s.id
          ? { ...LIVE_IDLE, id: blocking, error: failureText(r) }
          : { ...s, busy: null, error: failureText(r) }
      }
      return { ...LIVE_IDLE, id: r.data.id }
    }
    case 'polled': {
      if (!s.id) return s
      const r = e.result
      if (!r.ok) {
        if (r.kind === 'http' && r.status === 404) return { ...LIVE_IDLE, error: 'The server does not know this live run any more.' }
        return { ...s, failures: s.failures + 1, error: `Could not refresh the live run: ${r.message}` }
      }
      if (r.data.id !== s.id) return s
      return { ...s, run: r.data, failures: 0, error: s.busy ? s.error : null }
    }
    case 'acted': {
      const r = e.result
      if (!r.ok) return { ...s, busy: null, error: failureText(r) }
      return { ...s, busy: null, run: r.data.id === s.id ? r.data : s.run, error: null }
    }
  }
}

/** Poll while a run is tracked and not finished (or not loaded yet). needs_attention is final until acknowledged. */
export const livePollsAgain = (s: LivePoll) => s.id !== null && (s.run === null || isLiveActive(s.run.status))

export const needsAttention = (s: LivePoll) => s.run?.status === 'needs_attention'

/** A run is tracked and in progress (or still loading). */
export const liveInProgress = (s: LivePoll) => !!s.id && (!s.run || isLiveActive(s.run.status))

/** A new start is blocked: a run is in progress or needs attention. */
export const liveBlocked = (s: LivePoll) => liveInProgress(s) || needsAttention(s)

export const STAGE_TEXT: Record<LiveStatus, string> = {
  armed: 'Armed: checking your conditions at every bar close; nothing bought yet',
  entering: 'Entering: BUY order working',
  holding: 'Holding 1 share: watching target, stop and 15:10 square-off',
  exiting: 'Exiting: SELL order working',
  closed: 'Closed',
  entry_not_filled: 'Entry not filled (cancelled)',
  entry_rejected: 'Entry refused (nothing bought)',
  stopped: 'Stopped before buying',
  no_signal: 'No signal by the 15:00 IST cutoff (nothing bought)',
  needs_attention: 'Needs attention',
  acknowledged: 'Acknowledged',
}

export const EXIT_TEXT: Record<string, string> = {
  target: 'Target reached', stop: 'Stop loss hit', squareoff: '15:10 IST square-off', manual_stop: 'Stopped by you',
}

/**
 * DEMO_MODE: which run the Live Monitor should follow, given the server's
 * runs (newest first): the newest one, when it is newer than the run shown
 * (runs started by demo:showcase or another tab included). null: keep the
 * current one.
 */
export function demoFollow(runs: readonly { id: string; createdAt: number }[], current: { id: string | null; createdAt: number | null }): string | null {
  const newest = runs[0]
  if (!newest || newest.id === current.id) return null
  if (current.id === null || current.createdAt === null) return newest.id
  return newest.createdAt > current.createdAt ? newest.id : null
}
