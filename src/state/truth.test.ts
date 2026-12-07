import { describe, expect, it } from 'vitest'
import { EMPTY_LEDGER, appendToLedger } from './ledger'
import type { LedgerDraft } from './ledger'
import { NOTIFY_LIMIT, notificationsFrom } from './notifications'
import { createStrategy, specHash, strategySentence } from './strategy'
import { createPaperRun } from '../engine/paper'
import { outdatedPaper, statusLabelOf } from './useApp'

const T = Date.parse('2026-09-14T05:00:00Z')
const draft = (type: LedgerDraft['type'], ts: number, reason = 'Title here. Detail here.'): LedgerDraft => ({
  ts, mode: 'paper', strategyId: 'A', strategyName: 'Alpha', type, symbol: 'TCS', qty: null, price: null, reason,
})

describe('notifications come from the ledger', () => {
  it('shows notable decisions newest first, skips bare signals, and marks entries after readAt unread', async () => {
    const led = await appendToLedger(EMPTY_LEDGER, [
      draft('signal', T), draft('fill', T + 1, 'Simulated BUY filled — 5 × TCS. Quote ₹1.'),
      draft('rejection', T + 2), draft('pause', T + 3), draft('gap', T + 4),
    ], {})
    const n = notificationsFrom(led.entries, T + 2)
    expect(n.map(x => x.tag)).toEqual(['Gap', 'Paused', 'Rejected', 'Executed'])
    expect(n.map(x => x.unread)).toEqual([true, true, false, false])
    expect(n[3]).toMatchObject({ title: 'Alpha: Simulated BUY filled — 5 × TCS', body: 'Paper run. Quote ₹1.', goTo: 'audit' })
    expect(n[0].goTo).toBe('monitor')
    expect(notificationsFrom([], 0)).toEqual([])
  })

  it('keeps at most NOTIFY_LIMIT', async () => {
    const led = await appendToLedger(EMPTY_LEDGER, Array.from({ length: NOTIFY_LIMIT + 5 }, (_, i) => draft('fill', T + i)), {})
    expect(notificationsFrom(led.entries, 0)).toHaveLength(NOTIFY_LIMIT)
  })
})

describe('status labels', () => {
  it('labels a draft that kept a paper run for older rules as outdated', () => {
    const s = createStrategy({ id: 'S', now: T })
    expect(statusLabelOf(s)).toBe('Draft')
    const kept = { ...s, paper: { ...createPaperRun(specHash(s.spec), T), status: 'stopped' as const } }
    expect(outdatedPaper(kept)).toBe(false)
    const changed = { ...kept, spec: { ...kept.spec, riskCeiling: kept.spec.riskCeiling + 1 } }
    expect(outdatedPaper(changed)).toBe(true)
    expect(statusLabelOf(changed)).toBe('Paper run (outdated)')
    expect(statusLabelOf({ ...s, status: 'paused' })).toBe('Paused')
    expect(statusLabelOf({ ...s, status: 'paper_complete' })).toBe('Paper done')
  })
})

describe('short-selling wording', () => {
  it('says short-sell (intraday) for a SELL entry', () => {
    const s = createStrategy({ id: 'S', now: T })
    const text = (side: 'BUY' | 'SELL') =>
      strategySentence({ ...s.spec, action: { ...s.spec.action, side } }).map(p => p.t).join('')
    expect(text('SELL')).toContain('short-sell (intraday)')
    expect(text('BUY')).not.toContain('short')
  })
})
