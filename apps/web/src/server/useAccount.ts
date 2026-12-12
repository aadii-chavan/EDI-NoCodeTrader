import { useCallback, useEffect, useState } from 'react'
import { ACCOUNT_REFRESH_MS, emptySlot, nextSlot } from './account'
import type { Slot } from './account'
import type { AccountKind } from './api'
import type { ServerLink } from './useServer'
import { startVisiblePoller } from './visiblePoller'

export type AccountSlots = { [K in AccountKind]: Slot<K> }
const initial = (): AccountSlots => ({ funds: emptySlot(), orders: emptySlot(), trades: emptySlot(), positions: emptySlot() })

/** The four account sections, refreshed every 10 s while the page is visible and the server is online. */
export function useAccount(server: ServerLink): { slots: AccountSlots; refresh: () => void } {
  const online = server.status.state === 'online'
  const [slots, setSlots] = useState<AccountSlots>(initial)
  const load = useCallback(async () => {
    const api = server.api
    const [funds, orders, trades, positions] = await Promise.all([api.account('funds'), api.account('orders'), api.account('trades'), api.account('positions')])
    setSlots(s => ({
      funds: nextSlot(s.funds, funds), orders: nextSlot(s.orders, orders),
      trades: nextSlot(s.trades, trades), positions: nextSlot(s.positions, positions),
    }))
  }, [server.api])
  const demo = server.demo !== null
  useEffect(() => {
    if (!online) return
    // DEMO_MODE: refresh faster so order statuses and position P&L move with the replay.
    return startVisiblePoller(load, demo ? 2_500 : ACCOUNT_REFRESH_MS)
  }, [online, load, demo])
  return { slots, refresh: () => void load() }
}
