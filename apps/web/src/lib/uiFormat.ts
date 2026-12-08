/** Display-only formatting for the web app (dates, clocks, signed amounts). */
import { IST_TIME_ZONE, istParts, numIN } from '@nct/core'

/**
 * Rupees in Indian grouping with exactly 2 decimals: 100000 -> "₹1,00,000.00",
 * -1234.5 -> "−₹1,234.50". null -> "—". For prices and balances (use with
 * tabular figures: the .nct-figure class).
 */
export function inr(n: number | null | undefined, decimals = 2): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—'
  return (n < 0 ? '−' : '') + '₹' + numIN(Math.abs(n), decimals, decimals)
}

/** Signed ₹ with up to 2 decimals: -1234.5 -> "−₹1,234.5". */
export const signedRupees = (n: number) => (n < 0 ? '−' : '') + '₹' + numIN(Math.abs(n), 0, 2)

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** IST calendar date with the year: "14 Sep 2026" (built by hand: ICU spells months differently across runtimes). */
export function istDate(t: number): string {
  const [y, m, d] = istParts(t).dateKey.split('-')
  return `${d} ${MONTHS[Number(m) - 1]} ${y}`
}
/** IST wall-clock time: "09:15:00". */
export const istClock = (t: number) => new Date(t).toLocaleTimeString('en-IN', { hour12: false, timeZone: IST_TIME_ZONE })

/** "1 share", "2 shares". */
export const shares = (n: number) => `${n} ${n === 1 ? 'share' : 'shares'}`

/**
 * Fixes "1 shares" in text from core (the strategy sentence, engine and
 * sizing messages), which pluralises every count. Display only: the stored
 * ledger text is unchanged.
 */
export const shareGrammar = (text: string) => text.replace(/(^|[^\d.,])1 shares\b/g, '$11 share')
