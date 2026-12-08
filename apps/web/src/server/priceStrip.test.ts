import { describe, expect, it } from 'vitest'
import { MINUTE_MS, istTime } from '@nct/core'
import type { ApiResult, Bar, Bars, Quote } from './api'
import { lastSession, sparkPoints, stripView } from './priceStrip'

const DAY = Date.UTC(2026, 11, 8) - 330 * MINUTE_MS // Tue 8 Dec 2026, IST midnight
const PREV = Date.UTC(2026, 11, 7) - 330 * MINUTE_MS
const at = (day: number, h: number, m: number) => istTime(day, h * 60 + m)
const bar = (t: number, c: number): Bar => ({ t, o: c, h: c, l: c, c, v: 1 })
const ok = <T,>(data: T): ApiResult<T> => ({ ok: true, status: 200, data })
const bars = (b: Bar[]) => ok<Bars>({ symbol: 'TCS', tf: 'x', at: 0, bars: b })
const quote = (q: Partial<Quote>) => ok<Quote>({ symbol: 'TCS', price: null, marketOpen: false, ...q })

describe('stripView', () => {
  it('open: live price, change against the previous session close, today\'s minutes then the price', () => {
    const daily = bars([bar(at(PREV - 86_400_000, 9, 15), 90), bar(at(PREV, 9, 15), 100)])
    const minutes = bars([bar(at(PREV, 15, 29), 100), bar(at(DAY, 9, 15), 101), bar(at(DAY, 9, 16), 102)])
    const v = stripView('TCS', quote({ marketOpen: true, price: 103, at: at(DAY, 9, 17) }), daily, minutes, at(DAY, 9, 17))
    expect(v).toEqual({ kind: 'ok', symbol: 'TCS', open: true, price: 103, at: at(DAY, 9, 17), change: 3, changePct: 3, spark: [101, 102, 103] })
  })

  it('open: ignores a daily bar for today when finding the previous close', () => {
    const daily = bars([bar(at(PREV, 9, 15), 100), bar(at(DAY, 9, 15), 110)])
    const v = stripView('TCS', quote({ marketOpen: true, price: 105 }), daily, bars([]), at(DAY, 10, 0))
    expect(v).toMatchObject({ change: 5, changePct: 5, spark: [105] })
  })

  it('closed: the last close, its date, the change on the session before, and that session\'s minutes', () => {
    const daily = bars([bar(at(PREV - 86_400_000, 9, 15), 200), bar(at(PREV, 9, 15), 190)])
    const minutes = bars([bar(at(PREV - 86_400_000, 15, 29), 200), bar(at(PREV, 9, 15), 195), bar(at(PREV, 15, 29), 190)])
    const v = stripView('TCS', quote({ marketOpen: false }), daily, minutes, at(DAY, 8, 0))
    expect(v).toEqual({ kind: 'ok', symbol: 'TCS', open: false, price: 190, at: at(PREV, 9, 15), change: -10, changePct: -5, spark: [195, 190] })
  })

  it('closed without daily bars, or without a quote, says why', () => {
    const fail = { ok: false as const, kind: 'http' as const, status: 503, error: 'x', message: 'Dhan is not reachable.', body: null }
    expect(stripView('TCS', quote({}), fail, null, DAY)).toMatchObject({ kind: 'unavailable', open: false, message: expect.stringMatching(/^Market closed\. .*not reachable/) })
    expect(stripView('TCS', fail, null, null, DAY)).toMatchObject({ kind: 'unavailable', open: null })
    expect(stripView('TCS', quote({ marketOpen: true, price: null }), null, null, DAY)).toMatchObject({ kind: 'unavailable', open: true })
  })

  it('no previous close: no change shown', () => {
    expect(stripView('TCS', quote({ marketOpen: true, price: 50 }), bars([]), bars([]), DAY)).toMatchObject({ change: null, changePct: null })
  })
})

describe('sparkline helpers', () => {
  it('lastSession keeps the latest day only', () => {
    expect(lastSession([bar(at(PREV, 15, 0), 1), bar(at(DAY, 9, 15), 2), bar(at(DAY, 9, 16), 3)]).map(b => b.c)).toEqual([2, 3])
    expect(lastSession([])).toEqual([])
  })
  it('sparkPoints spans the box, high values at the top; flat lines sit in the middle', () => {
    expect(sparkPoints([1, 3, 2], 104, 24)).toBe('2,22 52,2 102,12')
    expect(sparkPoints([5, 5], 100, 20)).toBe('2,10 98,10')
    expect(sparkPoints([5], 100, 20)).toBe('')
  })
})
