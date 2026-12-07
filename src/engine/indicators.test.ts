import { describe, expect, it } from 'vitest'
import {
  atr, bbands, emaOf, indicatorSeries, macd, rsi, smaOf, stoch, supertrend, vwap, warmupBars,
} from './indicators'
import { explainCondition, evaluateCondition, evaluateEntry } from './evaluate'
import type { Bar } from './types'
import type { Condition } from '../state/conditions'
import { defaultSpec } from '../state/strategy'

/** Bars from closes only (h = l = o = c). */
const fromCloses = (cs: number[], t0 = 0): Bar[] => cs.map((c, i) => ({ t: t0 + i * 60_000, o: c, h: c, l: c, c, v: 100 }))
const bar = (h: number, l: number, c: number, v = 100, t = 0): Bar => ({ t, o: c, h, l, c, v })
const round = (s: (number | null)[]) => s.map(v => (v === null ? null : Math.round(v * 10000) / 10000))

describe('indicators (hand-computed)', () => {
  it('SMA and EMA', () => {
    expect(smaOf([1, 2, 3, 4, 5], 3)).toEqual([null, null, 2, 3, 4])
    // k = 0.5, seeded with SMA(1,2,3) = 2
    expect(emaOf([1, 2, 3, 4, 5], 3)).toEqual([null, null, 2, 3, 4])
    expect(emaOf([1, 2, 3, 5, 9], 3)).toEqual([null, null, 2, 3.5, 6.25])
  })

  it('RSI uses Wilder smoothing', () => {
    // changes +1 +1 −1 +1; seed avgGain 1, avgLoss 0 → 100; then 0.5/0.5 → 50; then 0.75/0.25 → 75
    expect(rsi(fromCloses([1, 2, 3, 2, 3]), 2)).toEqual([null, null, 100, 50, 75])
  })

  it('MACD lines', () => {
    const m = macd(fromCloses([1, 2, 3, 4, 5, 6]), 2, 3, 2)
    expect(round(m.macd)).toEqual([null, null, 0.5, 0.5, 0.5, 0.5])
    expect(round(m.signal)).toEqual([null, null, null, 0.5, 0.5, 0.5])
    expect(round(m.histogram)).toEqual([null, null, null, 0, 0, 0])
  })

  it('Bollinger Bands use the population standard deviation', () => {
    const b = bbands(fromCloses([1, 2, 3]), 3, 2)
    const sd = Math.sqrt(2 / 3)
    expect(b.middle).toEqual([null, null, 2])
    expect(b.upper[2]).toBeCloseTo(2 + 2 * sd, 10)
    expect(b.lower[2]).toBeCloseTo(2 - 2 * sd, 10)
  })

  const atrBars = [bar(2, 1, 1.5), bar(3, 2, 2.5), bar(3, 1, 2), bar(1, 0.4, 0.5)]

  it('ATR uses true range and Wilder smoothing', () => {
    // TR = 1, 1.5, 2, 1.6 → seed (1 + 1.5) / 2 = 1.25 → 1.625 → 1.6125
    expect(round(atr(atrBars, 2))).toEqual([null, 1.25, 1.625, 1.6125])
  })

  it('SuperTrend holds the lower band in an uptrend and flips to the upper band', () => {
    expect(round(supertrend(atrBars, 2, 1))).toEqual([null, 1.25, 1.25, 2.3125])
  })

  it('VWAP resets each IST session', () => {
    const day1 = Date.UTC(2026, 8, 14, 4, 0) // 09:30 IST
    const day2 = Date.UTC(2026, 8, 15, 4, 0)
    const v = vwap([bar(3, 1, 2, 100, day1), bar(6, 4, 5, 300, day1 + 60_000), bar(11, 9, 10, 50, day2)])
    expect(v).toEqual([2, 4.25, 10])
  })

  it('Stochastic %K and %D', () => {
    const s = stoch([bar(10, 0, 5), bar(12, 4, 9), bar(11, 6, 6)], 2, 2, 1)
    expect(s.k).toEqual([null, 75, 25])
    expect(s.d).toEqual([null, null, 50])
  })

  it('selects lines and returns warm-up nulls', () => {
    const bars = fromCloses([1, 2, 3, 4, 5, 6])
    const sig = indicatorSeries({ kind: 'indicator', indicator: 'macd', params: { fast: 2, slow: 3, signal: 2 }, line: 'signal' }, bars)
    expect(sig.slice(0, 3)).toEqual([null, null, null])
  })

  it('reports warm-up bar counts', () => {
    expect(warmupBars('price', {})).toBe(1)
    expect(warmupBars('ema', { period: 20 })).toBe(20)
    expect(warmupBars('rsi', { period: 14 })).toBe(15)
    expect(warmupBars('macd', { fast: 12, slow: 26, signal: 9 })).toBe(34)
    expect(warmupBars('stoch', {})).toBe(14 + 3 - 1 + 3 - 1)
    // the warm-up count is exactly where the first value appears
    const bars = fromCloses(Array.from({ length: 40 }, (_, i) => 100 + Math.sin(i) * 5))
    const m = indicatorSeries({ kind: 'indicator', indicator: 'macd', params: { fast: 12, slow: 26, signal: 9 }, line: 'signal' }, bars)
    expect(m[33 - 1]).toBeNull()
    expect(m[34 - 1]).not.toBeNull()
  })
})

const rule = (over: Partial<Condition>): Condition => ({
  kind: 'rule', symbol: 'X', timeframe: '1m',
  left: { kind: 'indicator', indicator: 'price', params: {} },
  comparator: 'crosses_above',
  right: { kind: 'value', value: 10 },
  ...over,
})
const bySym = (cs: number[]) => ({ X: fromCloses(cs) })

describe('evaluateCondition', () => {
  const series = bySym([8, 9, 11, 12, 9, 13])

  it('fires a cross only on the exact flip bar', () => {
    const c = rule({})
    expect([0, 1, 2, 3, 4, 5].map(i => evaluateCondition(c, series, i))).toEqual([false, false, true, false, false, true])
    const below = rule({ comparator: 'crosses_below' })
    expect([1, 2, 3, 4, 5].map(i => evaluateCondition(below, series, i))).toEqual([false, false, false, true, false])
  })

  it('treats states as true for as long as they hold', () => {
    const c = rule({ comparator: 'is_above' })
    expect([0, 1, 2, 3, 4, 5].map(i => evaluateCondition(c, series, i))).toEqual([false, false, true, true, false, true])
  })

  it('measures percent moves over the look-back', () => {
    const c = rule({ comparator: 'rises_by_pct', right: { kind: 'value', value: 20 }, lookback: 2 })
    // bar 2: 8 → 11 = +37.5%; bar 3: 9 → 12 = +33%; bar 4: 11 → 9 = −18%
    expect([1, 2, 3, 4].map(i => evaluateCondition(c, series, i))).toEqual([false, true, true, false])
    const f = rule({ comparator: 'falls_by_pct', right: { kind: 'value', value: 15 }, lookback: 2 })
    expect(evaluateCondition(f, series, 4)).toBe(true)
  })

  it('checks convergence as a % of the close', () => {
    const c = rule({
      comparator: 'converges_with', tolerancePct: 5,
      right: { kind: 'indicator', indicator: 'sma', params: { period: 2 } },
    })
    // bar 3: price 12, SMA(2) 11.5, gap 0.5 ≤ 5% of 12 = 0.6
    expect(evaluateCondition(c, series, 3)).toBe(true)
    // bar 4: price 9, SMA 10.5, gap 1.5 > 0.45
    expect(evaluateCondition(c, series, 4)).toBe(false)
  })

  it('applies a multiplier to the right operand', () => {
    const vol: Bar[] = [100, 100, 100, 350].map((v, i) => ({ t: i, o: 1, h: 1, l: 1, c: 1, v }))
    const c = rule({
      left: { kind: 'indicator', indicator: 'volume', params: {} },
      right: { kind: 'indicator', indicator: 'avg_volume', params: { period: 3 }, multiplier: 2 },
    })
    // bar 3: volume 350 vs 2 × avg(100,100,350)=366.7 → still below; bar 2: 100 vs 200 → no
    expect(evaluateCondition(c, { X: vol }, 3)).toBe(false)
    const c15 = { ...c, right: { ...c.right, multiplier: 1.5 } } as Condition
    expect(evaluateCondition(c15, { X: vol }, 3)).toBe(true)
  })

  it('is false while an indicator is warming up', () => {
    const c = rule({ comparator: 'is_above', right: { kind: 'indicator', indicator: 'sma', params: { period: 5 } } })
    expect(evaluateCondition(c, series, 3)).toBe(false)
    expect(explainCondition(c, series, 3).text).toMatch(/warming up/)
  })

  it('explains in plain English', () => {
    const c = rule({ comparator: 'is_below', left: { kind: 'indicator', indicator: 'rsi', params: { period: 2 } }, right: { kind: 'value', value: 80 } })
    expect(explainCondition(c, bySym([1, 2, 3, 2, 3]), 3).text).toBe('RSI(2) was 50, below your 80.')
  })

  it('compares two stocks by their percent move', () => {
    const c = { kind: 'compare', symbol: 'A', symbol2: 'B', comparator: 'rises_by_pct', pct: 2, timeframe: '1m' } as const
    const bars = { A: fromCloses([100, 105]), B: fromCloses([100, 101]) }
    expect(evaluateCondition(c, bars, 1)).toBe(true) // +5% vs +1%: leads by 4
    expect(evaluateCondition({ ...c, pct: 5 }, bars, 1)).toBe(false)
    expect(evaluateCondition({ ...c, comparator: 'falls_by_pct' }, bars, 1)).toBe(false)
  })
})

describe('evaluateEntry', () => {
  const yes = rule({ comparator: 'is_above', right: { kind: 'value', value: 0 } })
  const no = rule({ comparator: 'is_below', right: { kind: 'value', value: 0 } })
  const spec = (conditions: Condition[], join: 'AND' | 'OR') => ({ ...defaultSpec(), conditions, join })
  const ctx = (n: number) => ({ conditionBars: Array.from({ length: n }, () => bySym([5, 6])), isFirstCheck: false })

  it('applies AND / OR', () => {
    expect(evaluateEntry(spec([yes, no], 'AND'), ctx(2))).toBe(false)
    expect(evaluateEntry(spec([yes, no], 'OR'), ctx(2))).toBe(true)
    expect(evaluateEntry(spec([yes, yes], 'AND'), ctx(2))).toBe(true)
    expect(evaluateEntry(spec([no, no], 'OR'), ctx(2))).toBe(false)
  })

  it('fires immediate mode once, on the first check', () => {
    const s = { ...spec([], 'AND'), entryMode: 'immediate' as const }
    expect(evaluateEntry(s, { conditionBars: [], isFirstCheck: true })).toBe(true)
    expect(evaluateEntry(s, { conditionBars: [], isFirstCheck: false })).toBe(false)
  })
})
