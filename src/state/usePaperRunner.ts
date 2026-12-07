/**
 * Drives running paper runs and live strategies. Every RUNNER_MS the clock
 * advances (wall-clock time, or sped up with the dev-only ?paperSpeed=N) and
 * each running strategy's run is stepped by the pure engine. Paused
 * strategies are not stepped, and the engine itself emits nothing while the
 * market is closed.
 */
import { useEffect, useRef } from 'react'
import type { Dispatch, SetStateAction } from 'react'
import { INSTRUMENTS } from '../data/instruments'
import { SESSION_FIXTURE } from '../engine/compliance'
import { FixtureFeed } from '../engine/feed'
import { stepPaperRun } from '../engine/paper'
import { transition } from './lifecycle'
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

/** Advances every running paper run and live run to `now`. */
export function advanceRuns(s: AppState, now: number, brokerDown: boolean): AppState {
  const session = { ...SESSION_FIXTURE, brokerActive: !brokerDown }
  let changed = false
  const strategies = s.strategies.map((st): Strategy => {
    if (st.status === 'paper_running' && st.paper?.status === 'running') {
      const { run } = stepPaperRun(st.paper, st.spec, FEED, now, { session })
      if (run === st.paper) return st
      changed = true
      const next: Strategy = { ...st, paper: run }
      if (run.status !== 'complete') return next
      // The engine finished the run: the only way into paper_complete.
      return transition(next, { type: 'paper_completed' }, { now, instruments: INSTRUMENTS, newAlgoId: () => makeAlgoId(takenAlgoIds(s.strategies)) }).strategy
    }
    if (st.status === 'live' && st.live?.status === 'running') {
      if (s.allPaused) {
        // "Deactivate all": nothing trades, and the gap is not caught up afterwards.
        if (st.live.cursor >= now) return st
        changed = true
        return { ...st, live: { ...st.live, cursor: now } }
      }
      const { run } = stepPaperRun(st.live, st.spec, FEED, now, { session, algoId: st.algoId })
      if (run === st.live) return st
      changed = true
      return { ...st, live: run }
    }
    return st
  })
  return changed ? { ...s, now, strategies } : { ...s, now }
}

export function usePaperRunner(setState: Dispatch<SetStateAction<AppState>>, brokerDownProp: boolean) {
  const brokerDown = useRef(brokerDownProp)
  useEffect(() => {
    brokerDown.current = brokerDownProp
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
        return advanceRuns(s, now, s.connLost === null ? brokerDown.current : s.connLost)
      })
    }, RUNNER_MS)
    return () => window.clearInterval(id)
  }, [setState])
}
