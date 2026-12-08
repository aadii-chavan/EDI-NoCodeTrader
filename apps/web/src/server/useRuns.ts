import { toast } from '../lib/toasts'
import { useCallback, useEffect, useReducer } from 'react'
import type { StrategySpec } from '@nct/core'
import { RUN_IDLE, RUN_POLL_MS, runPoll, runPollsAgain } from './poll'
import type { RunPoll } from './poll'
import type { ServerLink } from './useServer'

/** A paper run on real data: POST /runs, then GET /runs/:id every 2 s until it ends. */
export function useRealDataRun(server: ServerLink): { state: RunPoll; start: (spec: StrategySpec) => void; reset: () => void } {
  const [state, dispatch] = useReducer(runPoll, RUN_IDLE)
  const { api } = server

  const start = useCallback((spec: StrategySpec) => {
    dispatch({ type: 'start' })
    void api.startRun(spec).then(result => {
      if (result.ok) toast('Run started on real data')
      dispatch({ type: 'started', result })
    })
  }, [api])

  const id = state.phase === 'polling' ? state.id : null
  const again = runPollsAgain(state)
  useEffect(() => {
    if (!id || !again) return
    let alive = true
    const t = setTimeout(() => {
      void api.getRun(id).then(result => alive && dispatch({ type: 'polled', result }))
    }, RUN_POLL_MS)
    return () => {
      alive = false
      clearTimeout(t)
    }
    // state changes after every poll, so each poll schedules the next.
  }, [id, again, state, api])

  return { state, start, reset: () => dispatch({ type: 'reset' }) }
}
