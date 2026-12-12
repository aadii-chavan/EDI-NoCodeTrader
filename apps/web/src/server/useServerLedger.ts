/**
 * DEMO_MODE: the server's audit ledger (GET /audit), refreshed every few
 * seconds. The browser re-verifies the SHA-256 chain itself with core's
 * verifyChain, so the integrity shown is checked here, not just reported by
 * the server. Empty (and never fetched) for a real server or none.
 */
import { useEffect, useState } from 'react'
import { verifyChain } from '@nct/core'
import type { ChainStatus, LedgerEntry } from '@nct/core'
import type { ServerLink } from './useServer'
import { startVisiblePoller } from './visiblePoller'

export type ServerLedgerView = { entries: LedgerEntry[]; status: ChainStatus | null; source: string | null }
export const NO_SERVER_LEDGER: ServerLedgerView = { entries: [], status: null, source: null }

export function useServerLedger(server: ServerLink): ServerLedgerView {
  const demo = server.demo !== null
  const [view, setView] = useState<ServerLedgerView>(NO_SERVER_LEDGER)
  useEffect(() => {
    if (!demo) return
    let alive = true
    let lastHead = ''
    const load = async () => {
      const r = await server.api.audit()
      if (!alive || !r.ok) return
      const head = `${r.data.entries.length}:${r.data.entries.at(-1)?.hash ?? ''}`
      if (head === lastHead) return
      lastHead = head
      const status = await verifyChain(r.data.entries)
      if (alive) setView({ entries: r.data.entries, status, source: r.data.source })
    }
    const stop = startVisiblePoller(load, 3_000)
    return () => {
      alive = false
      stop()
    }
  }, [demo, server.api])
  return demo ? view : NO_SERVER_LEDGER
}
