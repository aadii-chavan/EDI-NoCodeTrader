import { describe, expect, it } from 'vitest'
import { defaultSpec } from '@nct/core'
import { liveGate } from './gate'
import type { LiveRun, LiveStatus } from './types'

const run = (id: string, status: LiveStatus): LiveRun => ({
  id, createdAt: 1, updatedAt: 1, spec: defaultSpec('WIPRO', 500), specHash: 'h', symbol: 'WIPRO', target: 'sandbox', mode: 'DRY',
  label: 'SIMULATED', status, message: status === 'needs_attention' ? 'Close it in the Dhan app.' : null,
  position: { qty: status === 'holding' ? 1 : 0, entryPrice: null, entryAt: null }, targetPrice: null, stopPrice: null,
  lastPrice: null, lastPriceAt: null, entry: null, exits: [], exitReason: null, exitPrice: null, stopRequested: false, history: [],
})

describe('liveGate', () => {
  it('allows start and stop with only finished runs', () => {
    const runs = [run('lr1', 'closed'), run('lr2', 'acknowledged'), run('lr3', 'entry_rejected')]
    expect(liveGate(runs, 'start', true)).toEqual({ ok: true, lines: [] })
    expect(liveGate(runs, 'stop', true)).toEqual({ ok: true, lines: [] })
  })

  it('refuses to start while a run needs attention, saying which and how to acknowledge', () => {
    const g = liveGate([run('lr1', 'closed'), run('lr9', 'needs_attention')], 'start', false)
    expect(g).toMatchObject({ ok: false, code: 20 })
    const text = g.lines.join('\n')
    expect(text).toMatch(/lr9 .*needs attention: Close it in the Dhan app/)
    expect(text).toMatch(/--ack lr9/)
    expect(liveGate([run('lr9', 'needs_attention')], 'stop', true).ok).toBe(true) // stopping is fine
  })

  it('never stops or restarts a server that is running a live run', () => {
    for (const st of ['entering', 'holding', 'exiting'] as const) {
      expect(liveGate([run('lr5', st)], 'stop', true)).toMatchObject({ ok: false, code: 21 })
      expect(liveGate([run('lr5', st)], 'start', true)).toMatchObject({ ok: false, code: 21 })
    }
    expect(liveGate([run('lr5', 'holding')], 'stop', true).lines.join(' ')).toMatch(/NOT stopped. Stop the run first/)
  })

  it('starting with no server running lets recovery mark a stale run needs_attention', () => {
    const g = liveGate([run('lr5', 'holding')], 'start', false)
    expect(g.ok).toBe(true)
    expect(g.lines.join(' ')).toMatch(/marked needs_attention and nothing is sent/)
  })
})
