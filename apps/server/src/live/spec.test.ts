import { describe, expect, it } from 'vitest'
import { INSTRUMENTS, errorsOf, exitLevels, validateSpec } from '@nct/core'
import { immediateBuySpec } from './spec'

const errors = (tp: number, sl: number) => errorsOf(validateSpec(immediateBuySpec('WIPRO', tp, sl), INSTRUMENTS)).map(i => i.path)

describe('immediateBuySpec', () => {
  it('builds a valid immediate BUY with the default 0.3% exits', () => {
    const spec = immediateBuySpec('WIPRO')
    expect(spec).toMatchObject({ entryMode: 'immediate', conditions: [], action: { side: 'BUY', symbol: 'WIPRO' }, exits: { takeProfitPct: 0.3, stopLossPct: 0.3 } })
    expect(errors(0.3, 0.3)).toEqual([])
    const levels = exitLevels('BUY', 500, spec.exits)
    expect(levels.targetPrice).toBeCloseTo(501.5, 6)
    expect(levels.stopPrice).toBeCloseTo(498.5, 6)
  })

  it('core accepts exits from 0.01% to 100% and rejects the rest', () => {
    expect(errors(0.01, 100)).toEqual([])
    expect(errors(0.009, 0.3)).toEqual(['exits.takeProfitPct'])
    expect(errors(0.3, 100.5)).toEqual(['exits.stopLossPct'])
    expect(errors(Number.NaN, 0)).toEqual(['exits.takeProfitPct', 'exits.stopLossPct'])
  })
})
