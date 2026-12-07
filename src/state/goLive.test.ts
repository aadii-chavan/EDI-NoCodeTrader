import { describe, expect, it } from 'vitest'
import { INSTRUMENTS } from '../data/instruments'
import { FixtureFeed } from '../engine/feed'
import { EMPTY_LEDGER, collectDrafts } from './ledger'
import { canGoLive, reconcileStatus, transition } from './lifecycle'
import { REAL_TRADING } from './features'
import { createStrategy } from './strategy'
import type { Strategy } from './strategy'
import { parseStrategy } from './strategyShape'
import { brokerReadyOf } from './useApp'
import { completedPaperRun } from './userData'

const T = Date.parse('2026-09-14T05:00:00Z')
const feed = new FixtureFeed(INSTRUMENTS)
const ctx = (extra: { brokerReady?: boolean; realTrading?: boolean } = {}) =>
  ({ now: T, instruments: INSTRUMENTS, newAlgoId: () => 'NCT-4242-ZZ', feed, brokerReady: true, realTrading: true, ...extra })
const draft = (): Strategy => createStrategy({ id: 'G', now: T - 1000 })
const ready = { brokerReady: true, realTrading: true }

describe('go live directly (skip the paper run)', () => {
  it('is off until the backend exists, and says so', () => {
    expect(REAL_TRADING).toBe(false)
    const c = canGoLive(draft(), INSTRUMENTS, { brokerReady: true })
    expect(c).toEqual({ ok: false, reason: expect.stringMatching(/arrives with the backend/) })
    expect(transition(draft(), { type: 'go_live' }, { ...ctx(), realTrading: undefined })).toMatchObject({ ok: false })
  })

  it('goes from draft straight to live, with no paper run', () => {
    const r = transition({ ...draft(), paper: completedPaperRun(draft().spec, T - 86_400_000, feed) }, { type: 'go_live' }, ctx())
    expect(r.ok).toBe(true)
    expect(r.strategy).toMatchObject({ status: 'live', liveSource: 'direct', algoId: 'NCT-4242-ZZ', paper: null })
    expect(r.strategy.live).toMatchObject({ mode: 'live', status: 'running' })
  })

  it('never runs on paper and live at once', () => {
    const paper = transition(draft(), { type: 'start_paper' }, ctx()).strategy
    expect(paper.status).toBe('paper_running')
    expect(canGoLive(paper, INSTRUMENTS, ready).reason).toMatch(/Stop the paper run first/)
    expect(transition(paper, { type: 'go_live' }, ctx()).ok).toBe(false)
    const live = transition(draft(), { type: 'go_live' }, ctx()).strategy
    expect(transition(live, { type: 'start_paper' }, ctx()).ok).toBe(false)
    expect(canGoLive(live, INSTRUMENTS, ready).reason).toBe('Already live.')
    // Stopping the paper run makes going live possible again.
    const stopped = transition(paper, { type: 'stop_paper' }, ctx()).strategy
    expect(canGoLive(stopped, INSTRUMENTS, ready).ok).toBe(true)
  })

  it('needs a valid strategy and a connected broker; a paper-complete strategy activates instead', () => {
    const bad = { ...draft(), spec: { ...draft().spec, riskCeiling: 0 } }
    expect(canGoLive(bad, INSTRUMENTS, ready).reason).toMatch(/^Fix/)
    expect(canGoLive(draft(), INSTRUMENTS, { brokerReady: false, realTrading: true }).reason).toBe('Connect a broker first.')
    const done = { ...draft(), status: 'paper_complete' as const }
    expect(canGoLive(done, INSTRUMENTS, ready).reason).toMatch(/activate it instead/)
    expect(brokerReadyOf({ brokerLinked: true, connLost: null })).toBe(true)
    expect(brokerReadyOf({ brokerLinked: true, connLost: true })).toBe(false)
    expect(brokerReadyOf({ brokerLinked: false, connLost: null })).toBe(false)
  })

  it('keeps pause, resume and edit working, and edit clears the direct marker', () => {
    const live = transition(draft(), { type: 'go_live' }, ctx()).strategy
    const paused = transition(live, { type: 'pause' }, ctx()).strategy
    expect(paused).toMatchObject({ status: 'paused', liveSource: 'direct' })
    const resumed = transition(paused, { type: 'resume' }, ctx()).strategy
    const edited = transition(resumed, { type: 'edit' }, ctx()).strategy
    expect(edited.status).toBe('draft')
    expect(edited.liveSource).toBeUndefined()
  })

  it('survives a reload: stored, checked and not demoted for lacking a paper run', () => {
    const live = transition(draft(), { type: 'go_live' }, ctx()).strategy
    const back = parseStrategy(JSON.parse(JSON.stringify(live)))
    expect(back).toMatchObject({ status: 'live', liveSource: 'direct' })
    expect(reconcileStatus(back as Strategy)).toBe(back)
    // Without the marker, a live strategy with no paper run is demoted as before.
    const { liveSource: _drop, ...noMarker } = live
    void _drop
    expect(reconcileStatus(noMarker as Strategy).status).toBe('draft')
    expect(parseStrategy({ ...JSON.parse(JSON.stringify(live)), liveSource: 'bogus' })).toBeNull()
  })

  it('is logged in the audit ledger as going live with the paper run skipped', () => {
    const d = draft()
    const live = transition(d, { type: 'go_live' }, ctx()).strategy
    const { drafts } = collectDrafts([d], [live], EMPTY_LEDGER.cursors)
    expect(drafts[0]).toMatchObject({ type: 'activation', mode: 'live', reason: expect.stringMatching(/paper run skipped/) })
  })
})
