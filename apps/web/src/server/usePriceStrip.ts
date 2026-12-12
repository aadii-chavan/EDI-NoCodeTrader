import { useEffect, useRef, useState } from 'react'
import { SESSION_MINUTES, STRIP_CLOSED_MS, STRIP_OPEN_MS, stripView } from './priceStrip'
import type { StripView } from './priceStrip'
import type { ServerLink } from './useServer'
import { startVisiblePoller } from './visiblePoller'

/**
 * Quote, the last 2 daily bars and up to a session of 1-minute bars, through
 * the existing /quote and /bars routes; every 10 s while open, every 60 s
 * while closed, and only while the page is visible.
 */
export function usePriceStrip(server: ServerLink, symbol: string): { view: StripView | null; retry: () => void } {
  const online = server.status.state === 'online'
  const [got, setGot] = useState<{ symbol: string; view: StripView } | null>(null)
  const open = got?.symbol === symbol && got.view.open === true
  const [attempt, setAttempt] = useState(0)
  const demo = server.demo !== null
  // The server's clock (replay time in DEMO_MODE), read when the answers arrive.
  const clock = useRef(server.now)
  useEffect(() => {
    clock.current = server.now
  })
  useEffect(() => {
    if (!online || !symbol) return
    let alive = true
    const load = async () => {
      const [q, daily, minutes] = await Promise.all([
        server.api.quote(symbol), server.api.bars(symbol, '1d', 2), server.api.bars(symbol, '1m', SESSION_MINUTES),
      ])
      if (alive) setGot({ symbol, view: stripView(symbol, q, daily, minutes, clock.current()) })
    }
    // DEMO_MODE replays fast: tick the strip every 2 s so prices visibly move.
    const stop = startVisiblePoller(load, demo ? 2_000 : open ? STRIP_OPEN_MS : STRIP_CLOSED_MS)
    return () => {
      alive = false
      stop()
    }
  }, [online, symbol, open, server.api, attempt, demo])
  return { view: online && got?.symbol === symbol ? got.view : null, retry: () => setAttempt(a => a + 1) }
}
