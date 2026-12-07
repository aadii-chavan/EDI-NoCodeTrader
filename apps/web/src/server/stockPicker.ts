/**
 * What the Builder's stock picker shows for a search. Pure and tested.
 *
 * With the server: every NSE stock the search finds; stocks the engine and
 * order guards don't support are shown disabled with the reason. Without
 * it: the supported stocks only, from core's list. Never a price: prices come
 * from the server (the Real price panel), not from this list.
 */
import { INSTRUMENTS } from '@nct/core'
import type { ApiResult, StockSearch } from './api'

export type PickerOption = {
  key: string
  /** What picking it puts in the strategy. */
  symbol: string
  /** NSE symbol, when it differs from `symbol` (e.g. HDFCBANK for HDFC BANK). */
  nse: string | null
  name: string
  disabled: boolean
  reason: string | null
}

export type PickerView = {
  header: string
  options: PickerOption[]
  /** A line under the list: loading, errors, or how many more matched. */
  note: string | null
  /** The reason disabled options can't be picked (shown once). */
  disabledReason: string | null
}

export const SEARCH_LIMIT = 20

/** The supported stocks matching `query` (symbol prefix or name), from core's list. */
export function localOptions(query: string): PickerOption[] {
  const q = query.trim().toLowerCase()
  return INSTRUMENTS
    .filter(i => !q || i.symbol.toLowerCase().startsWith(q) || i.symbol.toLowerCase().replace(/\s+/g, '').startsWith(q.replace(/\s+/g, '')) || i.name.toLowerCase().includes(q))
    .map(i => ({ key: i.symbol, symbol: i.symbol, nse: null, name: i.name, disabled: false, reason: null }))
}

/**
 * `result`: the server's answer for exactly this query, or null while it is
 * loading (or when there is no server: `online` false).
 */
export function pickerView(query: string, online: boolean, result: ApiResult<StockSearch> | null): PickerView {
  if (!online) {
    const options = localOptions(query)
    return {
      header: 'Supported stocks · server offline',
      options,
      note: options.length ? 'Connect the server to search every NSE stock.' : 'No supported stock matches. Connect the server to search every NSE stock.',
      disabledReason: null,
    }
  }
  if (!result) return { header: 'NSE stocks', options: localOptions(query), note: 'Searching…', disabledReason: null }
  if (!result.ok) {
    return { header: 'Supported stocks', options: localOptions(query), note: `Search unavailable: ${result.message}`, disabledReason: null }
  }
  const options: PickerOption[] = result.data.results.map(h => ({
    key: `${h.securityId}`,
    symbol: h.symbol,
    nse: h.tradingSymbol !== h.symbol ? h.tradingSymbol : null,
    name: h.name,
    disabled: !h.supported,
    reason: h.supported ? null : h.reason,
  }))
  // Supported stocks first; otherwise the server's ranking.
  options.sort((a, b) => Number(a.disabled) - Number(b.disabled))
  const more = result.data.total - options.length
  return {
    header: 'NSE stocks',
    options,
    note: options.length === 0 ? 'No NSE stock matches that search.' : more > 0 ? `${more} more match; type more to narrow it down.` : null,
    disabledReason: options.find(o => o.disabled)?.reason ?? null,
  }
}

/** Picking an option: only an enabled one changes the strategy. */
export const canPick = (o: PickerOption) => !o.disabled
