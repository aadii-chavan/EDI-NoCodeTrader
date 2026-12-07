import { useEffect } from 'react'
import { INSTRUMENTS } from '@nct/core'
import { setRealPrice } from '../state/refPrices'
import type { ServerLink } from './useServer'

/** Once the server is online: each supported stock's last price (quote, else last daily close) for Builder defaults. */
export function useRefPrices(server: ServerLink): void {
  const online = server.status.state === 'online'
  useEffect(() => {
    if (!online) return
    let alive = true
    void (async () => {
      for (const { symbol } of INSTRUMENTS) {
        if (!alive) return
        const q = await server.api.quote(symbol)
        if (q.ok && q.data.price !== null) {
          setRealPrice(symbol, q.data.price)
          continue
        }
        const b = await server.api.bars(symbol, '1d', 1)
        const last = b.ok ? b.data.bars.at(-1) : undefined
        if (last) setRealPrice(symbol, last.c)
      }
    })()
    return () => {
      alive = false
    }
  }, [online, server.api])
}
