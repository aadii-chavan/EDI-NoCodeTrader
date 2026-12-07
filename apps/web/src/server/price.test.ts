import { describe, expect, it } from 'vitest'
import type { ApiFailure } from './api'
import { QUOTE_CLOSED_MS, QUOTE_OPEN_MS, priceRefreshMs, priceView } from './price'

const ok = <T,>(data: T) => ({ ok: true as const, status: 200, data })
const fail: ApiFailure = { ok: false, kind: 'http', status: 503, error: 'dhan_not_configured', message: 'Dhan credentials are not set on the server.', body: null }

describe('priceView', () => {
  it('shows the live quote while the market is open', () => {
    const v = priceView('WIPRO', ok({ symbol: 'WIPRO', price: 251.4, marketOpen: true, at: 9 }), null)
    expect(v).toEqual({ kind: 'live', symbol: 'WIPRO', price: 251.4, at: 9 })
    expect(priceRefreshMs(v)).toBe(QUOTE_OPEN_MS)
    expect(priceView('WIPRO', ok({ symbol: 'WIPRO', price: null, marketOpen: true }), null).kind).toBe('unavailable')
  })

  it('shows market closed with the last daily close', () => {
    const closed = ok({ symbol: 'WIPRO', price: null, marketOpen: false })
    const bars = ok({ symbol: 'WIPRO', tf: '1d', at: 1, bars: [{ t: 100, o: 1, h: 2, l: 1, c: 249.9, v: 5 }] })
    const v = priceView('WIPRO', closed, bars)
    expect(v).toEqual({ kind: 'closed', symbol: 'WIPRO', lastClose: 249.9, closeAt: 100, note: null })
    expect(priceRefreshMs(v)).toBe(QUOTE_CLOSED_MS)
    expect(priceView('WIPRO', closed, fail)).toMatchObject({ kind: 'closed', lastClose: null, note: expect.stringMatching(/Dhan credentials/) })
    expect(priceView('WIPRO', closed, ok({ symbol: 'WIPRO', tf: '1d', at: 1, bars: [] }))).toMatchObject({ lastClose: null })
  })

  it('reports a failed quote', () => {
    expect(priceView('WIPRO', fail, null)).toEqual({ kind: 'unavailable', symbol: 'WIPRO', message: fail.message })
  })
})
