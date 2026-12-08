import { describe, expect, it } from 'vitest'
import { MINUTE_MS, istTime } from '@nct/core'
import { marketStatus, statusRefreshMs, untilText } from './marketStatus'

const day = (y: number, m: number, d: number) => Date.UTC(y, m - 1, d) - 330 * MINUTE_MS
const at = (dayStart: number, h: number, m: number) => istTime(dayStart, h * 60 + m)

describe('marketStatus', () => {
  it('open on a trading day between 09:15 and 15:30 IST, with time to the close', () => {
    const s = marketStatus(at(day(2026, 12, 8), 13, 25))
    expect(s).toMatchObject({ open: true, next: at(day(2026, 12, 8), 15, 30), text: 'Market open · closes in 2h 05m' })
  })

  it('closed before 09:15 and after 15:30, with time to the next open', () => {
    expect(marketStatus(at(day(2026, 12, 8), 9, 0))).toMatchObject({ open: false, text: 'Market closed · opens in 15m', detail: 'NSE opens today at 09:15 IST' })
    expect(marketStatus(at(day(2026, 12, 8), 15, 30))).toMatchObject({ open: false, next: at(day(2026, 12, 9), 9, 15), text: 'Market closed · opens in 17h 45m' })
  })

  it('skips weekends and NSE holidays', () => {
    // Fri 11 Dec 2026 after the close -> Mon 14 Dec.
    expect(marketStatus(at(day(2026, 12, 11), 16, 0))).toMatchObject({ next: at(day(2026, 12, 14), 9, 15), text: 'Market closed · opens in 2d 17h', detail: 'NSE opens 14 Dec 2026 at 09:15 IST' })
    // Christmas (Fri 25 Dec 2026) is an NSE holiday: Thu 24 after the close -> Mon 28.
    expect(marketStatus(at(day(2026, 12, 24), 16, 0)).next).toBe(at(day(2026, 12, 28), 9, 15))
  })

  it('formats durations and refreshes on the minute', () => {
    expect([untilText(30_000), untilText(45 * 60_000), untilText(61 * 60_000), untilText(3 * 1440 * 60_000 + 4 * 3_600_000)]).toEqual(['under a minute', '45m', '1h 01m', '3d 4h'])
    const now = at(day(2026, 12, 8), 13, 25) + 20_000
    expect(statusRefreshMs(now, marketStatus(now))).toBe(40_000)
    const near = at(day(2026, 12, 8), 15, 30) - 5_000
    expect(statusRefreshMs(near, marketStatus(near))).toBe(5_000)
  })
})
