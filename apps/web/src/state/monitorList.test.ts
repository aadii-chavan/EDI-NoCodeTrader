import { describe, expect, it } from 'vitest'
import { createStrategy, defaultSpec } from '@nct/core'
import type { Strategy } from '@nct/core'
import { monitorRows } from './monitorList'
import { NO_EXIT_REASON } from '../server/liveStart'
import { liveBlocked, liveInProgress, LIVE_IDLE } from '../server/poll'
import type { LivePoll } from '../server/poll'
import type { LiveRun } from '../server/api'
import { shareGrammar, shares } from '../lib/uiFormat'

const st = (id: string, status: Strategy['status'], at: number, spec = defaultSpec('WIPRO', 500)): Strategy =>
  ({ ...createStrategy({ id, name: id.toUpperCase(), spec, now: at }), status })
const noLive = { strategyId: null, active: false }

describe('Live Monitor: Your strategies', () => {
  const draft = st('d', 'draft', 3)
  const done = st('p', 'paper_complete', 2)
  const sim = st('s', 'live', 1)

  it('lists saved strategies newest first with a status chip; never-saved drafts are left out', () => {
    const rows = monitorRows([sim, done, draft, st('new', 'draft', 9)], { new: null }, noLive)
    expect(rows.map(r => [r.name, r.chip])).toEqual([['D', 'Draft'], ['P', 'Paper complete'], ['S', 'Simulated live']])
    expect(rows[0]).toMatchObject({ id: 'd', symbol: 'WIPRO', runLiveBlocked: null })
  })

  it('a draft with unsaved changes is still listed (its saved version exists)', () => {
    expect(monitorRows([draft], { d: draft }, noLive).map(r => r.id)).toEqual(['d'])
  })

  it('"Live" only for the strategy whose server live run is in progress', () => {
    expect(monitorRows([draft, done], {}, { strategyId: 'p', active: true }).map(r => r.chip)).toEqual(['Draft', 'Live'])
    expect(monitorRows([draft, done], {}, { strategyId: 'p', active: false }).map(r => r.chip)).toEqual(['Draft', 'Paper complete'])
  })

  it('Run live is blocked, with the reason, for a strategy without exits', () => {
    const spec = defaultSpec('WIPRO', 500)
    const noExit = st('x', 'draft', 1, { ...spec, exits: { takeProfitPct: null, stopLossPct: null } })
    expect(monitorRows([noExit], {}, noLive)[0].runLiveBlocked).toBe(NO_EXIT_REASON)
  })

  it('is empty when there are no strategies', () => {
    expect(monitorRows([], {}, noLive)).toEqual([])
  })
})

describe('one live run at a time', () => {
  const run = (status: LiveRun['status']) => ({ id: 'lr1', status } as LiveRun)
  const poll = (r: LiveRun | null): LivePoll => ({ ...LIVE_IDLE, id: 'lr1', run: r })
  it('blocks a new start while a run is loading, in progress or needs attention', () => {
    expect(liveBlocked(LIVE_IDLE)).toBe(false)
    expect(liveBlocked(poll(null))).toBe(true)
    for (const s of ['entering', 'holding', 'exiting', 'needs_attention'] as const) expect(liveBlocked(poll(run(s))), s).toBe(true)
    for (const s of ['closed', 'stopped', 'entry_rejected', 'acknowledged'] as const) expect(liveBlocked(poll(run(s))), s).toBe(false)
    expect(liveInProgress(poll(run('needs_attention')))).toBe(false)
  })
})

describe('share wording', () => {
  it('says 1 share, 2 shares', () => {
    expect(shares(1)).toBe('1 share')
    expect(shares(2)).toBe('2 shares')
    expect(shares(0)).toBe('0 shares')
    expect(shareGrammar('buy 1 shares at market')).toBe('buy 1 share at market')
    expect(shareGrammar('Position size — 1 shares')).toBe('Position size — 1 share')
    expect(shareGrammar('11 shares, 21 shares, 1.5 shares, 2 shares')).toBe('11 shares, 21 shares, 1.5 shares, 2 shares')
    expect(shareGrammar('1 shares')).toBe('1 share')
  })
})
