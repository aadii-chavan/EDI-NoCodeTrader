import { describe, expect, it } from 'vitest'
import { emptySlot, nextSlot, orderTone, ordersNewestFirst, sourceLine, statusLabel } from './account'
import type { AccountAnswer, AccountOrder, ApiFailure } from './api'
import { startVisiblePoller } from './visiblePoller'

const order = (status: string, time: string): AccountOrder => ({
  orderId: time, correlationId: null, status, side: 'BUY', symbol: 'TCS', quantity: 1, filledQty: 0, price: 1,
  averagePrice: null, orderType: 'LIMIT', productType: 'INTRADAY', time, reason: null,
})

describe('account display logic', () => {
  it('makes rejected and cancelled orders stand out', () => {
    expect(['TRADED', 'REJECTED', 'CANCELLED', 'PENDING', 'TRANSIT', null].map(s => orderTone(s))).toEqual(['good', 'bad', 'warn', 'neutral', 'neutral', 'neutral'])
    expect(statusLabel('PART_TRADED')).toBe('Part traded')
    expect(statusLabel(null)).toBe('Unknown')
  })

  it('lists orders newest first', () => {
    const list = [order('TRADED', '2026-12-08 09:20:00'), order('REJECTED', '2026-12-08 10:30:00')]
    expect(ordersNewestFirst(list).map(o => o.status)).toEqual(['REJECTED', 'TRADED'])
  })

  it('keeps the last good answer when a refresh fails, and clears the error on success', () => {
    const ok: AccountAnswer<'orders'> = { kind: 'orders', source: 'Dhan GET /v2/orders', fetchedAt: 1, cached: false, data: [] }
    const fail: ApiFailure = { ok: false, kind: 'http', status: 503, error: 'dhan_unavailable', message: 'Dhan is not reachable.', body: null }
    let s = emptySlot<'orders'>()
    expect(s).toEqual({ answer: null, error: null, loading: true })
    s = nextSlot(s, fail)
    expect(s).toEqual({ answer: null, error: 'Dhan is not reachable.', loading: false })
    s = nextSlot(s, { ok: true, status: 200, data: ok })
    expect(s).toEqual({ answer: ok, error: null, loading: false })
    s = nextSlot(s, fail)
    expect(s.answer).toBe(ok)
    expect(s.error).toMatch(/not reachable/)
  })

  it('names the source and the time', () => {
    expect(sourceLine({ source: 'Dhan GET /v2/orders', fetchedAt: 5 }, () => '10:20:05')).toBe('Dhan GET /v2/orders · updated 10:20:05 IST')
  })
})

describe('startVisiblePoller', () => {
  function fakes() {
    const doc = { visibilityState: 'visible', fns: [] as (() => void)[], addEventListener: (_: string, f: () => void) => doc.fns.push(f), removeEventListener: (_: string, f: () => void) => { doc.fns = doc.fns.filter(x => x !== f) } }
    const pending: { fn: () => void; ms: number; id: number }[] = []
    let id = 0
    const timers = { setTimeout: (fn: () => void, ms: number) => { pending.push({ fn, ms, id: ++id }); return id }, clearTimeout: (h: unknown) => { const i = pending.findIndex(p => p.id === h); if (i >= 0) pending.splice(i, 1) } }
    const fire = async () => { const p = pending.shift(); p?.fn(); await Promise.resolve(); await Promise.resolve() }
    const setVisible = (v: boolean) => { doc.visibilityState = v ? 'visible' : 'hidden'; doc.fns.forEach(f => f()) }
    return { doc, timers, pending, fire, setVisible }
  }
  const flush = async () => { for (let i = 0; i < 4; i++) await Promise.resolve() }

  it('runs at once and every interval while visible, pauses while hidden, resumes at once when shown', async () => {
    const f = fakes()
    let runs = 0
    const stop = startVisiblePoller(() => { runs++ }, 10_000, f.doc, f.timers)
    await flush()
    expect(runs).toBe(1)
    expect(f.pending.map(p => p.ms)).toEqual([10_000])
    await f.fire()
    await flush()
    expect(runs).toBe(2)
    f.setVisible(false)
    expect(f.pending).toEqual([]) // nothing runs while hidden
    f.setVisible(true)
    await flush()
    expect(runs).toBe(3)
    expect(f.pending).toHaveLength(1)
    stop()
    expect(f.pending).toEqual([])
    expect(f.doc.fns).toEqual([])
  })

  it('does not start while hidden', async () => {
    const f = fakes()
    f.doc.visibilityState = 'hidden'
    let runs = 0
    startVisiblePoller(() => { runs++ }, 10_000, f.doc, f.timers)
    await flush()
    expect(runs).toBe(0)
    expect(f.pending).toEqual([])
  })
})
