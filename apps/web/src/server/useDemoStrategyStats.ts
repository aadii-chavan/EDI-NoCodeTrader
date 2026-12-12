import { useEffect, useState } from 'react'
import type { DemoStatsAnswer } from './api'
import type { ServerLink } from './useServer'
import { startVisiblePoller } from './visiblePoller'

/** DEMO_MODE: GET /demo/strategy-stats every 3 s while visible (the backtests are cached on the server). Null elsewhere. */
export function useDemoStrategyStats(server: ServerLink): DemoStatsAnswer | null {
  const demo = server.demo !== null
  const [got, setGot] = useState<DemoStatsAnswer | null>(null)
  useEffect(() => {
    if (!demo) return
    let alive = true
    const stop = startVisiblePoller(async () => {
      const r = await server.api.demoStrategyStats()
      if (alive && r.ok) setGot(r.data)
    }, 3_000)
    return () => {
      alive = false
      stop()
    }
  }, [demo, server.api])
  return demo ? got : null
}
