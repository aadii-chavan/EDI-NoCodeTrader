import { describe, expect, it } from 'vitest'
import {
  INSTRUMENTS, MINUTE_MS, errorsOf, explainEntry, historyFor, indicatorSeries, istParts, istTime, onTick, validateSpec,
} from '@nct/core'
import type { Bar, IndicatorOperand, StrategySpec } from '@nct/core'
import { parseDemoDate, tradingDayAfter } from './clock'
import { DEMO_INSTRUMENTS, SimulatedMarketData, volumeCurve } from './marketData'
import { DEMO_STRATEGIES } from './strategies'

const DAY = parseDemoDate('2026-12-01')
const CLOSE = istTime(DAY, 15 * 60 + 31)
const md = (seed?: string | number) => new SimulatedMarketData({ startDay: DAY, seed })

describe('SimulatedMarketData: determinism', () => {
  it('the same seed gives the same bars, whatever is asked first', () => {
    const a = md('s1')
    const b = md('s1')
    // b asks for a later day first, and in another order of symbols.
    b.getBars('INFY', '5m', 10, istTime(tradingDayAfter(DAY, 3), 12 * 60))
    for (const s of ['WIPRO', 'TCS', 'INFY', 'RELIANCE', 'HDFC BANK', 'ICICI BANK', 'SBIN', 'ITC']) {
      for (const tf of ['1m', '5m', '15m', '1h', '1D'] as const) {
        expect(b.getBars(s, tf, 200, CLOSE)).toEqual(a.getBars(s, tf, 200, CLOSE))
      }
      expect(b.getQuote(s, istTime(DAY, 11 * 60 + 7.5))).toBe(a.getQuote(s, istTime(DAY, 11 * 60 + 7.5)))
    }
  })

  it('a different seed gives different data, and the seed can be a number', () => {
    expect(md('s1').getBars('WIPRO', '1m', 50, CLOSE)).not.toEqual(md('s2').getBars('WIPRO', '1m', 50, CLOSE))
    expect(md(42).seed).toBe('42')
    expect(md(42).getBars('TCS', '5m', 20, CLOSE)).toEqual(md('42').getBars('TCS', '5m', 20, CLOSE))
  })

  it('pins a fingerprint of the default seed (a change to the generator must be deliberate)', () => {
    const bars = md().getBars('WIPRO', '1m', 375, CLOSE)
    const sum = bars.reduce((s, b) => s + b.o + b.h + b.l + b.c, 0)
    expect({ first: bars[0].o, last: bars.at(-1)!.c, n: bars.length, sum: Math.round(sum * 100) / 100 }).toMatchSnapshot()
  })
})

describe('SimulatedMarketData: shape', () => {
  const m = md()

  it('covers the eight demo stocks with realistic prices', () => {
    expect(DEMO_INSTRUMENTS.map(i => i.symbol)).toEqual(['WIPRO', 'TCS', 'INFY', 'RELIANCE', 'HDFC BANK', 'ICICI BANK', 'SBIN', 'ITC'])
    for (const i of DEMO_INSTRUMENTS) {
      const c = m.getBars(i.symbol, '1D', 1, CLOSE)[0].c
      expect(c / i.price).toBeGreaterThan(0.75)
      expect(c / i.price).toBeLessThan(1.33)
    }
  })

  it('serves every price on the 0.05 tick, with valid OHLC', () => {
    for (const i of DEMO_INSTRUMENTS) {
      for (const b of m.getBars(i.symbol, '1m', 375 * 3, CLOSE)) {
        for (const p of [b.o, b.h, b.l, b.c]) expect(onTick(p, 0.05)).toBe(true)
        expect(b.l).toBeLessThanOrEqual(Math.min(b.o, b.c))
        expect(b.h).toBeGreaterThanOrEqual(Math.max(b.o, b.c))
        expect(b.v).toBeGreaterThan(0)
      }
      expect(onTick(m.getQuote(i.symbol, istTime(DAY, 10 * 60 + 0.37))!, 0.05)).toBe(true)
    }
  })

  it('has 375 one-minute bars a session, 09:15 to 15:29, and builds 5m / 15m / 1h from them', () => {
    const mins = m.getBars('TCS', '1m', 375, CLOSE)
    expect(mins).toHaveLength(375)
    expect(istParts(mins[0].t).minutes).toBe(9 * 60 + 15)
    expect(istParts(mins.at(-1)!.t).minutes).toBe(15 * 60 + 29)
    expect(m.getBars('TCS', '5m', 75, CLOSE).filter(b => b.t >= DAY)).toHaveLength(75)
    expect(m.getBars('TCS', '15m', 25, CLOSE).filter(b => b.t >= DAY)).toHaveLength(25)
    const hours = m.getBars('TCS', '1h', 7, CLOSE)
    expect(hours.map(b => Math.round(istParts(b.t).minutes))).toEqual([555, 615, 675, 735, 795, 855, 915])
    // The daily bar of a minute-window day is the aggregate of its minutes.
    const d = m.getBars('TCS', '1D', 1, CLOSE)[0]
    expect(d).toMatchObject({ o: mins[0].o, c: mins.at(-1)!.c, h: Math.max(...mins.map(b => b.h)), l: Math.min(...mins.map(b => b.l)) })
  })

  it('returns only completed bars, and no quote while the market is closed', () => {
    const at = istTime(DAY, 10 * 60 + 2.5)
    const last = m.getBars('INFY', '1m', 1, at)[0]
    expect(istParts(last.t).minutes).toBe(10 * 60 + 1)
    expect(istParts(m.getBars('INFY', '15m', 1, at)[0].t).minutes).toBe(9 * 60 + 45)
    expect(m.getBars('INFY', '1D', 1, at)[0].t).toBeLessThan(DAY)
    expect(m.getQuote('INFY', istTime(DAY, 9 * 60 + 10))).toBeNull()
    expect(m.getQuote('INFY', istTime(DAY, 15 * 60 + 30))).toBeNull()
  })

  it('keeps the quote inside the bar its minute becomes', () => {
    const bar = m.getBars('RELIANCE', '1m', 1, istTime(DAY, 11 * 60 + 1))[0]
    for (let f = 0; f < 1; f += 0.05) {
      const q = m.getQuote('RELIANCE', bar.t + f * MINUTE_MS)!
      expect(q).toBeGreaterThanOrEqual(bar.l)
      expect(q).toBeLessThanOrEqual(bar.h)
    }
  })

  it('has a volume curve heavier at the open and the close than at midday', () => {
    expect(volumeCurve(0)).toBeGreaterThan(2 * volumeCurve(180))
    expect(volumeCurve(374)).toBeGreaterThan(2 * volumeCurve(180))
    const days = [0, 1, 2, 3, 4].map(k => istTime(tradingDayAfter(DAY, k), 15 * 60 + 31))
    let open = 0
    let mid = 0
    let close = 0
    for (const s of ['WIPRO', 'INFY', 'TCS']) {
      for (const at of days) {
        const v = m.getBars(s, '1m', 375, at).map(b => b.v)
        open += v.slice(0, 15).reduce((a, b) => a + b, 0)
        mid += v.slice(180, 195).reduce((a, b) => a + b, 0)
        close += v.slice(360).reduce((a, b) => a + b, 0)
      }
    }
    expect(open).toBeGreaterThan(2 * mid)
    expect(close).toBeGreaterThan(1.5 * mid)
  })

  it('has intraday ranges like real large caps: typically 1–2.5% a session, a shock day up to about 5%', () => {
    const ranges: number[] = []
    for (const i of DEMO_INSTRUMENTS) {
      for (const b of m.getBars(i.symbol, '1D', 20, istTime(tradingDayAfter(DAY, 4), 15 * 60 + 31))) ranges.push((b.h - b.l) / b.o)
    }
    ranges.sort((a, b) => a - b)
    expect(ranges[0]).toBeGreaterThan(0.004)
    expect(ranges.at(-1)).toBeLessThan(0.06)
    expect(ranges[Math.floor(ranges.length / 2)]).toBeGreaterThan(0.01)
    expect(ranges[Math.floor(ranges.length / 2)]).toBeLessThan(0.025)
  })
})

describe('SimulatedMarketData: indicator signals', () => {
  const m = md()
  const op = (indicator: IndicatorOperand['indicator'], params: Record<string, number> = {}, line?: string): IndicatorOperand => ({ kind: 'indicator', indicator, params, line })
  const crossings = (a: (number | null)[], b: (number | null)[]) => {
    let n = 0
    for (let i = 1; i < a.length; i++) {
      const [x0, y0, x1, y1] = [a[i - 1], b[i - 1], a[i], b[i]]
      if (x0 !== null && y0 !== null && x1 !== null && y1 !== null && Math.sign(x1 - y1) !== Math.sign(x0 - y0)) n++
    }
    return n
  }
  // Five sessions of 5-minute bars of three stocks, plus warm-up.
  const sets: Bar[][] = ['WIPRO', 'INFY', 'HDFC BANK'].map(s => m.getBars(s, '5m', 75 * 5, istTime(tradingDayAfter(DAY, 4), 15 * 60 + 31)))

  it('RSI reaches both oversold (< 30) and overbought (> 70)', () => {
    const all = sets.flatMap(b => indicatorSeries(op('rsi', { period: 14 }), b))
    expect(all.filter(x => x !== null && x < 30).length).toBeGreaterThan(3)
    expect(all.filter(x => x !== null && x > 70).length).toBeGreaterThan(3)
  })

  it('MACD, EMA 9/21, SuperTrend, VWAP and Bollinger all produce real crossings', () => {
    let macdX = 0
    let emaX = 0
    let stX = 0
    let vwapX = 0
    let bbTouch = 0
    for (const b of sets) {
      const close = b.map(x => x.c)
      macdX += crossings(indicatorSeries(op('macd', { fast: 12, slow: 26, signal: 9 }, 'macd'), b), indicatorSeries(op('macd', { fast: 12, slow: 26, signal: 9 }, 'signal'), b))
      emaX += crossings(indicatorSeries(op('ema', { period: 9 }), b), indicatorSeries(op('ema', { period: 21 }), b))
      stX += crossings(close, indicatorSeries(op('supertrend', { period: 10, multiplier: 3 }), b))
      vwapX += crossings(close, indicatorSeries(op('vwap'), b))
      const lower = indicatorSeries(op('bbands', { period: 20, stdDev: 2 }, 'lower'), b)
      bbTouch += b.filter((x, i) => lower[i] !== null && x.l <= lower[i]!).length
    }
    // Over 15 stock-sessions: several of each, not one per bar (that would be noise, not regimes).
    for (const [name, n] of Object.entries({ macdX, emaX, stX, vwapX, bbTouch })) {
      expect(n, name).toBeGreaterThan(5)
      expect(n, name).toBeLessThan(15 * 40)
    }
  })

  it('each sample strategy is valid, and the showcase strategies match on the default seed through core explainEntry', () => {
    const matches = (spec: StrategySpec, days: number) => {
      const step = spec.conditions[0].timeframe === '1m' ? 1 : 5
      let n = 0
      let seen: (number | null)[] = []
      for (let k = 0; k < days; k++) {
        const day = tradingDayAfter(DAY, k)
        for (let t = istTime(day, 9 * 60 + 15 + step); t < istTime(day, 15 * 60); t += step * MINUTE_MS) {
          const conditionBars = spec.conditions.map(c => ({ [c.symbol]: m.getBars(c.symbol, c.timeframe, historyFor(c), t + 2000) }))
          const r = explainEntry(spec, { conditionBars, isFirstCheck: false, seenEventBars: seen })
          seen = r.eventBars
          if (r.pass) n++
        }
      }
      return n
    }
    for (const s of DEMO_STRATEGIES) expect(errorsOf(validateSpec(s.spec, INSTRUMENTS)), s.name).toEqual([])
    const [rsiVwap, ema, bb] = DEMO_STRATEGIES
    expect(matches(ema.spec, 5)).toBeGreaterThanOrEqual(3)
    expect(matches(bb.spec, 5)).toBeGreaterThanOrEqual(2)
    // RSI < 30 while above VWAP is rare by nature; it still happens within a week.
    expect(matches(rsiVwap.spec, 5)).toBeGreaterThanOrEqual(1)
  })
})
