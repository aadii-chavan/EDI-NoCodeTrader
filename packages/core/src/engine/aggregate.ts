/**
 * Building higher-timeframe bars from 1-minute bars. Shared by every
 * MarketFeed (the fixture feed and real-data feeds), so 5m / 15m / 1h / 1D
 * bars are built the same way whatever the data source. Pure.
 */
import type { Bar } from './types'
import { MARKET_CLOSE_MIN, MARKET_OPEN_MIN, MINUTE_MS } from './market'

/** One bar spanning `bars` (ascending, non-empty): first open, highest high, lowest low, last close, summed volume. */
export function aggregate(bars: Bar[]): Bar {
  let h = -Infinity
  let l = Infinity
  let v = 0
  for (const b of bars) {
    h = Math.max(h, b.h)
    l = Math.min(l, b.l)
    v += b.v
  }
  return { t: bars[0].t, o: bars[0].o, h, l, c: bars[bars.length - 1].c, v }
}

/**
 * The bars of one session (`day` = IST midnight) at a `minutes` timeframe,
 * built from that session's 1-minute bars (ascending, all inside the session),
 * keeping only bars completed by `atTime`.
 *
 * Buckets are [09:15 + k·minutes, 09:15 + (k+1)·minutes), and the last one is
 * cut at the 15:30 close (so the 1h timeframe ends with a 15:15–15:30 bar). A
 * bucket's bar is stamped with the bucket start, its open time. Buckets are
 * found by time, not by position, so a minute with no trades (a missing
 * 1-minute bar) doesn't shift the buckets after it; for a complete session the
 * buckets are exactly consecutive groups of `minutes` bars.
 */
export function sessionBars(mins: Bar[], day: number, minutes: number, atTime: number): Bar[] {
  const open = day + MARKET_OPEN_MIN * MINUTE_MS
  const sessionEnd = day + MARKET_CLOSE_MIN * MINUTE_MS
  const span = minutes * MINUTE_MS
  const out: Bar[] = []
  let i = 0
  while (i < mins.length) {
    const start = open + Math.floor((mins[i].t - open) / span) * span
    let j = i + 1
    while (j < mins.length && mins[j].t < start + span) j++
    // Buckets are in time order, so the first one still open ends the session's completed bars.
    if (Math.min(start + span, sessionEnd) > atTime) break
    out.push(minutes === 1 ? mins[i] : { ...aggregate(mins.slice(i, j)), t: start })
    i = j
  }
  return out
}
