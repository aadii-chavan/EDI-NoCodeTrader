import { describe, expect, it } from 'vitest'
import { INSTRUMENTS } from '../data/instruments'
import { SAMPLE_STRATEGIES } from '../data/mock'
import {
  createStrategy, defaultSpec, displayName, duplicateStrategy, removeStrategy, renameStrategy,
  specHash, strategySentence, updateSpec,
} from './strategy'
import type { Strategy, StrategySpec } from './strategy'
import { STORE_VERSION, localStrategyRepo, memoryStrategyRepo } from './strategyStore'
import { validateSpec } from './strategyValidate'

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

describe('strategy store', () => {
  const fakeStorage = () => {
    const m = new Map<string, string>()
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m }
  }

  it('round-trips through storage with a version', () => {
    const st = fakeStorage()
    const repo = localStrategyRepo(st)
    repo.create(draft())
    repo.update(renameStrategy(draft(), 'Renamed', 2))
    expect(repo.get('s1')?.name).toBe('Renamed')
    expect(JSON.parse(st.m.get('nct.strategies')!).version).toBe(STORE_VERSION)
    repo.remove('s1')
    expect(repo.list()).toEqual([])
  })

  it('ignores corrupt or other-version data, and survives a throwing storage', () => {
    const st = fakeStorage()
    st.setItem('nct.strategies', '{not json')
    expect(localStrategyRepo(st).list()).toEqual([])
    st.setItem('nct.strategies', JSON.stringify({ version: 99, strategies: [draft()] }))
    expect(localStrategyRepo(st).list()).toEqual([])
    const broken = { getItem: () => { throw new Error('denied') }, setItem: () => { throw new Error('denied') } }
    const repo = localStrategyRepo(broken)
    expect(() => repo.create(draft())).not.toThrow()
    expect(repo.list()).toEqual([])
  })

  it('has an in-memory implementation', () => {
    const repo = memoryStrategyRepo()
    repo.create(draft())
    expect(repo.list()).toHaveLength(1)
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
