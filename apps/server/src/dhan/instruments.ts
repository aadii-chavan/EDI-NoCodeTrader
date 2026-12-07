/**
 * Resolving core's instrument symbols to Dhan security IDs, from Dhan's
 * instrument master (docs.dhanhq.co/api/v2/instruments):
 *   Compact:  https://images.dhan.co/api-data/api-scrip-master.csv
 *   Detailed: https://images.dhan.co/api-data/api-scrip-master-detailed.csv
 * The compact file is used. Only NSE cash equity is kept: exchange NSE,
 * segment E (Equity), series EQ, instrument EQUITY. The filtered list is
 * cached on disk once per IST day.
 *
 * Column names follow the docs' Column Description table, compact tag first
 * and detailed tag second. That table doesn't list the security-ID column, so
 * both SEM_SMST_SECURITY_ID (compact) and SECURITY_ID (detailed) are accepted.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { INSTRUMENTS, istParts } from '@nct/core'
import type { FetchLike } from './client'

export const INSTRUMENT_MASTER_URL = 'https://images.dhan.co/api-data/api-scrip-master.csv'

export type DhanEquity = { securityId: number; tradingSymbol: string; name: string }
export type Resolved = { symbol: string; securityId: number; tradingSymbol: string }

const COLUMNS = {
  exchange: ['SEM_EXM_EXCH_ID', 'EXCH_ID'],
  segment: ['SEM_SEGMENT', 'SEGMENT'],
  securityId: ['SEM_SMST_SECURITY_ID', 'SECURITY_ID'],
  tradingSymbol: ['SEM_TRADING_SYMBOL', 'UNDERLYING_SYMBOL'],
  series: ['SEM_SERIES', 'SERIES'],
  instrument: ['SEM_INSTRUMENT_NAME', 'INSTRUMENT'],
  name: ['SM_SYMBOL_NAME', 'SYMBOL_NAME'],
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

/** Splits CSV text into rows (RFC 4180: quoted fields, doubled quotes, CRLF). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"'
          i++
        } else quoted = false
      } else field += ch
    } else if (ch === '"') quoted = true
    else if (ch === ',') {
      row.push(field)
      field = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++
      row.push(field)
      if (row.length > 1 || row[0] !== '') rows.push(row)
      row = []
      field = ''
    } else field += ch
  }
  if (field !== '' || row.length) {
    row.push(field)
    rows.push(row)
  }
  return rows
}

/** The NSE cash-equity (series EQ) rows of an instrument master CSV. */
export function nseEquities(csv: string): DhanEquity[] {
  const [header, ...rows] = parseCsv(csv)
  if (!header) throw new Error('Instrument master is empty.')
  const names = header.map(h => h.trim().replace(/^﻿/, ''))
  const col = (key: keyof typeof COLUMNS, required = true) => {
    const i = names.findIndex(n => (COLUMNS[key] as readonly string[]).includes(n))
    if (i < 0 && required) {
      throw new Error(`Instrument master has no ${COLUMNS[key].join(' / ')} column. Columns: ${names.slice(0, 30).join(', ')}`)
    }
    return i
  }
  const ex = col('exchange')
  const seg = col('segment')
  const id = col('securityId')
  const sym = col('tradingSymbol')
  const ser = col('series')
  const ins = col('instrument', false)
  const nm = col('name', false)
  const out: DhanEquity[] = []
  for (const r of rows) {
    const cell = (i: number) => (i >= 0 ? (r[i] ?? '').trim() : '')
    if (cell(ex) !== 'NSE' || cell(seg) !== 'E' || cell(ser) !== 'EQ') continue
    if (ins >= 0 && cell(ins) !== 'EQUITY') continue
    const securityId = Number(cell(id))
    if (!Number.isInteger(securityId) || securityId <= 0 || !cell(sym)) continue
    out.push({ securityId, tradingSymbol: cell(sym), name: cell(nm) })
  }
  return out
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
    if (ids.size === 1) out.set(symbol, { symbol, securityId: hits[0].securityId, tradingSymbol: hits[0].tradingSymbol })
    else if (ids.size === 0) problems.push(`${symbol}: no NSE EQ instrument with that trading symbol`)
    else problems.push(`${symbol}: ambiguous (${[...ids].join(', ')})`)
  }
  if (problems.length) throw new Error(`Could not resolve every symbol to a Dhan security ID. ${problems.join('; ')}.`)
  return out
}

/** Core's instrument list, resolved. */
export const resolveCoreInstruments = (equities: DhanEquity[]) => resolveSymbols(INSTRUMENTS.map(i => i.symbol), equities)

/**
 * The NSE EQ list, from today's cache file (IST date) or downloaded and
 * filtered. The download is public: no credentials are sent.
 */
export async function loadNseEquities(opts: { cacheDir: string; now: number; fetch?: FetchLike; log?: (m: string) => void }): Promise<DhanEquity[]> {
  const dir = path.join(opts.cacheDir, 'instruments')
  const file = path.join(dir, `nse-eq-${istParts(opts.now).dateKey}.json`)
  try {
    const cached = JSON.parse(await readFile(file, 'utf8')) as DhanEquity[]
    if (Array.isArray(cached) && cached.length) return cached
  } catch {
    // No cache for today yet.
  }
  opts.log?.(`[dhan] downloading instrument master ${INSTRUMENT_MASTER_URL}`)
  const doFetch = opts.fetch ?? ((url, init) => fetch(url, init))
  const res = await doFetch(INSTRUMENT_MASTER_URL, { signal: AbortSignal.timeout(60_000) })
  if (!res.ok) throw new Error(`Instrument master download failed: HTTP ${res.status}`)
  const list = nseEquities(await res.text())
  if (list.length === 0) throw new Error('Instrument master has no NSE EQ rows: the file format may have changed.')
  await mkdir(dir, { recursive: true })
  await writeFile(file, JSON.stringify(list))
  return list
}
