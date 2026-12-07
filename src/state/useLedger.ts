/**
 * Keeps the signed-in user's audit ledger in step with their strategies.
 * After every change to the strategy list it collects the new decisions
 * (collectDrafts) and appends them, hashed, in order (appends are queued,
 * since hashing is async). The ledger is loaded and verified when the owner
 * changes and written to storage after every append.
 */
import { useEffect, useRef, useState } from 'react'
import { EMPTY_LEDGER, appendToLedger, collectDrafts, subtleOf, verifyChain } from './ledger'
import { loadLedger, saveLedger } from './ledgerStore'
import type { ChainStatus, LedgerState } from './ledger'
import type { Strategy } from './strategy'

export type LedgerView = {
  ledger: LedgerState
  /** null while the chain is being checked. */
  status: ChainStatus | null
  /** The last write to storage failed. */
  saveFailed: boolean
  /** crypto.subtle is missing: entries are stored unchained. */
  unchained: boolean
}

const INITIAL: LedgerView = { ledger: EMPTY_LEDGER, status: null, saveFailed: false, unchained: false }

export function useLedger(owner: string | null, strategies: Strategy[]): LedgerView {
  const [view, setView] = useState<LedgerView>(INITIAL)
  /**
   * owner: whose ledger this is. seen: the strategies last turned into drafts.
   * cursors: run cursors including queued appends. entries: what has been
   * appended (and written) so far; queued appends build on it in order.
   */
  const track = useRef({ owner: null as string | null, seen: null as Strategy[] | null, cursors: EMPTY_LEDGER.cursors, entries: EMPTY_LEDGER.entries })
  const queue = useRef<Promise<void>>(Promise.resolve())

  useEffect(() => {
    if (track.current.owner !== owner) {
      const ledger = owner ? loadLedger(owner) : EMPTY_LEDGER
      track.current = { owner, seen: null, cursors: ledger.cursors, entries: ledger.entries }
      setView({ ...INITIAL, ledger, unchained: !subtleOf() })
      if (owner) {
        queue.current = queue.current.then(async () => {
          const status = await verifyChain(ledger.entries)
          if (track.current.owner === owner) setView(v => ({ ...v, status }))
        })
      }
    }
    if (!owner) return
    const t = track.current
    const { drafts, cursors } = collectDrafts(t.seen, strategies, t.cursors)
    t.seen = strategies
    t.cursors = cursors
    if (!drafts.length) return
    queue.current = queue.current.then(async () => {
      if (track.current.owner !== owner) return
      const next = await appendToLedger({ entries: track.current.entries, cursors }, drafts, cursors)
      if (track.current.owner !== owner) return
      track.current.entries = next.entries
      const ok = saveLedger(owner, next)
      const status = await verifyChain(next.entries)
      if (track.current.owner === owner) setView(v => ({ ...v, ledger: { ...next, recovered: v.ledger.recovered }, status, saveFailed: !ok }))
    })
  }, [owner, strategies])

  return view
}
