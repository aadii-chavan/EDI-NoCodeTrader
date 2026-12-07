import { describe, expect, it } from 'vitest'
import { defaultSpec } from '@nct/core'
import type { ModeInfo } from './api'
import { CONFIRM_PHRASE, liveSpecOf, planLiveStart } from './liveStart'

const mode = (dryRun: boolean): ModeInfo => ({
  env: 'live', dryRun, label: dryRun ? 'LIVE DATA' : 'LIVE', orders: { target: 'live', url: 'u', credentials: 'c', realSends: '' },
})
const spec = defaultSpec('WIPRO', 500)

describe('planLiveStart', () => {
  it('dry-run server: DRY, no confirm field, whatever was typed', () => {
    for (const typed of ['', CONFIRM_PHRASE, 'junk']) {
      expect(planLiveStart(spec, mode(true), typed)).toEqual({ ok: true, mode: 'DRY', spec: liveSpecOf(spec), confirm: undefined })
    }
  })

  it('real sends: only the exact phrase, as typed', () => {
    expect(planLiveStart(spec, mode(false), CONFIRM_PHRASE)).toMatchObject({ ok: true, mode: 'REAL', confirm: CONFIRM_PHRASE })
    for (const typed of ['', 'place_real_order', ' PLACE_REAL_ORDER', 'PLACE_REAL_ORDER ', 'PLACE REAL ORDER']) {
      expect(planLiveStart(spec, mode(false), typed)).toMatchObject({ ok: false, reason: expect.stringContaining(CONFIRM_PHRASE) })
    }
  })

  it('needs a server and a BUY strategy; sends an immediate entry with the strategy exits', () => {
    expect(planLiveStart(spec, null, CONFIRM_PHRASE)).toMatchObject({ ok: false })
    const sell = { ...spec, action: { ...spec.action, side: 'SELL' as const } }
    expect(planLiveStart(sell, mode(true), '')).toMatchObject({ ok: false, reason: expect.stringMatching(/only buy/) })
    const live = liveSpecOf(spec)
    expect(live).toMatchObject({ entryMode: 'immediate', conditions: [], action: spec.action, exits: spec.exits })
  })
})
