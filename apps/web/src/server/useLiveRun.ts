import { toast } from '../lib/toasts'
import { useCallback, useEffect, useReducer, useRef, useState } from 'react'
import { LIVE_IDLE, LIVE_POLL_MS, demoFollow, livePoll, livePollsAgain } from './poll'
import type { LivePoll } from './poll'
import type { LiveStartPlan } from './liveStart'
import type { ServerLink } from './useServer'
import type { ApiResult, LiveStarted } from './api'

/** Only the run id is kept (so a needs-attention banner survives a reload). Never the confirm phrase. */
export const LIVE_RUN_KEY = 'nct.liveRunId'

const savedId = (): string | null => {
  try {
    return localStorage.getItem(LIVE_RUN_KEY)
  } catch {
    return null
  }
}
const saveId = (id: string | null) => {
  try {
    if (id) localStorage.setItem(LIVE_RUN_KEY, id)
    else localStorage.removeItem(LIVE_RUN_KEY)
  } catch {
    /* storage unavailable: the run is only tracked until reload */
  }
}

/** Which strategy started the tracked run (the server's run has only the spec). Kept with the id. */
export const LIVE_OWNER_KEY = 'nct.liveRunStrategy'
type Owner = { runId: string; strategyId: string }

const savedOwner = (): Owner | null => {
  try {
    const v = JSON.parse(localStorage.getItem(LIVE_OWNER_KEY) ?? 'null') as Owner | null
    return v && typeof v.runId === 'string' && typeof v.strategyId === 'string' ? v : null
  } catch {
    return null
  }
}
const saveOwner = (o: Owner | null) => {
  try {
    if (o) localStorage.setItem(LIVE_OWNER_KEY, JSON.stringify(o))
    else localStorage.removeItem(LIVE_OWNER_KEY)
  } catch {
    /* storage unavailable */
  }
}

/** The strategy that started run `id`, if this browser started it. */
export const ownerOf = (owner: Owner | null, id: string | null) => (owner && id && owner.runId === id ? owner.strategyId : null)

/**
 * The one live-run tracker of the app: App creates it once and passes it to
 * the Builder and the Live Monitor, so there is one poller and one state.
 */
export type LiveRunLink = {
  state: LivePoll
  /** The strategy that started the tracked run, when started from this browser. */
  strategyId: string | null
  start: (plan: Extract<LiveStartPlan, { ok: true }>, strategyId: string | null) => void
  stop: () => void
  ack: () => void
  clear: () => void
}

/**
 * What follows a start answer. Only a start the server accepted records the
 * owner, confirms with a toast and calls `onStarted` (the app opens the Live
 * Monitor); a refused or failed start changes nothing here (its error shows
 * where the user pressed Start).
 */
export function afterLiveStart(
  result: ApiResult<LiveStarted>, strategyId: string | null,
  o: { setOwner: (owner: Owner | null) => void; toast: (text: string) => void; onStarted?: (id: string) => void },
): void {
  if (!result.ok) return
  o.setOwner(strategyId ? { runId: result.data.id, strategyId } : null)
  o.toast(result.data.status === 'armed' ? `Run started (${result.data.mode}): armed` : `Run started (${result.data.mode})`)
  o.onStarted?.(result.data.id)
}

/** A live run: POST /live-runs, then GET /live-runs/:id every 2 s while it is in progress. */
export function useLiveRun(server: ServerLink, opts: { onStarted?: (id: string) => void } = {}): LiveRunLink {
  // The latest callback, without restarting anything when it changes.
  const onStarted = useRef(opts.onStarted)
  useEffect(() => { onStarted.current = opts.onStarted })
  const [state, dispatch] = useReducer(livePoll, LIVE_IDLE, s => {
    const id = savedId()
    return id ? livePoll(s, { type: 'resume', id }) : s
  })
  const { api } = server
  const { id } = state

  useEffect(() => saveId(id), [id])
  const [owner, setOwner] = useState<Owner | null>(savedOwner)
  useEffect(() => saveOwner(owner), [owner])

  const again = livePollsAgain(state)
  useEffect(() => {
    if (!id || !again) return
    let alive = true
    // The first poll of a run is immediate; after that every 2 s.
    const t = setTimeout(() => {
      void api.getLiveRun(id).then(result => alive && dispatch({ type: 'polled', result }))
    }, state.run ? LIVE_POLL_MS : 0)
    return () => {
      alive = false
      clearTimeout(t)
    }
  }, [id, again, state, api])

  // DEMO_MODE: follow the newest run on the server, so a run started by demo:showcase shows up here too.
  const demo = server.demo !== null
  const current = useRef({ id, createdAt: state.run?.createdAt ?? null })
  useEffect(() => { current.current = { id, createdAt: state.run?.createdAt ?? null } })
  useEffect(() => {
    if (!demo) return
    let alive = true
    const look = async () => {
      const r = await api.demoLiveRuns()
      if (!alive || !r.ok) return
      const next = demoFollow(r.data.runs, current.current)
      if (next) dispatch({ type: 'resume', id: next })
    }
    void look()
    const t = setInterval(() => void look(), 3_000)
    return () => {
      alive = false
      clearInterval(t)
    }
  }, [demo, api])

  const start = useCallback((plan: Extract<LiveStartPlan, { ok: true }>, strategyId: string | null) => {
    dispatch({ type: 'request', busy: 'start' })
    void api.startLiveRun(plan.spec, plan.confirm).then(result => {
      dispatch({ type: 'started', result })
      afterLiveStart(result, strategyId, { setOwner, toast, onStarted: id => onStarted.current?.(id) })
    })
  }, [api])

  const stop = useCallback(() => {
    if (!id) return
    dispatch({ type: 'request', busy: 'stop' })
    void api.stopLiveRun(id).then(result => {
      if (result.ok) toast('Stop sent')
      dispatch({ type: 'acted', result })
    })
  }, [api, id])

  const ack = useCallback(() => {
    if (!id) return
    dispatch({ type: 'request', busy: 'ack' })
    void api.ackLiveRun(id, 'Acknowledged in the web app after checking the Dhan app.').then(result => dispatch({ type: 'acted', result }))
  }, [api, id])

  return { state, strategyId: ownerOf(owner, id), start, stop, ack, clear: () => dispatch({ type: 'clear' }) }
}
