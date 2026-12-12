import { describe, expect, it } from 'vitest'
import { MINUTE_MS, istParts, istTime } from '@nct/core'
import { ReplayClock, WINDOW_MS, parseDemoDate, tradingDayAfter } from './clock'

const DAY = parseDemoDate('2026-12-01') // Tuesday
const hhmm = (t: number) => {
  const m = Math.round(istParts(t).minutes)
  return `${istParts(t).dateKey} ${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
}

describe('ReplayClock', () => {
  it('starts at 09:14 IST and runs at the speed multiplier', () => {
    let wall = 1_000_000
    const c = new ReplayClock({ startDay: DAY, speed: 120, wallNow: () => wall })
    expect(hhmm(c.now())).toBe('2026-12-01 09:14')
    wall += 30_000 // 30 s of wall time at 120x = 60 market minutes
    expect(hhmm(c.now())).toBe('2026-12-01 10:14')
    c.setSpeed(30)
    wall += 60_000 // 30 more market minutes
    expect(hhmm(c.now())).toBe('2026-12-01 10:44')
  })

  it('plays a full session in about three minutes at 120x', () => {
    expect(WINDOW_MS / 120 / 1000).toBeLessThan(200)
  })

  it('skips nights, weekends and holidays: after 15:35 comes 09:10 of the next trading day', () => {
    let wall = 0
    const fri = parseDemoDate('2026-12-04')
    const c = new ReplayClock({ startDay: fri, speed: 1, startAt: istTime(fri, 15 * 60 + 34), wallNow: () => wall })
    wall += 2 * MINUTE_MS
    expect(hhmm(c.now())).toBe('2026-12-07 09:11') // Monday
    // 25 Dec 2026 (Friday) is a holiday in core's calendar.
    expect(istParts(tradingDayAfter(parseDemoDate('2026-12-24'), 1)).dateKey).toBe('2026-12-28')
  })

  it('skips forward to 09:14 on the next trading day, in realtime mode too', () => {
    let wall = 0
    const fri = parseDemoDate('2026-12-04')
    const c = new ReplayClock({ startDay: fri, speed: 60, startAt: istTime(fri, 13 * 60), wallNow: () => wall })
    c.skipToNextSession()
    expect(hhmm(c.now())).toBe('2026-12-07 09:14')
    wall += 60_000 // the clock keeps running from there
    expect(hhmm(c.now())).toBe('2026-12-07 10:14')
  })

  it('refuses a start date that is not a trading day', () => {
    expect(() => parseDemoDate('2026-12-05')).toThrow(/not an NSE trading day/)
    expect(() => parseDemoDate('2026-12-25')).toThrow(/not an NSE trading day/)
    expect(() => parseDemoDate('1 Dec')).toThrow(/YYYY-MM-DD/)
  })

  it('schedules on market time: a wall timer of ms / speed', () => {
    const timers: number[] = []
    const c = new ReplayClock({ startDay: DAY, speed: 60, wallNow: () => 0, setTimer: (_fn, ms) => timers.push(ms) })
    c.schedule(() => undefined, 60_000)
    expect(timers).toEqual([1000])
  })

  it('manual mode runs queued callbacks in market-time order', async () => {
    const c = new ReplayClock({ startDay: DAY, mode: 'manual' })
    const seen: string[] = []
    c.schedule(() => void seen.push(`b ${hhmm(c.now())}`), 10 * MINUTE_MS)
    c.schedule(() => {
      seen.push(`a ${hhmm(c.now())}`)
      c.schedule(() => void seen.push(`c ${hhmm(c.now())}`), 20 * MINUTE_MS)
    }, 5 * MINUTE_MS)
    await c.runUntil(istTime(DAY, 12 * 60))
    expect(seen).toEqual(['a 2026-12-01 09:19', 'b 2026-12-01 09:24', 'c 2026-12-01 09:39'])
    expect(hhmm(c.now())).toBe('2026-12-01 12:00')
  })
})
