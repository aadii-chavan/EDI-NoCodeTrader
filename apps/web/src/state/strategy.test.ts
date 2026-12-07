import { describe, expect, it } from 'vitest'
import {
  INSTRUMENTS, SAMPLE_STRATEGIES, createStrategy, defaultSpec, displayName, duplicateStrategy,
  removeStrategy, renameStrategy, specHash, strategySentence, updateSpec, validateSpec, draftOf,
  setSymbol, parseStrategy, numIN, rupees, DEFAULT_PAPER_CAPITAL,
} from '@nct/core'
import type { Strategy, StrategySpec } from '@nct/core'
import { formFromSpec, parseRupees, riskInput, specFromForm } from './strategyForm'

const T0 = 1_000
const draft = (over: Partial<Strategy> = {}): Strategy => ({ ...createStrategy({ id: 's1', now: T0 }), ...over })
const spec = (over: Partial<StrategySpec> = {}): StrategySpec => ({ ...defaultSpec(), ...over })
const paths = (s: StrategySpec, sev: 'error' | 'warning' = 'error') =>
  validateSpec(s, INSTRUMENTS).filter(i => i.severity === sev).map(i => i.path)

describe('specHash', () => {
  it('covers the whole spec, not only the conditions', () => {
    const a = spec()
    expect(specHash(a)).toBe(specHash(structuredClone(a)))
    expect(specHash({ ...a, riskCeiling: 6000 })).not.toBe(specHash(a))
    expect(specHash({ ...a, exits: { takeProfitPct: null, stopLossPct: 2 } })).not.toBe(specHash(a))
    expect(specHash({ ...a, action: { ...a.action, side: 'SELL' } })).not.toBe(specHash(a))
    expect(specHash({ ...a, window: { start: '09:30', end: '14:00', days: [1] } })).not.toBe(specHash(a))
  })

  it('ignores key order', () => {
    const a = spec()
    const reordered = Object.fromEntries(Object.entries(a).reverse()) as StrategySpec
    expect(specHash(reordered)).toBe(specHash(a))
  })

  it('is a 64-bit hex hash, distinct for many near-identical specs', () => {
    expect(specHash(spec())).toMatch(/^[0-9a-f]{16}$/)
    const seen = new Set<string>()
    for (let r = 1; r <= 5000; r++) seen.add(specHash(spec({ riskCeiling: r })))
    expect(seen.size).toBe(5000)
  })

  it('excludes the name (it is not part of the spec)', () => {
    const s = draft()
    expect(specHash(renameStrategy(s, 'Other', T0).spec)).toBe(specHash(s.spec))
  })
})

describe('strategy helpers', () => {
  it('creates drafts with no run and no Algo-ID', () => {
    const s = draft()
    expect(s).toMatchObject({ status: 'draft', paper: null, live: null, algoId: null, createdAt: T0 })
    expect(displayName(s)).toBe('RELIANCE strategy')
  })

  it('duplicates as a fresh draft', () => {
    const live = draft({ status: 'live', algoId: 'X', name: 'Mine' })
    const copy = duplicateStrategy(live, 's2', 2_000)
    expect(copy).toMatchObject({ id: 's2', status: 'draft', paper: null, algoId: null, name: 'Mine (copy)' })
    expect(copy.spec).toEqual(live.spec)
    expect(copy.spec).not.toBe(live.spec)
  })

  it('renames in any status', () => {
    expect(renameStrategy(draft({ status: 'live' }), 'New', 5).name).toBe('New')
  })

  it('only updates the spec of drafts', () => {
    const next = spec({ riskCeiling: 9000 })
    expect(updateSpec(draft(), next, 5).spec.riskCeiling).toBe(9000)
    for (const status of ['paper_running', 'paper_complete', 'live', 'paused'] as const) {
      const s = draft({ status })
      expect(updateSpec(s, next, 5)).toBe(s)
    }
  })

  it('refuses to remove live, paused or paper-running strategies', () => {
    for (const status of ['live', 'paused', 'paper_running'] as const) {
      const list = [draft({ status })]
      expect(removeStrategy(list, 's1')).toBe(list)
    }
    expect(removeStrategy([draft({ status: 'paper_complete' })], 's1')).toEqual([])
  })

  it('writes one sentence for the whole spec', () => {
    const text = strategySentence(spec({ window: { start: '09:30', end: '14:00', days: [1, 3] } }))
      .map(p => p.t).join('')
    expect(text).toBe('When RELIANCE price crosses above ₹2,850 on the daily chart between 09:30–14:00 on Mon, Wed, buy a volatility-adjusted quantity of RELIANCE, risking no more than ₹5,000 on the trade. Exit at +4% profit or −2% loss.')
  })
})

describe('validateSpec', () => {
  it('accepts the default spec and every sample', () => {
    expect(paths(spec())).toEqual([])
    for (const s of SAMPLE_STRATEGIES) expect(paths(s.spec)).toEqual([])
  })

  it('reports condition errors with a path', () => {
    const bad = spec()
    bad.conditions = [{ ...bad.conditions[0], symbol: '' }]
    expect(paths(bad)).toContain('conditions.0.symbol')
  })

  it('rejects symbols that are not listed', () => {
    const s = spec({ action: { side: 'BUY', symbol: 'ACME', sizing: { mode: 'auto' } } })
    s.conditions = [{ ...s.conditions[0], symbol: 'ZZZ' }]
    expect(paths(s)).toEqual(expect.arrayContaining(['action.symbol', 'conditions.0.symbol']))
  })

  it('checks quantity, exits, money and the time window', () => {
    expect(paths(spec({ action: { side: 'BUY', symbol: 'TCS', sizing: { mode: 'fixed', qty: 0 } } }))).toContain('action.sizing.qty')
    expect(paths(spec({ action: { side: 'BUY', symbol: 'TCS', sizing: { mode: 'fixed', qty: 2.5 } } }))).toContain('action.sizing.qty')
    expect(paths(spec({ exits: { takeProfitPct: 0, stopLossPct: 101 } }))).toEqual(['exits.takeProfitPct', 'exits.stopLossPct'])
    expect(paths(spec({ exits: { takeProfitPct: null, stopLossPct: null } }))).toEqual([])
    expect(paths(spec({ riskCeiling: 0 }))).toContain('riskCeiling')
    expect(paths(spec({ riskCeiling: 600000 }))).toContain('riskCeiling')
    expect(paths(spec({ paperCapital: 0 }))).toContain('paperCapital')
    expect(paths(spec({ window: { start: '14:00', end: '10:00', days: [] } }))).toEqual(['window.end', 'window.days'])
  })

  it('limits conditions to three and requires one in condition mode', () => {
    const c = spec().conditions[0]
    expect(paths(spec({ conditions: [c, c, c, c] }))).toContain('conditions')
    expect(paths(spec({ conditions: [] }))).toContain('conditions')
    expect(paths(spec({ conditions: [], entryMode: 'immediate' }))).toEqual([])
  })

  it('warns about AND-ed events, daily-only and mixed timeframes', () => {
    const c = spec().conditions[0]
    const fast = { ...c, timeframe: '5m' as const }
    expect(paths(spec({ conditions: [c, { ...c, symbol: 'TCS' }] }), 'warning')).toEqual(expect.arrayContaining(['join', 'conditions']))
    expect(validateSpec(spec(), INSTRUMENTS).find(i => i.severity === 'warning')?.message).toMatch(/about 3 checks/)
    expect(validateSpec(spec({ conditions: [c, fast], join: 'OR' }), INSTRUMENTS).map(i => i.message).join(' ')).toMatch(/fastest one \(5 min\)/)
    expect(paths(spec({ conditions: [c, { ...c, symbol: 'TCS' }], join: 'OR' }), 'warning')).not.toContain('join')
  })
})

describe('symbols, windows and the risk input (phase 2)', () => {
  it('normalises condition and action symbols at every entry point', () => {
    const d = setSymbol(draftOf(spec().conditions[0]), 1, 'icici bank')
    expect(d.cond.symbol).toBe('ICICI BANK')
    const form = { ...formFromSpec(spec()), conds: [setSymbol(draftOf(spec().conditions[0]), 1, ' tcs ')], actionSymbol: ' tcs ' }
    const out = specFromForm(form, spec())
    expect(out.conditions[0].symbol).toBe('TCS')
    expect(out.action.symbol).toBe('TCS')
    // stored data is normalised on load
    const raw = { ...createStrategy({ id: 'x', now: 1 }) }
    raw.spec = { ...raw.spec, conditions: [{ ...raw.spec.conditions[0], symbol: ' reliance ' }], action: { ...raw.spec.action, symbol: 'reliance' } }
    const loaded = parseStrategy(raw)!
    expect(loaded.spec.conditions[0].symbol).toBe('RELIANCE')
    expect(loaded.spec.action.symbol).toBe('RELIANCE')
  })

  it('validates symbols exactly as the engine looks them up', () => {
    const lower = spec()
    lower.conditions = [{ ...lower.conditions[0], symbol: 'tcs' }]
    expect(paths(lower)).toContain('conditions.0.symbol')
    expect(paths(spec({ action: { side: 'BUY', symbol: 'tcs', sizing: { mode: 'auto' } } }))).toContain('action.symbol')
    expect(paths(spec())).toEqual([])
  })

  it('checks window days and market-hours overlap', () => {
    const win = (start: string, end: string, days = [1, 2, 3, 4, 5]) => spec({ window: { start, end, days } })
    expect(paths(win('09:30', '14:00', [0]))).toContain('window.days')
    expect(paths(win('09:30', '14:00', [6]))).toContain('window.days')
    expect(paths(win('09:30', '14:00', [1, 5]))).toEqual([])
    expect(paths(win('16:00', '17:00'))).toContain('window.start')
    expect(paths(win('08:00', '09:15'))).toContain('window.start')
    expect(paths(win('15:15', '15:30'))).toContain('window.start')
    expect(paths(win('08:00', '09:30'))).toEqual([])
  })

  it('warns when a daily-only window excludes the 09:16 check, and always about intraday square-off', () => {
    const daily = spec() // the default condition is on the daily chart
    expect(paths(daily, 'warning')).toContain('intraday')
    expect(paths({ ...daily, window: { start: '10:00', end: '12:00', days: [1, 2, 3, 4, 5] } }, 'warning')).toContain('window')
    expect(paths({ ...daily, window: { start: '09:15', end: '12:00', days: [1, 2, 3, 4, 5] } }, 'warning')).not.toContain('window')
    expect(validateSpec(daily, INSTRUMENTS).map(i => i.message).join(' ')).toMatch(/close at 15:15/)
  })

  it('takes whole rupees for the risk ceiling and never drops a decimal point', () => {
    expect(parseRupees('2500.5')).toBe(2501)
    expect(parseRupees('2500.4')).toBe(2500)
    expect(parseRupees('2,500')).toBe(2500)
    expect(parseRupees('₹ 10,000')).toBe(10000)
    expect(parseRupees('abc')).toBe(0)
    expect(parseRupees('')).toBe(0)
    expect(parseRupees('-5')).toBe(0)
    expect(paths(spec({ riskCeiling: 2500.5 }))).toContain('riskCeiling')
  })

  it('refuses absurd risk values as they are typed', () => {
    const cap = DEFAULT_PAPER_CAPITAL // ₹5,00,000
    expect(riskInput('20,000', cap)).toEqual({ ok: true, risk: 20000 })
    expect(riskInput('₹ 2,500.6', cap)).toEqual({ ok: true, risk: 2501 })
    expect(riskInput('', cap)).toEqual({ ok: true, risk: 0 })
    expect(riskInput('5,00,000', cap)).toEqual({ ok: true, risk: cap })
    expect(riskInput('5,00,001', cap)).toMatchObject({ ok: false, message: expect.stringMatching(/more than the ₹5,00,000 paper capital/) })
    expect(riskInput('25,00,90,99,999', cap)).toMatchObject({ ok: false })
    for (const bad of ['abc', '-5', '1e9', '2..5', '12a']) expect(riskInput(bad, cap)).toMatchObject({ ok: false })
  })

  it('a runaway risk value can no longer be typed in (the ₹25,00,90,99,999 bug)', () => {
    // The old input re-formatted every keystroke, so the caret jumped to the end and
    // further digits were appended. Replaying that: the value now stops at the cap.
    let risk = 25000
    let shown = numIN(risk, 0, 0)
    shown = shown.slice(0, 5) + '9' + shown.slice(5) // one digit typed mid-number
    for (const key of ['', '0', '9', '9', '9', '9', '9']) {
      const r = riskInput(shown + key, DEFAULT_PAPER_CAPITAL)
      if (r.ok) risk = r.risk
      shown = numIN(risk, 0, 0)
    }
    expect(risk).toBeLessThanOrEqual(DEFAULT_PAPER_CAPITAL)
    expect(shown).not.toBe('25,00,90,99,999')
    // Core validation still rejects anything above the paper capital that reaches a spec.
    expect(paths(spec({ riskCeiling: 25009099999 }))).toContain('riskCeiling')
  })

  it('formats numbers en-IN without depending on the environment', () => {
    expect(numIN(1234567.5, 2, 2)).toBe('12,34,567.50')
    expect(numIN(999, 0, 2)).toBe('999')
    expect(numIN(-0.004, 0, 2)).toBe('0')
    expect(numIN(-1500.256, 0, 2)).toBe('-1,500.26')
    expect(rupees(2850.1)).toBe('₹2,850.10')
  })
})
