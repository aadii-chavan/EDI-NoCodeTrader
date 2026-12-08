/**
 * NSE market status for the header (pure, tested): open or closed, and the
 * time to the next close or open, from core's holiday list and the 09:15 to
 * 15:30 IST session.
 */
import { MARKET_CLOSE_MIN, isMarketOpen, istTime, nextMarketOpen } from '@nct/core'
import { istClock, istDate } from './uiFormat'

export type MarketStatus = { open: boolean; next: number; text: string; detail: string }

/** "2h 05m", "45m", "3d 4h", "under a minute". */
export function untilText(ms: number): string {
  const min = Math.floor(ms / 60_000)
  if (min < 1) return 'under a minute'
  const d = Math.floor(min / 1440)
  const h = Math.floor((min % 1440) / 60)
  const m = min % 60
  if (d > 0) return `${d}d ${h}h`
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`
  return `${m}m`
}

export function marketStatus(now: number): MarketStatus {
  if (isMarketOpen(now)) {
    const close = istTime(now, MARKET_CLOSE_MIN)
    return { open: true, next: close, text: `Market open · closes in ${untilText(close - now)}`, detail: `NSE closes at 15:30 IST` }
  }
  const open = nextMarketOpen(now)
  const sameDay = istDate(open) === istDate(now)
  return {
    open: false, next: open,
    text: `Market closed · opens in ${untilText(open - now)}`,
    detail: `NSE opens ${sameDay ? 'today' : istDate(open)} at ${istClock(open).slice(0, 5)} IST`,
  }
}

/** Refresh at the next whole minute (or at the change itself, if sooner). */
export const statusRefreshMs = (now: number, s: MarketStatus) => Math.max(1000, Math.min(60_000 - (now % 60_000), s.next - now))
