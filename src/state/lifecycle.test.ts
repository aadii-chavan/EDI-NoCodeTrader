import { describe, expect, it } from 'vitest'
import { INSTRUMENTS } from '../data/instruments'
import { MINUTE_MS, nextMarketOpen } from '../engine/market'
import { canActivate, isLocked, transition } from './lifecycle'
import type { LifecycleAction } from './lifecycle'
import { createStrategy, defaultSpec, specHash, updateSpec } from './strategy'
import type { Strategy } from './strategy'
import { formFromSpec, specFromForm } from './strategyForm'
import { advanceClock, readPaperSpeed } from './paperClock'
import { advanceRuns } from './usePaperRunner'
import type { AppState } from './types'

const T = Date.parse('2026-09-14T03:45:00Z') // Mon 09:15 IST
const ctx = { now: T, instruments: INSTRUMENTS, newAlgoId: () => 'NCT-0001-AA' }
const draft = () => createStrategy({ id: 's1', now: 0 })
const run = (s: Strategy, ...actions: LifecycleAction[]) =>
  actions.reduce((x, a) => transition(x, a, ctx).strategy, s)
/** A strategy whose paper run has completed (3 full days, matching hash). */
const completed = (): Strategy => {
  const s = run(draft(), { type: 'start_paper' })
  return { ...s, status: 'paper_complete', paper: { ...s.paper!, status: 'complete', tradingDaysCompleted: 3 } }
}

describe('lifecycle', () => {
  it('starts a paper run bound to the spec hash, only without validation errors', () => {
    const s = run(draft(), { type: 'start_paper' })
    expect(s.status).toBe('paper_running')
    expect(s.paper).toMatchObject({ specHash: specHash(s.spec), status: 'running', mode: 'paper', startedAt: T })
    const bad = { ...draft(), spec: { ...defaultSpec(), riskCeiling: 0 } }
    const r = transition(bad, { type: 'start_paper' }, ctx)
    expect(r.ok).toBe(false)
    expect(r.strategy).toBe(bad)
  })

  it('stopping discards the run', () => {
    expect(run(draft(), { type: 'start_paper' }, { type: 'stop_paper' })).toMatchObject({ status: 'draft', paper: null })
  })

  it('only the engine completes a run, and only when it is complete', () => {
    const s = run(draft(), { type: 'start_paper' })
    expect(transition(s, { type: 'paper_completed' }, ctx).ok).toBe(false)
    const done = { ...s, paper: { ...s.paper!, tradingDaysCompleted: 3 } }
    expect(run(done, { type: 'paper_completed' }).status).toBe('paper_complete')
  })

  it('activates only after a complete paper run of this exact spec, and assigns an Algo-ID', () => {
    expect(transition(draft(), { type: 'activate' }, ctx).ok).toBe(false)
    expect(transition(run(draft(), { type: 'start_paper' }), { type: 'activate' }, ctx).ok).toBe(false)
    const short = { ...completed(), paper: { ...completed().paper!, tradingDaysCompleted: 2 } }
    expect(transition(short, { type: 'activate' }, ctx).ok).toBe(false)
    const live = run(completed(), { type: 'activate' })
    expect(live).toMatchObject({ status: 'live', algoId: 'NCT-0001-AA' })
    expect(live.live).toMatchObject({ mode: 'live', status: 'running' })
  })

  it('pauses and resumes without catching up the paused period', () => {
    const live = run(completed(), { type: 'activate' })
    const paused = run(live, { type: 'pause' })
    expect(paused.status).toBe('paused')
    const later = transition(paused, { type: 'resume' }, { ...ctx, now: T + 86_400_000 }).strategy
    expect(later.status).toBe('live')
    expect(later.live!.cursor).toBe(T + 86_400_000)
  })

  it('edit returns to draft and keeps the paper run; re-activation needs the same spec again', () => {
    const live = run(completed(), { type: 'activate' })
    const edited = run(live, { type: 'edit' })
    expect(edited.status).toBe('draft')
    expect(edited.paper?.status).toBe('complete')
    const changed = updateSpec(edited, { ...edited.spec, riskCeiling: 6000 }, 1)
    expect(canActivate(changed, INSTRUMENTS)).toMatchObject({ ok: false })
    expect(canActivate(changed, INSTRUMENTS).reason).toMatch(/changed since its paper run/)
    const restored = updateSpec(changed, { ...changed.spec, riskCeiling: edited.spec.riskCeiling }, 2)
    expect(canActivate(restored, INSTRUMENTS).ok).toBe(true)
    expect(run(restored, { type: 'activate' }).status).toBe('live')
  })

  it('locks paper_running, live and paused', () => {
    expect(isLocked(draft())).toBe(false)
    expect(isLocked(completed())).toBe(false)
    expect(isLocked(run(draft(), { type: 'start_paper' }))).toBe(true)
    const live = run(completed(), { type: 'activate' })
    expect(isLocked(live)).toBe(true)
    expect(isLocked(run(live, { type: 'pause' }))).toBe(true)
    // updateSpec ignores locked strategies
    expect(updateSpec(live, { ...live.spec, riskCeiling: 1 }, 5)).toBe(live)
  })
})

describe('builder form <-> spec', () => {
  it('round-trips a spec', () => {
    const spec = { ...defaultSpec(), window: { start: '09:30', end: '14:00', days: [1, 3, 5] }, join: 'OR' as const,
      action: { side: 'SELL' as const, symbol: 'TCS', sizing: { mode: 'fixed' as const, qty: 7 } },
      exits: { takeProfitPct: null, stopLossPct: 1.5 } }
    expect(specFromForm(formFromSpec(spec), spec)).toEqual(spec)
  })

  it('keeps exits independent of the panel being open', () => {
    const f = { ...formFromSpec(defaultSpec()), exitOpen: false }
    expect(specFromForm(f, defaultSpec()).exits).toEqual({ takeProfitPct: 4, stopLossPct: 2 })
  })

  it('turns unparseable numbers into a validation error rather than NaN', () => {
    const f = { ...formFromSpec(defaultSpec()), tp: 'abc' }
    expect(specFromForm(f, defaultSpec()).exits.takeProfitPct).toBe(0)
  })
})

describe('paper clock and runner', () => {
  it('reads ?paperSpeed only in development', () => {
    expect(readPaperSpeed('?paperSpeed=120', true)).toBe(120)
    expect(readPaperSpeed('?paperSpeed=120', false)).toBe(1)
    expect(readPaperSpeed('?paperSpeed=abc', true)).toBe(1)
  })

  it('compresses time and skips closed periods', () => {
    expect(advanceClock(T, 1000, 60)).toBe(T + 60_000)
    const fri = Date.parse('2026-09-18T09:55:00Z') // Fri 15:25 IST
    expect(advanceClock(fri, 1000, 600)).toBe(nextMarketOpen(fri + 600_000)) // jumps to Mon 09:15
    expect(advanceClock(T, 1000, 1)).toBe(T + 1000)
  })

  const state = (strategies: Strategy[], extra: Partial<AppState> = {}) =>
    ({ strategies, allPaused: false, now: T, ...extra }) as AppState

  it('advances a paper run to completion and moves it to paper_complete', () => {
    const s = run(draft(), { type: 'start_paper' })
    const out = advanceRuns(state([s]), Date.parse('2026-09-17T12:00:00Z'), false)
    expect(out.strategies[0].status).toBe('paper_complete')
    expect(out.strategies[0].paper?.tradingDaysCompleted).toBe(3)
  })

  it('does not step paused strategies, and skips live runs while everything is deactivated', () => {
    const live = run(completed(), { type: 'activate' })
    const paused = run(live, { type: 'pause' })
    const later = T + 60 * MINUTE_MS
    expect(advanceRuns(state([paused]), later, false).strategies[0]).toBe(paused)
    const off = advanceRuns(state([live], { allPaused: true }), later, false).strategies[0]
    expect(off.live?.events).toEqual([])
    expect(off.live?.cursor).toBe(later)
  })
})
