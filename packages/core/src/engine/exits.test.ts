import { describe, expect, it } from 'vitest'
import { ceilToTick, exitLevels, floorToTick, onTick } from './exits'

describe('exitLevels', () => {
  it('long: target above, stop below; short: the reverse; null when off', () => {
    expect(exitLevels('BUY', 500, { takeProfitPct: 4, stopLossPct: 2 })).toEqual({ targetPrice: 520, stopPrice: 490 })
    expect(exitLevels('SELL', 500, { takeProfitPct: 4, stopLossPct: 2 })).toEqual({ targetPrice: 480, stopPrice: 510 })
    expect(exitLevels('BUY', 500, { takeProfitPct: null, stopLossPct: null })).toEqual({ targetPrice: null, stopPrice: null })
  })
})

describe('ticks', () => {
  it('floors and ceils onto the grid in whole paise', () => {
    expect(floorToTick(500.499, 0.05)).toBe(500.45)
    expect(ceilToTick(500.401, 0.05)).toBe(500.45)
    expect(ceilToTick(500.45, 0.05)).toBe(500.45)
    expect(floorToTick(0.3, 0.1)).toBe(0.3)
    expect(ceilToTick(1234.5, 0.1)).toBe(1234.5)
    expect(onTick(480.05, 0.05)).toBe(true)
    expect(onTick(480.03, 0.05)).toBe(false)
  })
})
