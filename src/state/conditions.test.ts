import { describe, expect, it } from 'vitest'
import { STRATS } from '../data/mock'
import {
  COMPARATORS, INDICATORS, conditionsSentence, defaultCondition, defaultOperand, defaultRule,
  hashConditions, indicatorLabel, parseNum, validateCondition,
} from './conditions'
import type { Comparator, Condition, StrategyCondition } from './conditions'

const read = (c: StrategyCondition | StrategyCondition[], joins: ('AND' | 'OR')[] = []) =>
  conditionsSentence(Array.isArray(c) ? c : [c], joins)
    .map(p => (p.pill ? `[${p.t}]` : p.t))
    .join('')

const fields = (c: StrategyCondition) => validateCondition(c).map(i => i.field)

const priceVsEma = (comparator: Comparator, extra: Partial<Condition> = {}): Condition => ({
  kind: 'rule', symbol: 'RELIANCE', timeframe: '1D',
  left: defaultOperand('price'), comparator, right: defaultOperand('ema'), ...extra,
})

describe('defaults per indicator', () => {
  it.each(INDICATORS.map(s => [s.id, s] as const))('%s operand uses registry defaults', (_, spec) => {
    const op = defaultOperand(spec.id)
    for (const p of spec.params) expect(op.params[p.key]).toBe(p.default)
    expect(Object.keys(op.params)).toHaveLength(spec.params.length)
    expect(op.line).toBe(spec.lines?.[0].id)
  })

  it('has the documented defaults', () => {
    expect(defaultOperand('sma').params).toEqual({ period: 20 })
    expect(defaultOperand('ema').params).toEqual({ period: 20 })
    expect(defaultOperand('rsi').params).toEqual({ period: 14 })
    expect(defaultOperand('macd').params).toEqual({ fast: 12, slow: 26, signal: 9 })
    expect(defaultOperand('bbands').params).toEqual({ period: 20, stdDev: 2 })
    expect(defaultOperand('supertrend').params).toEqual({ period: 10, multiplier: 3 })
    expect(defaultOperand('atr').params).toEqual({ period: 14 })
    expect(defaultOperand('stoch').params).toEqual({ k: 14, d: 3, smooth: 3 })
    expect(defaultOperand('price').params).toEqual({})
    expect(defaultOperand('vwap').params).toEqual({})
  })

  it.each(INDICATORS.map(s => [s.id] as const))('%s default rule is valid', id => {
    const tf = id === 'vwap' ? '15m' : '1D'
    expect(validateCondition(defaultCondition('TCS', id, 4120, tf))).toEqual([])
  })

  it('picks the smart defaults from the brief', () => {
    expect(defaultRule('rsi', 1000)).toMatchObject({ comparator: 'is_below', right: { kind: 'value', value: 30 } })
    expect(defaultRule('price', 1000)).toMatchObject({
      comparator: 'crosses_above', right: { kind: 'indicator', indicator: 'ema', params: { period: 20 } },
    })
    expect(defaultRule('volume', 1000).right).toMatchObject({ indicator: 'avg_volume', multiplier: 2 })
  })
})

describe('validation', () => {
  it('accepts a well-formed condition', () => {
    expect(validateCondition(priceVsEma('crosses_above'))).toEqual([])
  })

  it('checks params against min/max and integers', () => {
    const at = (period: number) => fields(priceVsEma('crosses_above', {
      right: { kind: 'indicator', indicator: 'ema', params: { period } },
    }))
    expect(at(1)).toContain('right.period')
    expect(at(501)).toContain('right.period')
    expect(at(20.5)).toContain('right.period')
    expect(at(2)).toEqual([])
    expect(at(500)).toEqual([])
  })

  it('flags missing params and lines', () => {
    const c = priceVsEma('crosses_above', { right: { kind: 'indicator', indicator: 'ema', params: {} } })
    expect(validateCondition(c)[0]).toEqual({ field: 'right.period', message: 'Period is required.' })
    const m: Condition = {
      ...priceVsEma('crosses_above'),
      left: { ...defaultOperand('macd'), line: undefined },
      right: defaultOperand('macd', { line: 'signal' }),
    }
    expect(fields(m)).toContain('left.line')
  })

  it('requires MACD slow > fast', () => {
    const c: Condition = {
      ...priceVsEma('crosses_above'),
      left: defaultOperand('macd', { params: { fast: 30, slow: 26 } }),
      right: defaultOperand('macd', { line: 'signal' }),
    }
    expect(fields(c)).toContain('left.slow')
  })

  it('blocks VWAP on the daily chart only', () => {
    const c = priceVsEma('is_above', { right: defaultOperand('vwap') })
    expect(validateCondition(c)).toEqual([
      { field: 'timeframe', message: expect.stringContaining('intraday') },
    ])
    expect(validateCondition({ ...c, timeframe: '5m' })).toEqual([])
  })

  it('requires a symbol', () => {
    expect(fields({ ...priceVsEma('crosses_above'), symbol: '  ' })).toEqual(['symbol'])
  })

  it('percent moves need a fixed percentage and a valid lookback', () => {
    expect(fields(priceVsEma('rises_by_pct', { lookback: 1 }))).toContain('right')
    const ok = priceVsEma('rises_by_pct', { right: { kind: 'value', value: 2 }, lookback: 3 })
    expect(validateCondition(ok)).toEqual([])
    expect(fields({ ...ok, lookback: 0 })).toEqual(['lookback'])
  })

  it('converges with needs an indicator and a tolerance in range', () => {
    expect(fields(priceVsEma('converges_with', { right: { kind: 'value', value: 1 } }))).toContain('right')
    expect(fields(priceVsEma('converges_with', { tolerancePct: 50 }))).toEqual(['tolerancePct'])
    const rsi: Condition = { ...defaultCondition('TCS', 'rsi', 1), comparator: 'converges_with' }
    expect(fields(rsi)).toContain('comparator')
  })

  it('rejects different scales and identical sides', () => {
    expect(fields(priceVsEma('is_above', { right: defaultOperand('rsi') }))).toContain('right')
    expect(fields(priceVsEma('is_above', { right: defaultOperand('price') }))).toContain('right')
  })

  it('keeps 0–100 levels in range for percent indicators', () => {
    const c: Condition = { ...defaultCondition('TCS', 'rsi', 1), right: { kind: 'value', value: 120 } }
    expect(fields(c)).toEqual(['right.value'])
  })

  it('validates compare conditions', () => {
    const c: StrategyCondition = {
      kind: 'compare', symbol: 'TCS', symbol2: 'tcs', comparator: 'rises_by_pct', pct: 0, timeframe: '1D',
    }
    expect(fields(c)).toEqual(['symbol2', 'pct'])
  })

  it('parses typed numbers', () => {
    expect(parseNum('2,850')).toBe(2850)
    expect(parseNum(' 0.5 ')).toBe(0.5)
    expect(parseNum('')).toBeNull()
    expect(parseNum('12a')).toBeNull()
  })
})

describe('sentences', () => {
  const sentences: Record<Comparator, string> = {
    crosses_above: '[RELIANCE] [price] crosses above its [EMA(20)] on the daily chart',
    crosses_below: '[RELIANCE] [price] crosses below its [EMA(20)] on the daily chart',
    is_above: '[RELIANCE] [price] is above its [EMA(20)] on the daily chart',
    is_below: '[RELIANCE] [price] is below its [EMA(20)] on the daily chart',
    rises_by_pct: '[RELIANCE] [price] rises by [2%] over 3 bars on the daily chart',
    falls_by_pct: '[RELIANCE] [price] falls by [2%] over 1 bar on the daily chart',
    converges_with: '[RELIANCE] [price] converges with its [EMA(20)] (within [0.5%]) on the daily chart',
  }

  it.each(COMPARATORS.map(c => [c.id] as const))('%s', id => {
    const pct = id === 'rises_by_pct' || id === 'falls_by_pct'
    const c = priceVsEma(id, pct
      ? { right: { kind: 'value', value: 2 }, lookback: id === 'rises_by_pct' ? 3 : 1 }
      : id === 'converges_with' ? { tolerancePct: 0.5 } : {})
    expect(read(c)).toBe(sentences[id])
  })

  it('formats fixed values by the left operand’s value kind', () => {
    expect(read({ ...defaultCondition('TCS', 'rsi', 1, '15m'), right: { kind: 'value', value: 32 } }))
      .toBe('[TCS] [RSI(14)] is below [32] on the 15-minute chart')
    expect(read(priceVsEma('crosses_above', { right: { kind: 'value', value: 2850 } })))
      .toBe('[RELIANCE] [price] crosses above [₹2,850] on the daily chart')
  })

  it('labels lines and multipliers', () => {
    expect(indicatorLabel(defaultOperand('bbands', { line: 'lower' }))).toBe('lower Bollinger Band(20, 2)')
    expect(indicatorLabel(defaultOperand('macd'))).toBe('MACD(12, 26, 9)')
    expect(indicatorLabel(defaultOperand('macd', { line: 'signal' }))).toBe('MACD(12, 26, 9) signal line')
    expect(indicatorLabel(defaultOperand('stoch', { line: 'd' }))).toBe('Stochastic(14, 3, 3) %D')
    expect(read(defaultCondition('WIPRO', 'volume', 1, '1m')))
      .toBe('[WIPRO] [volume] crosses above [2×] its [average volume(20)] on the 1-minute chart')
  })

  it('names each timeframe when they differ and drops a repeated symbol', () => {
    const a = defaultCondition('TCS', 'rsi', 1, '15m')
    const b = defaultCondition('TCS', 'ema', 1, '1h')
    expect(read([a, b], ['OR'])).toBe(
      '[TCS] [RSI(14)] is below [30] on the 15-minute chart or [EMA(20)] crosses above its [EMA(50)] on the hourly chart',
    )
  })

  it('reads compare conditions', () => {
    expect(read({ kind: 'compare', symbol: 'TCS', symbol2: 'INFY', comparator: 'falls_by_pct', pct: 2, timeframe: '1D' }))
      .toBe('[TCS] underperforms [INFY] by [2%] on the daily chart')
  })
})

describe('sample strategies', () => {
  it('are valid and survive a JSON round trip unchanged', () => {
    for (const s of STRATS) {
      for (const c of s.conditions) expect(validateCondition(c)).toEqual([])
      expect(JSON.parse(JSON.stringify(s.conditions))).toEqual(s.conditions)
    }
  })

  it('generate their sentences from conditions', () => {
    const text = (i: number) => STRATS[i].sentence.map(p => p.t).join('')
    expect(text(0)).toBe('When RELIANCE price crosses above its EMA(20) on the daily chart, buy a volatility-adjusted quantity of RELIANCE, risking no more than ₹20,000 on the trade.')
    expect(text(1)).toMatch(/^When TCS RSI\(14\) is below 32 on the 15-minute chart, /)
  })
})

describe('hashConditions', () => {
  it('ignores key order and changes with content', () => {
    const a = priceVsEma('crosses_above')
    // Same content, keys inserted in reverse order.
    const reordered = Object.fromEntries(Object.entries(a).reverse()) as Condition
    expect(hashConditions([reordered])).toBe(hashConditions([a]))
    expect(hashConditions([{ ...a, timeframe: '1h' }])).not.toBe(hashConditions([a]))
    expect(hashConditions([a, a], ['AND'])).not.toBe(hashConditions([a, a], ['OR']))
  })
})
