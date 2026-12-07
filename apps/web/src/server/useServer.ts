/**
 * React side of the server link: one api client, and the server status
 * (GET /mode) refreshed every 15 s. With no server the status is offline and
 * the rest of the app keeps using its built-in simulated data.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { createApi } from './api'
import type { Api } from './api'
import { statusFrom } from './mode'
import type { ServerStatus } from './mode'

export const api: Api = createApi()
export const MODE_POLL_MS = 15_000

export type ServerLink = {
  api: Api
  status: ServerStatus
  refresh: () => void
}

export function useServer(client: Api = api): ServerLink {
  const [status, setStatus] = useState<ServerStatus>({ state: 'checking' })
  const alive = useRef(true)
  const check = useCallback(async () => {
    const r = await client.mode()
    if (alive.current) setStatus(statusFrom(r, Date.now()))
  }, [client])

  useEffect(() => {
    alive.current = true
    void check()
    const t = setInterval(() => void check(), MODE_POLL_MS)
    return () => {
      alive.current = false
      clearInterval(t)
    }
  }, [check])

  return { api: client, status, refresh: () => void check() }
}
