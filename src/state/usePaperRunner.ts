/**
 * Drives running paper runs and live strategies. Every RUNNER_MS the clock
 * advances (wall-clock time, or sped up with the dev-only ?paperSpeed=N) and
 * each running strategy's run is stepped by the pure engine. Paused
 * strategies are not stepped, and the engine itself emits nothing while the
 * market is closed. Runs advance only while the app is open: time the app
 * was closed is recorded as a gap, never back-filled.
 */
import { useEffect, useRef } from 'react'
import type { Dispatch, SetStateAction } from 'react'
import { INSTRUMENTS } from '../data/instruments'
import { SESSION_FIXTURE } from '../engine/compliance'
import { FixtureFeed } from '../engine/feed'
import type { MarketFeed } from '../engine/feed'
import { applyGap, missesMarketTime, stepPaperRun } from '../engine/paper'
import type { PaperRun } from '../engine/types'
import { transition } from './lifecycle'
import type { LifecycleContext } from './lifecycle'
import { advanceClock, readPaperSpeed } from './paperClock'
import type { Strategy } from './strategy'
import type { AppState } from './types'

export const RUNNER_MS = 1000

/** One market-data source for the whole app (deterministic fixture until a broker feed exists). */
export const FEED = new FixtureFeed(INSTRUMENTS)

/** Algo-IDs already held by these strategies. */
export const takenAlgoIds = (list: Strategy[]) =>
  new Set(list.map(s => s.algoId).filter((x): x is string => !!x))

/** A new Algo-ID that none of `taken` uses. */
export function makeAlgoId(taken: ReadonlySet<string>, random: () => number = Math.random): string {
  const L = 'ABCDEFGHJKLMNPQRSTUVWXYZ'
  const pick = () => L[Math.floor(random() * L.length)]
  for (;;) {
    const id = `NCT-${1000 + Math.floor(random() * 9000)}-${pick()}${pick()}`
    if (!taken.has(id)) return id
  }
}

/** Lifecycle context for this user's strategies at `now`: unique Algo-IDs, the shared feed. */
export const lifecycleCtx = (strategies: Strategy[], now: number): LifecycleContext =>
  ({ now, instruments: INSTRUMENTS, newAlgoId: () => makeAlgoId(takenAlgoIds(strategies)), feed: FEED })

/**
 * Longer than this between two runner ticks means the app wasn't running
 * (closed, or the computer slept): the offline policy applies instead of a
 * catch-up. A normal reload stays well under it.
 */
export const GAP_MS = 2 * 60_000

export type AdvanceOptions = {
  brokerDown: boolean
  /** The largest step that is still caught up minute by minute (Infinity with ?paperSpeed). */
  gapMs?: number
  feed?: MarketFeed
}

/**
 * Advances every running paper run and live run to `now`. A run whose cursor
 * is more than `gapMs` behind, across market time, is not caught up: it gets
 * a gap (see applyGap) and continues from `now`.
 */
export function advanceRuns(s: AppState, now: number, opts: AdvanceOptions): AppState {
  const feed = opts.feed ?? FEED
  const gapMs = opts.gapMs ?? GAP_MS
  const session = { ...SESSION_FIXTURE, brokerActive: !opts.brokerDown }
  const step = (run: PaperRun, st: Strategy, algoId: string | null): PaperRun =>
    now - run.cursor > gapMs && missesMarketTime(run.cursor, now)
      ? applyGap(run, st.spec, feed, now)
      : stepPaperRun(run, st.spec, feed, now, { session, algoId }).run
  let changed = false
  const strategies = s.strategies.map((st): Strategy => {
    if (st.status === 'paper_running' && st.paper?.status === 'running') {
      const run = step(st.paper, st, null)
      if (run === st.paper) return st
      changed = true
      const next: Strategy = { ...st, paper: run }
      if (run.status !== 'complete') return next
      // The engine finished the run: the only way into paper_complete.
      return transition(next, { type: 'paper_completed' }, lifecycleCtx(s.strategies, now)).strategy
    }
    if (st.status === 'live' && st.live?.status === 'running') {
      const run = step(st.live, st, st.algoId)
      if (run === st.live) return st
      changed = true
      return { ...st, live: run }
    }
    return st
  })
  return changed ? { ...s, now, strategies } : { ...s, now }
}

export function usePaperRunner(setState: Dispatch<SetStateAction<AppState>>, brokerDownProp: boolean) {
  const brokerDownRef = useRef(brokerDownProp)
  useEffect(() => {
    brokerDownRef.current = brokerDownProp
  }, [brokerDownProp])

  useEffect(() => {
    const speed = readPaperSpeed(window.location.search, import.meta.env.DEV)
    let last = Date.now()
    const id = window.setInterval(() => {
      const real = Date.now()
      const dt = real - last
      last = real
      setState(s => {
        const now = speed > 1 ? advanceClock(s.now, dt, speed) : Math.max(s.now, real)
        const brokerDown = s.connLost === null ? brokerDownRef.current : s.connLost
        return advanceRuns(s, now, { brokerDown, gapMs: speed > 1 ? Infinity : GAP_MS })
      })
    }, RUNNER_MS)
    return () => window.clearInterval(id)
  }, [setState])
}
