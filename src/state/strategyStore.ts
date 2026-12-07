/**
 * Per-user strategy persistence in localStorage, so a backend can replace it
 * later. Each signed-in email has its own key; nothing is shared between
 * accounts on the same browser. Storage is injected (defaults to
 * window.localStorage) and every access is guarded: private mode or a full
 * quota degrades to "nothing saved", never a crash.
 *
 * Stored data is never silently destroyed: data that can't be read, or that a
 * newer version wrote, is copied to a backup key before the user starts empty.
 */
import type { Strategy } from './strategy'
import { parseStrategy } from './strategyShape'

export const STORE_VERSION = 1
/** The old single, shared key. Migrated once into the first user who signs in, then deleted. */
export const LEGACY_KEY = 'nct.strategies'

export type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

/** Emails are case-insensitive keys: "  Ana@X.com " and "ana@x.com" are one user. */
export const normEmail = (email: string) => email.trim().toLowerCase()
export const strategiesKey = (email: string) => `nct.strategies:${normEmail(email)}`
export const backupKey = (email: string) => `nct.strategies.backup:${normEmail(email)}`
export const ledgerKey = (email: string) => `nct.ledger:${normEmail(email)}`
export const ledgerBackupKey = (email: string) => `nct.ledger.backup:${normEmail(email)}`
export const notifReadKey = (email: string) => `nct.notifs.read:${normEmail(email)}`

/** Every key that belongs to one user. */
export const userKeys = (email: string) => [
  strategiesKey(email), backupKey(email), ledgerKey(email), ledgerBackupKey(email), notifReadKey(email),
]

type Stored = { version: number; strategies: unknown[] }

export function storageOf(storage?: StorageLike): StorageLike | null {
  try {
    return storage ?? globalThis.localStorage ?? null
  } catch {
    return null
  }
}

export type LoadResult = {
  strategies: Strategy[]
  /** Nothing has ever been stored for this user (first sign-in), so samples may be seeded. */
  fresh: boolean
  /** Stored strategies that failed the shape check and were skipped. */
  dropped: number
  /** Why the stored data was set aside in the backup key, if it was. */
  backedUp: 'unreadable' | 'newer' | null
}

const EMPTY: LoadResult = { strategies: [], fresh: false, dropped: 0, backedUp: null }

/** Copies raw data to the user's backup key without overwriting an earlier backup. */
function backup(st: StorageLike, email: string, raw: string, now: number) {
  const key = st.getItem(backupKey(email)) === null ? backupKey(email) : `${backupKey(email)}.${now}`
  st.setItem(key, raw)
}

export function loadStrategies(email: string, now: number, storage?: StorageLike): LoadResult {
  const st = storageOf(storage)
  if (!st) return { ...EMPTY, fresh: true }
  try {
    const key = strategiesKey(email)
    let raw = st.getItem(key)
    if (raw === null) {
      const legacy = st.getItem(LEGACY_KEY)
      if (legacy === null) return { ...EMPTY, fresh: true }
      // One-time migration of the shared key into this user.
      st.setItem(key, legacy)
      st.removeItem(LEGACY_KEY)
      raw = legacy
    }
    let parsed: Partial<Stored> | null = null
    try {
      parsed = JSON.parse(raw) as Partial<Stored>
    } catch {
      parsed = null
    }
    if (!parsed || typeof parsed !== 'object' || typeof parsed.version !== 'number' || !Array.isArray(parsed.strategies)) {
      backup(st, email, raw, now)
      return { ...EMPTY, backedUp: 'unreadable' }
    }
    if (parsed.version > STORE_VERSION) {
      backup(st, email, raw, now)
      return { ...EMPTY, backedUp: 'newer' }
    }
    const seen = new Set<string>()
    const strategies: Strategy[] = []
    for (const item of parsed.strategies) {
      const s = parseStrategy(item)
      if (s && !seen.has(s.id)) {
        seen.add(s.id)
        strategies.push(s)
      }
    }
    return { ...EMPTY, strategies, dropped: parsed.strategies.length - strategies.length }
  } catch {
    return EMPTY
  }
}

/** Writes one user's strategies. False when storage refused the write. */
export function saveStrategies(email: string, strategies: Strategy[], storage?: StorageLike): boolean {
  try {
    const st = storageOf(storage)
    if (!st) return false
    st.setItem(strategiesKey(email), JSON.stringify({ version: STORE_VERSION, strategies } satisfies Stored))
    return true
  } catch {
    return false
  }
}

/** When the user last marked notifications read, or `fallback` if never (or unreadable). */
export function loadNotifReadAt(email: string, fallback: number, storage?: StorageLike): number {
  try {
    const raw = storageOf(storage)?.getItem(notifReadKey(email))
    const n = raw === null || raw === undefined ? NaN : Number(raw)
    return Number.isFinite(n) && n >= 0 ? n : fallback
  } catch {
    return fallback
  }
}

/** False when storage refused the write. */
export function saveNotifReadAt(email: string, at: number, storage?: StorageLike): boolean {
  try {
    const st = storageOf(storage)
    if (!st) return false
    st.setItem(notifReadKey(email), String(at))
    return true
  } catch {
    return false
  }
}

/** Deletes everything stored for a user (delete-account). */
export function removeUserData(email: string, storage?: StorageLike): void {
  try {
    const st = storageOf(storage)
    for (const k of userKeys(email)) st?.removeItem(k)
  } catch {
    // Non-fatal.
  }
}

/** Moves a user's data to a new email (profile email change). A no-op when the old key is gone. */
export function moveUserData(from: string, to: string, storage?: StorageLike): void {
  if (normEmail(from) === normEmail(to)) return
  try {
    const st = storageOf(storage)
    if (!st) return
    const src = userKeys(from)
    const dst = userKeys(to)
    src.forEach((k, i) => {
      const raw = st.getItem(k)
      if (raw === null) return
      st.setItem(dst[i], raw)
      st.removeItem(k)
    })
  } catch {
    // Non-fatal.
  }
}
