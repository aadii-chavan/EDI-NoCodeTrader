import { describe, expect, it } from 'vitest'
import { createStrategy, transition, INSTRUMENTS, FixtureFeed } from '@nct/core'
import type { Strategy } from '@nct/core'
import type { AppState } from './types'
import { initialState, newDraft, saveDraftOf, withSpec } from './useApp'
import { SAVE_TEXT, isListed, persistable, renameSaved, saveStateOf } from './drafts'
import { loadUserStrategies } from './userData'
import { saveStrategies } from './strategyStore'

const NOW = Date.parse('2026-09-14T06:00:00Z')
const session = { name: 'Ana', email: 'ana@x.com', broker: 'Dhan', connectedAt: NOW }
const start = (strategies: Strategy[] = []): AppState =>
  initialState({}, session, { strategies, note: '' }, 'ana@x.com', NOW)
const apply = (s: AppState, p: Partial<AppState>): AppState => ({ ...s, ...p })
const sel = (s: AppState) => s.strategies.find(x => x.id === s.selectedId)!
const memStorage = () => {
  const m = new Map<string, string>()
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }
}

describe('Save draft', () => {
  it('a new draft is not stored or listed until saved, then appears with "Saved"', () => {
    let s = apply(start(), newDraft(start()))
    const id = s.selectedId!
    expect(saveStateOf(sel(s), s.unsaved)).toBe('new')
    expect(persistable(s.strategies, s.unsaved)).toEqual([])
    expect(isListed(sel(s), s.unsaved)).toBe(false)

    s = withSpec(s, { actionSymbol: 'TCS' })
    expect(sel(s).spec.action.symbol).toBe('TCS')
    expect(persistable(s.strategies, s.unsaved)).toEqual([])

    s = apply(s, saveDraftOf(s))
    expect(saveStateOf(sel(s), s.unsaved)).toBe('saved')
    expect(s.savedFlash).toBe(id)
    expect(s.saveTick).toBe(1)
    expect(SAVE_TEXT.saved).toBe('Saved')
    expect(persistable(s.strategies, s.unsaved).map(x => [x.id, x.spec.action.symbol])).toEqual([[id, 'TCS']])
    expect(isListed(sel(s), s.unsaved)).toBe(true)

    // What is stored loads back (another visit).
    const st = memStorage()
    saveStrategies('ana@x.com', persistable(s.strategies, s.unsaved), st)
    expect(loadUserStrategies('ana@x.com', NOW, st).strategies.map(x => x.spec.action.symbol)).toEqual(['TCS'])
  })

  it('edits after a save stay unsaved (storage keeps the saved version) until saved again', () => {
    let s = apply(start(), newDraft(start()))
    s = withSpec(s, { actionSymbol: 'TCS' })
    s = apply(s, saveDraftOf(s))
    s = withSpec(s, { actionSymbol: 'WIPRO' })
    expect(saveStateOf(sel(s), s.unsaved)).toBe('unsaved')
    expect(s.savedFlash).toBeNull()
    expect(isListed(sel(s), s.unsaved)).toBe(true)
    expect(persistable(s.strategies, s.unsaved)[0].spec.action.symbol).toBe('TCS')
    s = apply(s, saveDraftOf(s))
    expect(persistable(s.strategies, s.unsaved)[0].spec.action.symbol).toBe('WIPRO')
  })

  it('a strategy loaded from storage starts saved; a card rename reaches the saved version', () => {
    const a = createStrategy({ id: 'a', now: NOW })
    let s = start([a])
    expect(saveStateOf(a, s.unsaved)).toBe('saved')
    expect(persistable(s.strategies, s.unsaved)).toEqual([a])
    s = { ...s, selectedId: 'a' }
    s = withSpec(s, { actionSymbol: 'INFY' })
    const unsaved = renameSaved(s.unsaved, 'a', 'Renamed', NOW + 1)
    expect(persistable(s.strategies, unsaved)[0]).toMatchObject({ name: 'Renamed', spec: { action: { symbol: a.spec.action.symbol } } })
  })

  it('a lifecycle action saves the strategy as it is (unchanged behaviour)', () => {
    const feed = new FixtureFeed(INSTRUMENTS)
    let s = apply(start(), newDraft(start()))
    const r = transition(sel(s), { type: 'start_paper' }, { now: NOW, instruments: INSTRUMENTS, newAlgoId: () => 'X', feed })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    s = { ...s, strategies: s.strategies.map(x => (x.id === r.strategy.id ? r.strategy : x)) }
    // Not a draft any more: stored and listed even though it was never saved as a draft.
    expect(persistable(s.strategies, s.unsaved).map(x => x.status)).toEqual(['paper_running'])
    expect(isListed(sel(s), s.unsaved)).toBe(true)
  })

  it('Save draft does nothing on a strategy that is not a draft', () => {
    const a = { ...createStrategy({ id: 'a', now: NOW }), status: 'paper_complete' as const }
    expect(saveDraftOf({ ...start([a]), selectedId: 'a' })).toEqual({})
  })
})
