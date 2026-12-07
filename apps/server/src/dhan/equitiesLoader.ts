import { DAY_MS } from '@nct/core'
import type { FetchLike } from './client'
import { SYMBOL_CACHE_DAYS, loadEquities } from './instruments'
import type { DhanEquity } from './instruments'

/**
 * The equity list for GET /instruments/search: loaded on first use, shared
 * by concurrent requests, reloaded after SYMBOL_CACHE_DAYS, retried after a failure.
 */
export function equitiesLoader(o: { cacheDir: string; log?: (m: string) => void; fetch?: FetchLike; now?: () => number }): () => Promise<DhanEquity[]> {
  const now = o.now ?? Date.now
  let pending: { at: number; list: Promise<DhanEquity[]> } | null = null
  return () => {
    if (pending && now() - pending.at < SYMBOL_CACHE_DAYS * DAY_MS) return pending.list
    const list = loadEquities({ cacheDir: o.cacheDir, now: now(), fetch: o.fetch, log: o.log })
    const entry = { at: now(), list }
    pending = entry
    list.catch(() => {
      if (pending === entry) pending = null
    })
    return list
  }
}
