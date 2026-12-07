import { afterEach, describe, expect, it } from 'vitest'
import { INSTRUMENTS, priceOf } from '@nct/core'
import type { ApiFailure, StockHit } from './api'
import { canPick, localOptions, pickerView } from './stockPicker'
import { clearRealPrices, refPriceOf, setRealPrice } from '../state/refPrices'

const hit = (symbol: string, supported: boolean, over: Partial<StockHit> = {}): StockHit => ({
  symbol, tradingSymbol: symbol.replace(/\s+/g, ''), name: `${symbol} LTD`, securityId: symbol.length * 1000 + (supported ? 1 : 2), tick: 0.05,
  supported, reason: supported ? null : 'Not supported yet: strategies and orders accept only RELIANCE, TCS, INFY, HDFC BANK, ICICI BANK, WIPRO.',
  ...over,
})
const ok = (results: StockHit[], total = results.length) => ({ ok: true as const, status: 200, data: { query: 'x', total, results } })

describe('stock picker', () => {
  it('shows every NSE stock the server finds; unsupported ones disabled with the reason', () => {
    const v = pickerView('ta', true, ok([hit('TATASTEEL', false), hit('TCS', true), hit('TATAMOTORS', false)], 7))
    expect(v.header).toBe('NSE stocks')
    expect(v.options.map(o => [o.symbol, o.disabled])).toEqual([['TCS', false], ['TATASTEEL', true], ['TATAMOTORS', true]])
    expect(v.disabledReason).toMatch(/Not supported yet/)
    expect(v.note).toBe('4 more match; type more to narrow it down.')
    expect(v.options.filter(canPick).map(o => o.symbol)).toEqual(['TCS'])
  })

  it('never offers a price, and shows the NSE symbol when it differs', () => {
    const v = pickerView('hdfc', true, ok([hit('HDFC BANK', true, { tradingSymbol: 'HDFCBANK' })]))
    expect(v.options[0]).toEqual({ key: expect.any(String), symbol: 'HDFC BANK', nse: 'HDFCBANK', name: 'HDFC BANK LTD', disabled: false, reason: null })
    expect(JSON.stringify(v)).not.toMatch(/₹|ltp|price/i)
  })

  it('offline: only the supported stocks, and says the server is needed for the rest', () => {
    const v = pickerView('', false, null)
    expect(v.options.map(o => o.symbol)).toEqual(INSTRUMENTS.map(i => i.symbol))
    expect(v.options.every(canPick)).toBe(true)
    expect(v.header).toMatch(/server offline/)
    expect(pickerView('itc', false, null)).toMatchObject({ options: [], note: expect.stringMatching(/No supported stock matches/) })
    expect(localOptions('hdfcb').map(o => o.symbol)).toEqual(['HDFC BANK'])
    expect(localOptions('bank').map(o => o.symbol)).toEqual(['HDFC BANK', 'ICICI BANK'])
  })

  it('while loading or when search fails, falls back to the supported stocks with a note', () => {
    expect(pickerView('w', true, null)).toMatchObject({ note: 'Searching…', options: [{ symbol: 'WIPRO' }] })
    const fail: ApiFailure = { ok: false, kind: 'http', status: 502, error: 'instruments_unavailable', message: 'Could not load.', body: null }
    expect(pickerView('w', true, fail)).toMatchObject({ note: 'Search unavailable: Could not load.', options: [{ symbol: 'WIPRO' }] })
    expect(pickerView('zzz', true, ok([]))).toMatchObject({ options: [], note: 'No NSE stock matches that search.' })
  })
})

describe('reference prices for Builder defaults', () => {
  afterEach(clearRealPrices)

  it('use the real last price once the server gave one, else the sample reference price', () => {
    expect(refPriceOf('RELIANCE')).toBe(Math.round(priceOf('RELIANCE')))
    setRealPrice('RELIANCE', 1412.35)
    expect(refPriceOf('RELIANCE')).toBe(1412)
    setRealPrice('TCS', Number.NaN)
    setRealPrice('TCS', 0)
    expect(refPriceOf('TCS')).toBe(Math.round(priceOf('TCS')))
  })
})
