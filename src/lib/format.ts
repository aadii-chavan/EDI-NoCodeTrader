import { findInstrument } from '../data/instruments'
import { IST_TIME_ZONE, istParts } from '../engine/market'

/** Deterministic PRNG (Lehmer) so sample charts stay stable across renders. */
export function rng(seed: number): () => number {
  let s = seed % 2147483647
  if (s <= 0) s += 2147483646
  return () => {
    s = (s * 16807) % 2147483647
    return s / 2147483647
  }
}

/** Indian digit grouping of a string of digits: "1234567" -> "12,34,567". */
function groupIN(digits: string): string {
  if (digits.length <= 3) return digits
  const last3 = digits.slice(-3)
  let rest = digits.slice(0, -3)
  const parts: string[] = []
  while (rest.length > 2) {
    parts.unshift(rest.slice(-2))
    rest = rest.slice(0, -2)
  }
  if (rest) parts.unshift(rest)
  return parts.join(',') + ',' + last3
}

/**
 * en-IN number formatting without Intl, so text built from it is identical in
 * every environment: 1234567.5 -> "12,34,567.5" (minFrac..maxFrac decimals).
 */
export function numIN(n: number, minFrac = 0, maxFrac = 2): string {
  if (!Number.isFinite(n)) return '—'
  const fixed = Math.abs(n).toFixed(maxFrac)
  const [int, frac0 = ''] = fixed.split('.')
  let frac = frac0
  while (frac.length > minFrac && frac.endsWith('0')) frac = frac.slice(0, -1)
  const zero = /^[0.]*$/.test(fixed)
  return (n < 0 && !zero ? '-' : '') + groupIN(int) + (frac ? '.' + frac : '')
}

/** ₹ with paise: 1234.5 -> "₹1,234.50". */
export const rupees = (n: number) => '₹' + numIN(n, 2, 2)

/** Signed ₹ with up to 2 decimals: -1234.5 -> "−₹1,234.5". */
export const signedRupees = (n: number) => (n < 0 ? '−' : '') + '₹' + numIN(Math.abs(n), 0, 2)

/**
 * A condition value: prices get ₹ (with paise unless `asTyped`), anything
 * else up to 2 decimals. Sentences pass asTyped so ₹2,850 reads as entered.
 */
export function fmtValue(n: number, kind: 'price' | string | null, asTyped = false): string {
  if (!Number.isFinite(n)) return '—'
  const s = numIN(n, kind === 'price' && !asTyped ? 2 : 0, 2)
  return kind === 'price' ? '₹' + s : s
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** IST calendar date with the year: "14 Sep 2026" (built by hand: ICU spells months differently across runtimes). */
export function istDate(t: number): string {
  const [y, m, d] = istParts(t).dateKey.split('-')
  return `${d} ${MONTHS[Number(m) - 1]} ${y}`
}
/** IST wall-clock time: "09:15:00". */
export const istClock = (t: number) => new Date(t).toLocaleTimeString('en-IN', { hour12: false, timeZone: IST_TIME_ZONE })

/** Indian-grouped whole rupees: 1234567 -> ₹12,34,567 */
export function inr(n: number): string {
  return (n < 0 ? '-₹' : '₹') + groupIN(Math.abs(Math.round(n)).toString())
}

/** Reference price of a listed instrument; 1000 for anything unknown (only used for defaults). */
export function priceOf(sym: string): number {
  return findInstrument(sym)?.refPrice ?? 1000
}
