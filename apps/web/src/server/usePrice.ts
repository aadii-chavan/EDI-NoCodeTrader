import { useEffect, useState } from 'react'
import { priceRefreshMs, priceView } from './price'
import type { PriceView } from './price'
import type { ServerLink } from './useServer'

/** The symbol's server price, refreshed while the server is online; null without a server or until loaded. */
export function usePrice(server: ServerLink, symbol: string): PriceView | null {
  const online = server.status.state === 'online'
  const [got, setGot] = useState<{ symbol: string; view: PriceView } | null>(null)
  useEffect(() => {
    if (!online || !symbol) return
    let alive = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const load = async () => {
      const q = await server.api.quote(symbol)
      const closed = q.ok && !q.data.marketOpen
      const bars = closed ? await server.api.bars(symbol, '1d', 1) : null
      if (!alive) return
      const view = priceView(symbol, q, bars)
      setGot({ symbol, view })
      timer = setTimeout(() => void load(), priceRefreshMs(view))
    }
    void load()
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [online, symbol, server.api])
  // A price for another symbol (the strategy changed) or from before the server went away is not shown.
  return online && got?.symbol === symbol ? got.view : null
}
