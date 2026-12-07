/**
 * Resolving core's instrument symbols to Dhan security IDs, from Dhan's
 * instrument master (docs.dhanhq.co/api/v2/instruments):
 *   Compact:  https://images.dhan.co/api-data/api-scrip-master.csv
 *   Detailed: https://images.dhan.co/api-data/api-scrip-master-detailed.csv
 * The compact file is used. Only NSE cash equity is kept: exchange NSE,
 * segment E (Equity), series EQ, instrument EQUITY.
 *
 * The master is about 28 MB and 222k rows, so it is read as a stream, one
 * line at a time, keeping only NSE EQ rows. Then only the symbols asked for
 * are written to a small file, <cacheDir>/instruments/symbols.json. The server
 * reads that file on start and goes back to the master only when the file is
 * older than SYMBOL_CACHE_DAYS or lacks a symbol.
 *
 * Columns: the compact header was checked against the file on 7 Dec 2026:
 * SEM_EXM_EXCH_ID, SEM_SEGMENT, SEM_SMST_SECURITY_ID, SEM_INSTRUMENT_NAME,
 * SEM_EXPIRY_CODE, SEM_TRADING_SYMBOL, SEM_LOT_UNITS, SEM_CUSTOM_SYMBOL,
 * SEM_EXPIRY_DATE, SEM_STRIKE_PRICE, SEM_OPTION_TYPE, SEM_TICK_SIZE,
 * SEM_EXPIRY_FLAG, SEM_EXCH_INSTRUMENT_TYPE, SEM_SERIES, SM_SYMBOL_NAME.
 * The detailed file's names are accepted as a fallback.
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { DAY_MS, INSTRUMENTS } from '@nct/core'
import type { FetchLike } from './client'

export const INSTRUMENT_MASTER_URL = 'https://images.dhan.co/api-data/api-scrip-master.csv'
/** Security IDs rarely change; the small symbol file is refreshed after this many days. */
export const SYMBOL_CACHE_DAYS = 7

export type DhanEquity = {
  securityId: number
  tradingSymbol: string
  name: string
  /**
   * Price step in rupees. The master's SEM_TICK_SIZE is in paise (TCS 10 = ₹0.10,
   * HDFCBANK 5 = ₹0.05, WIPRO 1 = ₹0.01 on 7 Dec 2026). null when absent.
   */
  tick: number | null
}
export type Resolved = { symbol: string; securityId: number; tradingSymbol: string; tick: number | null }

const COLUMNS = {
  exchange: ['SEM_EXM_EXCH_ID', 'EXCH_ID'],
  segment: ['SEM_SEGMENT', 'SEGMENT'],
  securityId: ['SEM_SMST_SECURITY_ID', 'SECURITY_ID'],
  tradingSymbol: ['SEM_TRADING_SYMBOL', 'UNDERLYING_SYMBOL'],
  series: ['SEM_SERIES', 'SERIES'],
  instrument: ['SEM_INSTRUMENT_NAME', 'INSTRUMENT'],
  name: ['SM_SYMBOL_NAME', 'SYMBOL_NAME'],
  tick: ['SEM_TICK_SIZE', 'TICK_SIZE'],
} as const

/**
 * Core symbols that differ from the NSE trading symbol beyond spaces. Spaces
 * are removed before matching anyway ("HDFC BANK" -> "HDFCBANK"); this map is
 * for names that need more than that.
 */
export const SYMBOL_ALIASES: Record<string, string> = {
  'HDFC BANK': 'HDFCBANK',
  'ICICI BANK': 'ICICIBANK',
}

/** Splits one CSV line into fields (RFC 4180 quoting: quoted commas, doubled quotes). */
export function splitCsvLine(line: string): string[] {
  const out: string[] = []
  let field = ''
  let quoted = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (quoted) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          field += '"'
          i++
        } else quoted = false
      } else field += ch
    } else if (ch === '"') quoted = true
    else if (ch === ',') {
      out.push(field)
      field = ''
    } else field += ch
  }
  out.push(field)
  return out
}

/** Splits CSV text into rows (quoted fields, doubled quotes, CRLF; a quoted field may hold a newline). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  for (const line of csvLines(text)) if (line !== '') rows.push(splitCsvLine(line))
  return rows
}

/** Lines of CSV text, keeping a quoted newline inside its line. */
function* csvLines(text: string): Generator<string> {
  let start = 0
  let quotes = 0
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (ch === '"') quotes++
    else if ((ch === '\n' || ch === '\r') && quotes % 2 === 0) {
      yield text.slice(start, i)
      if (ch === '\r' && text[i + 1] === '\n') i++
      start = i + 1
      quotes = 0
    }
  }
  if (start < text.length) yield text.slice(start)
}

/** Keeps NSE cash-equity series EQ rows, fed one CSV line at a time (header first). */
export class NseEquityFilter {
  readonly rows: DhanEquity[] = []
  private idx: Record<keyof typeof COLUMNS, number> | null = null

  line(raw: string): void {
    if (raw === '') return
    if (!this.idx) {
      const names = splitCsvLine(raw).map(h => h.trim().replace(/^﻿/, ''))
      const find = (key: keyof typeof COLUMNS, required: boolean) => {
        const i = names.findIndex(n => (COLUMNS[key] as readonly string[]).includes(n))
        if (i < 0 && required) {
          throw new Error(`Instrument master has no ${COLUMNS[key].join(' / ')} column. Columns: ${names.slice(0, 30).join(', ')}`)
        }
        return i
      }
      this.idx = {
        exchange: find('exchange', true), segment: find('segment', true), securityId: find('securityId', true),
        tradingSymbol: find('tradingSymbol', true), series: find('series', true),
        instrument: find('instrument', false), name: find('name', false), tick: find('tick', false),
      }
      return
    }
    // Cheap pre-check: most of the 222k rows are derivatives or BSE.
    if (!raw.startsWith('NSE,') && !raw.startsWith('"NSE"')) return
    const r = splitCsvLine(raw)
    const x = this.idx
    const cell = (i: number) => (i >= 0 ? (r[i] ?? '').trim() : '')
    if (cell(x.exchange) !== 'NSE' || cell(x.segment) !== 'E' || cell(x.series) !== 'EQ') return
    if (x.instrument >= 0 && cell(x.instrument) !== 'EQUITY') return
    const securityId = Number(cell(x.securityId))
    if (!Number.isInteger(securityId) || securityId <= 0 || !cell(x.tradingSymbol)) return
    const paise = Number(cell(x.tick))
    this.rows.push({
      securityId, tradingSymbol: cell(x.tradingSymbol), name: cell(x.name),
      tick: cell(x.tick) && Number.isFinite(paise) && paise > 0 ? paise / 100 : null,
    })
  }

  done(): DhanEquity[] {
    if (!this.idx) throw new Error('Instrument master is empty.')
    return this.rows
  }
}

/** The NSE cash-equity (series EQ) rows of an instrument master CSV held in memory. */
export function nseEquities(csv: string): DhanEquity[] {
  const f = new NseEquityFilter()
  for (const line of csvLines(csv)) f.line(line)
  return f.done()
}

/** The same, reading the CSV as a stream so the whole file is never held in memory. */
export async function nseEquitiesFromStream(body: ReadableStream<Uint8Array>): Promise<DhanEquity[]> {
  const f = new NseEquityFilter()
  const decoder = new TextDecoder()
  let buf = ''
  const reader = body.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    buf += done ? decoder.decode() : decoder.decode(value, { stream: true })
    // Emit complete lines; keep a trailing partial line (or an open quoted field) for the next chunk.
    let start = 0
    let quotes = 0
    for (let i = 0; i < buf.length; i++) {
      const ch = buf[i]
      if (ch === '"') quotes++
      else if ((ch === '\n' || ch === '\r') && quotes % 2 === 0) {
        f.line(buf.slice(start, i))
        if (ch === '\r' && buf[i + 1] === '\n') i++
        start = i + 1
        quotes = 0
      }
    }
    buf = buf.slice(start)
    if (done) break
  }
  if (buf) f.line(buf)
  return f.done()
}

const key = (s: string) => s.toUpperCase().replace(/\s+/g, '')

/**
 * Each core symbol's security ID: exact trading-symbol match after removing
 * spaces (and SYMBOL_ALIASES). Throws, naming every symbol it couldn't
 * resolve, when any is missing or ambiguous.
 */
export function resolveSymbols(symbols: readonly string[], equities: DhanEquity[]): Map<string, Resolved> {
  const byKey = new Map<string, DhanEquity[]>()
  for (const e of equities) byKey.set(key(e.tradingSymbol), [...(byKey.get(key(e.tradingSymbol)) ?? []), e])
  const out = new Map<string, Resolved>()
  const problems: string[] = []
  for (const symbol of symbols) {
    const hits = byKey.get(key(SYMBOL_ALIASES[symbol] ?? symbol)) ?? []
    const ids = new Set(hits.map(h => h.securityId))
    if (ids.size === 1) out.set(symbol, { symbol, securityId: hits[0].securityId, tradingSymbol: hits[0].tradingSymbol, tick: hits[0].tick })
    else if (ids.size === 0) problems.push(`${symbol}: no NSE EQ instrument with that trading symbol`)
    else problems.push(`${symbol}: ambiguous (${[...ids].join(', ')})`)
  }
  if (problems.length) throw new Error(`Could not resolve every symbol to a Dhan security ID. ${problems.join('; ')}.`)
  return out
}

/** Core's instrument list, resolved. */
export const resolveCoreInstruments = (equities: DhanEquity[]) => resolveSymbols(INSTRUMENTS.map(i => i.symbol), equities)

type SymbolFile = { savedAt: number; symbols: Record<string, Resolved> }

/**
 * Every NSE cash-equity row (symbol, name, security id, tick), for stock
 * search. Written whenever the master is downloaded, so search and symbol
 * resolution share one download. About 2,000 rows, a few hundred KB.
 */
type EquitiesFile = { savedAt: number; equities: DhanEquity[] }
export const equitiesFilePath = (cacheDir: string) => path.join(cacheDir, 'instruments', 'equities.json')

async function writeJsonAtomic(file: string, value: unknown): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  await writeFile(tmp, JSON.stringify(value))
  await rename(tmp, file)
}

/** Downloads and filters the master (public; no credentials), saving the equity list on the way. */
async function downloadEquities(opts: { cacheDir: string; now: number; fetch?: FetchLike; log?: (m: string) => void }): Promise<DhanEquity[]> {
  opts.log?.(`[dhan] reading instrument master ${INSTRUMENT_MASTER_URL}`)
  const doFetch = opts.fetch ?? ((url, init) => fetch(url, init))
  const res = await doFetch(INSTRUMENT_MASTER_URL, { signal: AbortSignal.timeout(120_000) })
  if (!res.ok || !res.body) throw new Error(`Instrument master download failed: HTTP ${res.status}`)
  const equities = await nseEquitiesFromStream(res.body)
  if (equities.length === 0) throw new Error('Instrument master has no NSE EQ rows: the file format may have changed.')
  await writeJsonAtomic(equitiesFilePath(opts.cacheDir), { savedAt: opts.now, equities } satisfies EquitiesFile)
  return equities
}

/**
 * The NSE equity list for search: from <cacheDir>/instruments/equities.json
 * while it is younger than SYMBOL_CACHE_DAYS, otherwise from the master.
 */
export async function loadEquities(opts: { cacheDir: string; now: number; fetch?: FetchLike; log?: (m: string) => void }): Promise<DhanEquity[]> {
  try {
    const f = JSON.parse(await readFile(equitiesFilePath(opts.cacheDir), 'utf8')) as EquitiesFile
    if (Array.isArray(f.equities) && f.equities.length && opts.now - f.savedAt < SYMBOL_CACHE_DAYS * DAY_MS) return f.equities
  } catch {
    // No list yet.
  }
  return downloadEquities(opts)
}

export const symbolFilePath = (cacheDir: string) => path.join(cacheDir, 'instruments', 'symbols.json')

/**
 * Dhan IDs for `symbols` (default: every core instrument), from the small
 * symbol file when it is fresh and has them all, otherwise from the master,
 * streamed and filtered, after which the file is rewritten with every core
 * instrument plus the symbols asked for. The download is public: no
 * credentials are sent.
 */
export async function loadSymbols(opts: {
  cacheDir: string
  now: number
  symbols?: readonly string[]
  fetch?: FetchLike
  log?: (m: string) => void
}): Promise<Map<string, Resolved>> {
  const wanted = [...new Set(opts.symbols ?? INSTRUMENTS.map(i => i.symbol))]
  const file = symbolFilePath(opts.cacheDir)
  let cached: SymbolFile | null = null
  try {
    cached = JSON.parse(await readFile(file, 'utf8')) as SymbolFile
  } catch {
    // No symbol file yet.
  }
  const fresh = cached && opts.now - cached.savedAt < SYMBOL_CACHE_DAYS * DAY_MS
  if (cached && fresh && wanted.every(s => cached.symbols[s])) {
    return new Map(wanted.map(s => [s, cached.symbols[s]]))
  }

  const equities = await downloadEquities(opts)
  const keep = [...new Set([...INSTRUMENTS.map(i => i.symbol), ...wanted])]
  // Resolve what can be resolved for the file; then resolve `wanted` strictly so its errors surface.
  const forFile: Record<string, Resolved> = {}
  for (const s of keep) {
    try {
      forFile[s] = resolveSymbols([s], equities).get(s)!
    } catch {
      // Left out of the file; reported below if it was asked for.
    }
  }
  const result = resolveSymbols(wanted, equities)
  await writeJsonAtomic(file, { savedAt: opts.now, symbols: forFile } satisfies SymbolFile)
  return result
}
