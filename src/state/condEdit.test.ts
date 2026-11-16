import { describe, expect, it } from 'vitest'
import { defaultCondition } from './conditions'
import type { Condition } from './conditions'
import {
  draftIssues, draftOf, fieldText, pickCompare, pickComparator, pickLeft, pickRight, pickTimeframe,
  setNumber,
} from './condEdit'

const start = () => draftOf({
  kind: 'rule', symbol: 'RELIANCE', timeframe: '1D',
  left: { kind: 'indicator', indicator: 'price', params: {} },
  comparator: 'crosses_above',
  right: { kind: 'value', value: 2850 },
})
const rule = (d: ReturnType<typeof start>) => d.cond as Condition

describe('condition editing', () => {
  it('applies smart defaults when the left operand changes', () => {
    const d = pickLeft(start(), 'rsi', 2850)
    expect(rule(d)).toMatchObject({ comparator: 'is_below', right: { kind: 'value', value: 30 } })
    expect(rule(pickLeft(d, 'price', 2850))).toMatchObject({
      comparator: 'crosses_above', right: { kind: 'value', value: 2850 },
    })
    expect(rule(pickLeft(start(), 'ema', 2850)).right).toMatchObject({ indicator: 'ema', params: { period: 50 } })
  })

  it('remembers the last rule per indicator', () => {
    let d = pickLeft(start(), 'rsi', 2850)
    d = setNumber(d, 'right.value', '25')
    d = pickLeft(d, 'macd', 2850)
    d = pickLeft(d, 'rsi', 2850)
    expect(rule(d).right).toEqual({ kind: 'value', value: 25 })
  })

  it('keeps blank input out of the model and reports it', () => {
    const d = setNumber(start(), 'right.value', '')
    expect(rule(d).right).toEqual({ kind: 'value', value: 2850 })
    expect(draftIssues(d)['right.value']).toBe('Required.')
    expect(fieldText(d, 'right.value')).toBe('')
    expect(fieldText(start(), 'right.value')).toBe('2,850')
  })

  it('validates params typed out of range', () => {
    let d = pickRight(start(), 'ema', 2850)
    d = setNumber(d, 'right.period', '1')
    expect(rule(d).right).toMatchObject({ params: { period: 1 } })
    expect(draftIssues(d)['right.period']).toMatch(/between 2 and 500/)
  })

  it('switches the right operand for percent and converge comparators', () => {
    const pct = pickComparator(start(), 'rises_by_pct', 2850)
    expect(rule(pct)).toMatchObject({ right: { kind: 'value', value: 2 }, lookback: 1 })
    const back = pickComparator(pct, 'is_above', 2850)
    expect(rule(back).lookback).toBeUndefined()
    expect(rule(back).right).toMatchObject({ kind: 'indicator', indicator: 'ema' })
    const conv = pickComparator(start(), 'converges_with', 2850)
    expect(rule(conv)).toMatchObject({ tolerancePct: 0.5, right: { kind: 'indicator' } })
  })

  it('picks a distinct partner when the right side repeats the left indicator', () => {
    const d = pickRight(draftOf(defaultCondition('TCS', 'macd', 1)), 'value', 1)
    expect(rule(pickRight(d, 'macd', 1)).right).toMatchObject({ line: 'signal' })
  })

  it('drops raw text for inputs that no longer exist', () => {
    let d = setNumber(start(), 'right.value', 'abc')
    d = pickRight(d, 'sma', 2850)
    expect(d.text).toEqual({})
  })

  it('flags VWAP on the daily chart until an intraday timeframe is picked', () => {
    const d = pickRight(start(), 'vwap', 2850)
    expect(draftIssues(d).timeframe).toMatch(/intraday/)
    expect(draftIssues(pickTimeframe(d, '15m'))).toEqual({})
  })

  it('round-trips through compare mode', () => {
    const d = pickCompare(pickLeft(start(), 'rsi', 2850), 'TCS')
    expect(d.cond).toMatchObject({ kind: 'compare', symbol: 'RELIANCE', symbol2: 'TCS', pct: 2 })
    expect(rule(pickLeft(d, 'rsi', 2850)).comparator).toBe('is_below')
  })
})
