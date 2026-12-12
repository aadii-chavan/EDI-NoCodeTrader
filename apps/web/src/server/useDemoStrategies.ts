import { useEffect } from 'react'
import type { ServerLink } from './useServer'

/** Replay speeds the demo banner offers. */
export const DEMO_SPEEDS = [1, 30, 60, 120, 300] as const

/** DEMO_MODE: imports the sample strategies the showcase created, once the user is signed in; re-checks every 10 s. */
export function useDemoStrategies(server: ServerLink, owner: string | null, importList: (list: unknown[]) => void): void {
  const demo = server.demo !== null
  useEffect(() => {
    if (!demo || !owner) return
    let alive = true
    const look = async () => {
      const r = await server.api.demoStrategies()
      if (alive && r.ok && r.data.strategies.length) importList(r.data.strategies)
    }
    void look()
    const t = setInterval(() => void look(), 10_000)
    return () => {
      alive = false
      clearInterval(t)
    }
  }, [demo, owner, server.api, importList])
}
