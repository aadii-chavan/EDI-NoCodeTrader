import { useEffect, useState } from 'react'
import { priceRefreshMs, priceView } from './price'
import type { PriceView } from './price'
import type { ServerLink } from './useServer'

/** The symbol's server price, refreshed while the server is online; null without a server. */
export function usePrice(server: ServerLink, symbol: string): PriceView | null {
  const online = server.status.state === 'online'
  const [view, setView] = useState<PriceView | null>(null)
  useEffect(() => {
    if (!online || !symbol) {
      setView(null)
      return
    }
    let alive = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const load = async () => {
      const q = await server.api.quote(symbol)
      const closed = q.ok && !q.data.marketOpen
      const bars = closed ? await server.api.bars(symbol, '1d', 1) : null
      if (!alive) return
      const v = priceView(symbol, q, bars)
      setView(v)
      timer = setTimeout(() => void load(), priceRefreshMs(v))
    }
    setView(null)
    void load()
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [online, symbol, server.api])
  return view
}
