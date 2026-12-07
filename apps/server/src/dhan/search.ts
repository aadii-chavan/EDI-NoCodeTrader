/**
 * Stock search over the NSE equity list (dhan/instruments.ts loadEquities).
 *
 * Every NSE EQ stock can be found, but only the ones core lists
 * (INSTRUMENTS) are supported: core's validateSpec, the order guards'
 * parseIntent, and /quote and /bars accept only those. The rest come back
 * with supported: false and the reason, so the picker shows them disabled
 * instead of accepting them silently.
 */
import { INSTRUMENTS } from '@nct/core'
import type { DhanEquity } from './instruments'
import { SYMBOL_ALIASES } from './instruments'

export type StockHit = {
  /** The symbol strategies use: core's spelling for a supported stock ("HDFC BANK"), else the NSE trading symbol. */
  symbol: string
  tradingSymbol: string
  name: string
  securityId: number
  /** Price step in rupees, or null when the master has none. */
  tick: number | null
  supported: boolean
  /** Why it can't be used, when not supported. */
  reason: string | null
}

export const SEARCH_DEFAULT_LIMIT = 20
export const SEARCH_MAX_LIMIT = 50
export const SEARCH_MAX_QUERY = 40
export const SEARCH_QUERY = /^[A-Za-z0-9 &.\-]*$/

const key = (s: string) => s.toUpperCase().replace(/[\s.&-]+/g, '')

/** NSE trading symbol (spaces removed) -> core symbol, for the supported stocks. */
const SUPPORTED = new Map(INSTRUMENTS.map(i => [key(SYMBOL_ALIASES[i.symbol] ?? i.symbol), i.symbol]))

export const UNSUPPORTED_REASON =
  `Not supported yet: strategies and orders accept only ${INSTRUMENTS.map(i => i.symbol).join(', ')} (core's listed-instrument rule).`

export function toHit(e: DhanEquity): StockHit {
  const core = SUPPORTED.get(key(e.tradingSymbol)) ?? null
  return {
    symbol: core ?? e.tradingSymbol, tradingSymbol: e.tradingSymbol, name: e.name, securityId: e.securityId, tick: e.tick,
    supported: core !== null, reason: core ? null : UNSUPPORTED_REASON,
  }
}

/**
 * Up to `limit` stocks for `query`: exact symbol, then symbol prefix, then a
 * word of the name starting with it, then symbol or name containing it
 * (spaces, dots and dashes ignored). An empty query lists the supported stocks.
 */
export function searchEquities(equities: readonly DhanEquity[], query: string, limit = SEARCH_DEFAULT_LIMIT): { results: StockHit[]; total: number } {
  const q = key(query)
  const n = Math.max(1, Math.min(SEARCH_MAX_LIMIT, Math.floor(limit)))
  if (!q) {
    const hits = equities.map(toHit).filter(h => h.supported).sort((a, b) => a.symbol.localeCompare(b.symbol))
    return { results: hits.slice(0, n), total: hits.length }
  }
  const words = query.trim().toUpperCase()
  const ranked: { rank: number; e: DhanEquity }[] = []
  for (const e of equities) {
    const sym = key(e.tradingSymbol)
    const name = e.name.toUpperCase()
    const rank = sym === q ? 0
      : sym.startsWith(q) ? 1
        : name.split(/[\s.&-]+/).some(w => w.startsWith(words)) || name.startsWith(words) ? 2
          : sym.includes(q) || key(name).includes(q) ? 3
            : -1
    if (rank >= 0) ranked.push({ rank, e })
  }
  ranked.sort((a, b) => a.rank - b.rank || a.e.tradingSymbol.localeCompare(b.e.tradingSymbol))
  return { results: ranked.slice(0, n).map(r => toHit(r.e)), total: ranked.length }
}
