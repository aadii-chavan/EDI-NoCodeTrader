/** Loading and saving one user's audit ledger in localStorage. */
import { EMPTY_LEDGER, LEDGER_VERSION } from '@nct/core'
import type { LedgerEntry, LedgerState, RunCursor } from '@nct/core'
import { ledgerBackupKey, ledgerKey, storageOf } from './strategyStore'
import type { StorageLike } from './strategyStore'

/* ── storage ── */

/**
 * One user's ledger. Entries are returned exactly as stored (verifyChain
 * judges them); an unreadable ledger is copied to the backup key and a new
 * chain starts, flagged `recovered`.
 */
export function loadLedger(email: string, storage?: StorageLike): LedgerState {
  const st = storageOf(storage)
  if (!st) return EMPTY_LEDGER
  try {
    const raw = st.getItem(ledgerKey(email))
    if (raw === null) return EMPTY_LEDGER
    try {
      const parsed = JSON.parse(raw) as { version?: unknown; entries?: unknown; cursors?: unknown }
      if (parsed && Array.isArray(parsed.entries) && parsed.entries.every(e => typeof e === 'object' && e !== null)
        && typeof parsed.cursors === 'object' && parsed.cursors !== null) {
        return { entries: parsed.entries as LedgerEntry[], cursors: parsed.cursors as Record<string, RunCursor> }
      }
    } catch {
      // fall through to the backup
    }
    st.setItem(ledgerBackupKey(email), raw)
    return { ...EMPTY_LEDGER, recovered: true }
  } catch {
    return EMPTY_LEDGER
  }
}

/** False when storage refused the write. */
export function saveLedger(email: string, state: LedgerState, storage?: StorageLike): boolean {
  try {
    const st = storageOf(storage)
    if (!st) return false
    st.setItem(ledgerKey(email), JSON.stringify({ version: LEDGER_VERSION, entries: state.entries, cursors: state.cursors }))
    return true
  } catch {
    return false
  }
}
