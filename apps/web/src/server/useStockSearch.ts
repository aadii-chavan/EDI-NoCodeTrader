import { useEffect, useState } from 'react'
import type { ApiResult, StockSearch } from './api'
import { SEARCH_LIMIT } from './stockPicker'
import type { ServerLink } from './useServer'

export const SEARCH_DEBOUNCE_MS = 200

/** The server's search answer for `query` (debounced), or null while loading / when off. */
export function useStockSearch(server: ServerLink, query: string, active: boolean): ApiResult<StockSearch> | null {
  const online = server.status.state === 'online'
  const [got, setGot] = useState<{ q: string; r: ApiResult<StockSearch> } | null>(null)
  const q = query.trim()
  useEffect(() => {
    if (!online || !active) return
    let alive = true
    const t = setTimeout(() => {
      void server.api.searchStocks(q, SEARCH_LIMIT).then(r => alive && setGot({ q, r }))
    }, SEARCH_DEBOUNCE_MS)
    return () => {
      alive = false
      clearTimeout(t)
    }
  }, [online, active, q, server.api])
  return online && active && got?.q === q ? got.r : null
}
