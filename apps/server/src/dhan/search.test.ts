import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { INSTRUMENTS } from '@nct/core'
import { equitiesFilePath, loadEquities, loadSymbols, nseEquities } from './instruments'
import type { DhanEquity } from './instruments'
import { equitiesLoader } from './equitiesLoader'
import { UNSUPPORTED_REASON, searchEquities, toHit } from './search'

const eq = (tradingSymbol: string, name: string, securityId: number, tick: number | null = 0.05): DhanEquity => ({ tradingSymbol, name, securityId, tick })
const LIST: DhanEquity[] = [
  eq('RELIANCE', 'RELIANCE INDUSTRIES LTD', 2885, 0.1),
  eq('TCS', 'TATA CONSULTANCY SERV LT', 11536, 0.1),
  eq('TATAMOTORS', 'TATA MOTORS LIMITED', 3456),
  eq('TATASTEEL', 'TATA STEEL LIMITED', 3499, 0.01),
  eq('HDFCBANK', 'HDFC BANK LTD', 1333),
  eq('ICICIBANK', 'ICICI BANK LTD.', 4963),
  eq('INFY', 'INFOSYS LIMITED', 1594),
  eq('WIPRO', 'WIPRO LTD', 3787, 0.01),
  eq('ITC', 'ITC LTD', 1660),
  eq('M&M', 'MAHINDRA & MAHINDRA LTD', 2031),
  eq('BAJAJ-AUTO', 'BAJAJ AUTO LIMITED', 16669),
]

describe('searchEquities', () => {
  it('finds any NSE stock by symbol or name, best matches first', () => {
    expect(searchEquities(LIST, 'tata').results.map(h => h.tradingSymbol)).toEqual(['TATAMOTORS', 'TATASTEEL', 'TCS'])
    expect(searchEquities(LIST, 'TCS').results[0].tradingSymbol).toBe('TCS')
    expect(searchEquities(LIST, 'steel').results.map(h => h.tradingSymbol)).toEqual(['TATASTEEL'])
    expect(searchEquities(LIST, 'mahindra').results.map(h => h.tradingSymbol)).toEqual(['M&M'])
    expect(searchEquities(LIST, 'bajaj auto').results.map(h => h.tradingSymbol)).toEqual(['BAJAJ-AUTO'])
    expect(searchEquities(LIST, 'zzz')).toEqual({ results: [], total: 0 })
  })

  it('returns symbol, name, security id and tick, and marks only core-listed stocks supported', () => {
    const [tcs] = searchEquities(LIST, 'TCS').results
    expect(tcs).toEqual({ symbol: 'TCS', tradingSymbol: 'TCS', name: 'TATA CONSULTANCY SERV LT', securityId: 11536, tick: 0.1, supported: true, reason: null })
    const [hdfc] = searchEquities(LIST, 'hdfc bank').results
    expect(hdfc).toMatchObject({ symbol: 'HDFC BANK', tradingSymbol: 'HDFCBANK', supported: true }) // core's spelling
    const [itc] = searchEquities(LIST, 'itc').results
    expect(itc).toMatchObject({ symbol: 'ITC', supported: false, reason: UNSUPPORTED_REASON })
    expect(UNSUPPORTED_REASON).toMatch(/RELIANCE, TCS, INFY, HDFC BANK, ICICI BANK, WIPRO/)
  })

  it('an empty query lists the supported stocks; limit caps the results but not the total', () => {
    const all = searchEquities(LIST, '  ')
    expect(all.results.map(h => h.symbol).sort()).toEqual(INSTRUMENTS.map(i => i.symbol).sort())
    expect(all.results.every(h => h.supported)).toBe(true)
    const capped = searchEquities(LIST, 'a', 2)
    expect(capped.results).toHaveLength(2)
    expect(capped.total).toBeGreaterThan(2)
  })

  it('every core instrument maps to a supported hit', () => {
    for (const i of INSTRUMENTS) expect(LIST.map(toHit).some(h => h.symbol === i.symbol && h.supported), i.symbol).toBe(true)
  })
})

describe('equity list cache', () => {
  const csv = readFileSync(path.join(import.meta.dirname, '__fixtures__', 'scrip-master-compact.csv'), 'utf8')

  it('saves the equity list when the master is downloaded, and reads only the file until it is stale', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'nct-eq-'))
    try {
      let downloads = 0
      const fetch = async () => {
        downloads++
        return new Response(csv)
      }
      const now = Date.UTC(2026, 11, 7)
      // Symbol resolution's download also writes the search list: one download for both.
      await loadSymbols({ cacheDir: dir, now, fetch })
      expect(downloads).toBe(1)
      const saved = JSON.parse(await readFile(equitiesFilePath(dir), 'utf8'))
      expect(saved.equities).toEqual(nseEquities(csv))
      expect(await loadEquities({ cacheDir: dir, now: now + 86_400_000, fetch })).toEqual(nseEquities(csv))
      expect(downloads).toBe(1)
      await loadEquities({ cacheDir: dir, now: now + 8 * 86_400_000, fetch })
      expect(downloads).toBe(2)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('the loader shares one load, and retries after a failure', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'nct-eq-'))
    try {
      let calls = 0
      let ok = false
      const fetch = async () => {
        calls++
        return ok ? new Response(csv) : new Response('', { status: 503 })
      }
      const load = equitiesLoader({ cacheDir: dir, fetch, now: () => Date.UTC(2026, 11, 7) })
      await expect(Promise.all([load(), load()])).rejects.toThrow(/HTTP 503/)
      expect(calls).toBe(1)
      ok = true
      expect((await load()).length).toBeGreaterThan(0)
      await load()
      expect(calls).toBe(2)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
