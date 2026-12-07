import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { INSTRUMENTS } from '@nct/core'
import { nseEquities, parseCsv, resolveCoreInstruments, resolveSymbols } from './instruments'

const fixture = (name: string) => readFileSync(path.join(import.meta.dirname, '__fixtures__', name), 'utf8')

describe('instrument master', () => {
  it('parses quoted fields, doubled quotes and CRLF', () => {
    expect(parseCsv('a,b\r\n"x, y","say ""hi"""\r\n')).toEqual([['a', 'b'], ['x, y', 'say "hi"']])
  })

  it('keeps only NSE cash-equity series EQ rows', () => {
    const eq = nseEquities(fixture('scrip-master-compact.csv'))
    expect(eq.map(e => e.tradingSymbol)).toEqual(['RELIANCE', 'TCS', 'INFY', 'HDFCBANK', 'ICICIBANK', 'WIPRO', 'ITC'])
    expect(eq.find(e => e.tradingSymbol === 'ITC')?.name).toBe('ITC "LIMITED"')
  })

  it('also reads the detailed file column names', () => {
    expect(nseEquities(fixture('scrip-master-detailed.csv'))).toEqual([
      { securityId: 11536, tradingSymbol: 'TCS', name: 'TATA CONSULTANCY SERV LT' },
      { securityId: 1333, tradingSymbol: 'HDFCBANK', name: 'HDFC BANK LTD' },
    ])
  })

  it('names the missing column when the format changes', () => {
    expect(() => nseEquities('FOO,BAR\n1,2\n')).toThrow(/SEM_EXM_EXCH_ID \/ EXCH_ID/)
  })
})

describe('symbol resolution', () => {
  const eq = nseEquities(fixture('scrip-master-compact.csv'))

  it("resolves every core instrument, including 'HDFC BANK' and 'ICICI BANK'", () => {
    const r = resolveCoreInstruments(eq)
    expect(r.size).toBe(INSTRUMENTS.length)
    expect(r.get('HDFC BANK')).toEqual({ symbol: 'HDFC BANK', securityId: 1333, tradingSymbol: 'HDFCBANK' })
    expect(r.get('ICICI BANK')?.securityId).toBe(4963)
    expect(r.get('TCS')?.securityId).toBe(11536)
    expect(r.get('RELIANCE')?.securityId).toBe(2885) // not the BSE row
  })

  it('lists every unresolved or ambiguous symbol', () => {
    const dup = [...eq, { securityId: 7, tradingSymbol: 'WIPRO', name: 'dup' }]
    expect(() => resolveSymbols(['NOPE', 'WIPRO', 'TCS'], dup)).toThrow(/NOPE: no NSE EQ instrument.*WIPRO: ambiguous \(3787, 7\)/)
  })
})
