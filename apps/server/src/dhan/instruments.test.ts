import { readFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { INSTRUMENTS } from '@nct/core'
import {
  loadSymbols, nseEquities, nseEquitiesFromStream, parseCsv, resolveCoreInstruments, resolveSymbols, symbolFilePath,
} from './instruments'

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
      { securityId: 11536, tradingSymbol: 'TCS', name: 'TATA CONSULTANCY SERV LT', tick: null },
      { securityId: 1333, tradingSymbol: 'HDFCBANK', name: 'HDFC BANK LTD', tick: null },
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
    expect(r.get('HDFC BANK')).toEqual({ symbol: 'HDFC BANK', securityId: 1333, tradingSymbol: 'HDFCBANK', tick: 0.05 })
    expect(r.get('ICICI BANK')?.securityId).toBe(4963)
    expect(r.get('TCS')?.securityId).toBe(11536)
    expect(r.get('RELIANCE')?.securityId).toBe(2885) // not the BSE row
  })

  it('lists every unresolved or ambiguous symbol', () => {
    const dup = [...eq, { securityId: 7, tradingSymbol: 'WIPRO', name: 'dup', tick: null }]
    expect(() => resolveSymbols(['NOPE', 'WIPRO', 'TCS'], dup)).toThrow(/NOPE: no NSE EQ instrument.*WIPRO: ambiguous \(3787, 7\)/)
  })
})

describe('memory-light loading', () => {
  const csv = fixture('scrip-master-compact.csv')

  it('streams the master in arbitrary chunks and gets the same rows as the in-memory parser', async () => {
    const bytes = new TextEncoder().encode(csv.replace(/\n/g, '\r\n'))
    for (const size of [1, 7, 64, 100_000]) {
      const stream = new ReadableStream<Uint8Array>({
        start(c) {
          for (let i = 0; i < bytes.length; i += size) c.enqueue(bytes.slice(i, i + size))
          c.close()
        },
      })
      expect(await nseEquitiesFromStream(stream), `chunk ${size}`).toEqual(nseEquities(csv))
    }
  })

  it('reads tick sizes in paise as rupees', () => {
    const eq = nseEquities(csv)
    expect(eq.find(e => e.tradingSymbol === 'TCS')?.tick).toBe(0.1)
    expect(eq.find(e => e.tradingSymbol === 'WIPRO')?.tick).toBe(0.01)
  })

  it('writes a small symbol file and reads only it until it is stale or lacks a symbol', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'nct-sym-'))
    try {
      let downloads = 0
      const fetch = async () => {
        downloads++
        return new Response(csv)
      }
      const now = Date.UTC(2026, 11, 7)
      const a = await loadSymbols({ cacheDir: dir, now, symbols: ['TCS'], fetch })
      expect(a.get('TCS')).toEqual({ symbol: 'TCS', securityId: 11536, tradingSymbol: 'TCS', tick: 0.1 })
      const file = JSON.parse(readFileSync(symbolFilePath(dir), 'utf8'))
      expect(Object.keys(file.symbols).sort()).toEqual(INSTRUMENTS.map(i => i.symbol).sort())
      expect(readFileSync(symbolFilePath(dir)).length).toBeLessThan(2000)

      await loadSymbols({ cacheDir: dir, now: now + 86_400_000, fetch })
      expect(downloads).toBe(1)
      await loadSymbols({ cacheDir: dir, now: now + 8 * 86_400_000, fetch })
      expect(downloads).toBe(2)
      await expect(loadSymbols({ cacheDir: dir, now: now + 8 * 86_400_000, symbols: ['ITC', 'NOPE'], fetch })).rejects.toThrow(/NOPE/)
      expect(downloads).toBe(3)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
