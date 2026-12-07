/** Display-only formatting for the web app (dates, clocks, signed amounts). */
import { IST_TIME_ZONE, istParts } from '../engine/market'
import { numIN } from './format'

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
