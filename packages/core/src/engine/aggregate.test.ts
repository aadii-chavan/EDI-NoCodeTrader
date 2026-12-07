import { describe, expect, it } from 'vitest'
import { INSTRUMENTS } from '../data/instruments'
import { aggregate, sessionBars } from './aggregate'
import { FixtureFeed } from './feed'
import { DAY_MS, MARKET_CLOSE_MIN, MARKET_OPEN_MIN, MINUTE_MS, isTradingDay, istTime } from './market'
import type { Bar } from './types'

/** FixtureFeed's per-session grouping before it was extracted (by position), kept as the reference. */
function byPosition(mins: Bar[], day: number, minutes: number, atTime: number): Bar[] {
  const out: Bar[] = []
  for (let k = 0; k < mins.length; k += minutes) {
    const group = mins.slice(k, k + minutes)
    const end = group[0].t + minutes * MINUTE_MS
    const sessionEnd = day + MARKET_CLOSE_MIN * MINUTE_MS
    if (Math.min(end, sessionEnd) > atTime) break
    out.push(minutes === 1 ? group[0] : aggregate(group))
  }
  return out
}

describe('sessionBars', () => {
  const feed = new FixtureFeed(INSTRUMENTS)
  const days: number[] = []
  for (let d = Date.UTC(2026, 8, 1) - 330 * MINUTE_MS; days.length < 12; d += DAY_MS) if (isTradingDay(d)) days.push(d)

  it('matches the position-based grouping on complete sessions, for every timeframe and cut-off', () => {
    const cutoffs = [0, 1, 4, 5, 14, 59, 60, 61, 200, 359, 360, 374, 375, 376, 500]
    for (const sym of ['RELIANCE', 'WIPRO', 'HDFC BANK']) {
      for (const day of days) {
        const mins = feed.minuteBars(sym, day)
        for (const tf of [1, 5, 15, 60]) {
          for (const c of cutoffs) {
            const at = istTime(day, MARKET_OPEN_MIN + c)
            expect(sessionBars(mins, day, tf, at)).toEqual(byPosition(mins, day, tf, at))
          }
        }
      }
    }
  })

  it('cuts the last hourly bar at the close (15:15–15:30)', () => {
    const day = days[0]
    const bars = sessionBars(feed.minuteBars('TCS', day), day, 60, istTime(day, MARKET_CLOSE_MIN))
    expect(bars).toHaveLength(7)
    expect(bars[6].t).toBe(istTime(day, 15 * 60 + 15))
  })

  it('buckets by time, so a missing minute does not shift later bars', () => {
    const day = days[1]
    const full = feed.minuteBars('INFY', day)
    const gappy = full.filter((_, k) => k !== 7) // no trade at 09:22
    const at = istTime(day, MARKET_CLOSE_MIN)
    const a = sessionBars(gappy, day, 5, at)
    const b = sessionBars(full, day, 5, at)
    expect(a.map(x => x.t)).toEqual(b.map(x => x.t))
    expect(a[1]).toEqual({ ...aggregate(gappy.slice(5, 9)), t: istTime(day, MARKET_OPEN_MIN + 5) })
    expect(a.slice(2)).toEqual(b.slice(2))
  })
})
