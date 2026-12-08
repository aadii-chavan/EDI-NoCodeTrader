import { describe, expect, it } from 'vitest'
import { afterLiveStart } from './useLiveRun'
import type { ApiFailure, LiveStarted } from './api'

const started = (status: LiveStarted['status']): { ok: true; status: number; data: LiveStarted } =>
  ({ ok: true, status: 201, data: { id: 'lr_1', status, mode: 'DRY', target: 'live', label: 'LIVE DATA' } })

function spies() {
  const calls: string[] = []
  return {
    calls,
    o: {
      setOwner: (x: unknown) => calls.push(`owner ${JSON.stringify(x)}`),
      toast: (t: string) => calls.push(`toast ${t}`),
      onStarted: (id: string) => calls.push(`opened monitor for ${id}`),
    },
  }
}

describe('afterLiveStart', () => {
  it('a start the server accepted records the owner, confirms, then opens the Live Monitor', () => {
    const s = spies()
    afterLiveStart(started('armed'), 'strat-1', s.o)
    expect(s.calls).toEqual(['owner {"runId":"lr_1","strategyId":"strat-1"}', 'toast Run started (DRY): armed', 'opened monitor for lr_1'])
  })

  it('a refused, failed or offline start does not redirect', () => {
    for (const fail of [
      { ok: false, kind: 'http', status: 409, error: 'live_run_active', message: 'A live run is already active.', body: null },
      { ok: false, kind: 'http', status: 422, error: 'invalid', message: 'bad spec', body: null },
      { ok: false, kind: 'offline', status: 0, error: 'server_offline', message: 'The server is not reachable.', body: null },
      { ok: false, kind: 'unauthorized', status: 401, error: 'unauthorized', message: 'refused', body: null },
    ] as ApiFailure[]) {
      const s = spies()
      afterLiveStart(fail, 'strat-1', s.o)
      expect(s.calls).toEqual([])
    }
  })

  it('works without a callback', () => {
    const s = spies()
    afterLiveStart(started('entering'), null, { setOwner: s.o.setOwner, toast: s.o.toast })
    expect(s.calls).toEqual(['owner null', 'toast Run started (DRY)'])
  })
})
