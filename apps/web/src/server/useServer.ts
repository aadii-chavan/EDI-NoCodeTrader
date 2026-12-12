/**
 * React side of the server link: one api client, and the server status
 * (GET /mode) refreshed every 15 s. With no server the status is offline and
 * the rest of the app keeps using its built-in simulated data.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { createApi } from './api'
import type { Api } from './api'
import { demoOf, serverNow, statusFrom } from './mode'
import type { ServerStatus } from './mode'
import type { DemoInfo } from './api'

export const api: Api = createApi()
export const MODE_POLL_MS = 15_000
/** In DEMO_MODE the replay clock moves fast: re-read it more often. */
export const DEMO_MODE_POLL_MS = 4_000

export type ServerLink = {
  api: Api
  status: ServerStatus
  refresh: () => void
  /** DEMO_MODE settings, or null for a real server or none. */
  demo: DemoInfo | null
  /** The server's time: replayed market time in DEMO_MODE, else the wall clock. */
  now: () => number
}

export function useServer(client: Api = api): ServerLink {
  const [status, setStatus] = useState<ServerStatus>({ state: 'checking' })
  const alive = useRef(true)
  const check = useCallback(async () => {
    const r = await client.mode()
    if (alive.current) setStatus(statusFrom(r, Date.now()))
  }, [client])

  const isDemo = demoOf(status) !== null
  useEffect(() => {
    alive.current = true
    void check()
    const t = setInterval(() => void check(), isDemo ? DEMO_MODE_POLL_MS : MODE_POLL_MS)
    return () => {
      alive.current = false
      clearInterval(t)
    }
  }, [check, isDemo])

  return { api: client, status, refresh: () => void check(), demo: demoOf(status), now: () => serverNow(status, Date.now()) }
}
