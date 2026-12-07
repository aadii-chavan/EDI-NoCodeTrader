/**
 * NSE cash-market calendar in IST (UTC+05:30, no daylight saving). Pure: every
 * function takes the time it reasons about. Times are epoch milliseconds.
 */

export const IST_OFFSET_MS = 330 * 60_000
export const IST_TIME_ZONE = 'Asia/Kolkata'
/** Minutes per bar of each intraday timeframe ('1D' is a session, so 0 here). */
export const TIMEFRAME_MINUTES = { '1m': 1, '5m': 5, '15m': 15, '1h': 60, '1D': 0 } as const
export const DAY_MS = 86_400_000
export const MINUTE_MS = 60_000

/** Minutes after IST midnight. */
export const MARKET_OPEN_MIN = 9 * 60 + 15
export const MARKET_CLOSE_MIN = 15 * 60 + 30
/** New intraday entries are rejected from here until the close. */
export const SQUARE_OFF_WINDOW_MIN = 15 * 60
/** Open positions are force-closed at this time. */
export const FORCE_CLOSE_MIN = 15 * 60 + 15
export const SESSION_MINUTES = MARKET_CLOSE_MIN - MARKET_OPEN_MIN // 375

/**
 * STUB holiday list (weekday exchange holidays, approximate). Not an official
 * calendar: replace with the exchange's published list before going live.
 */
export const HOLIDAYS = new Set<string>([
  '2026-01-26', '2026-03-03', '2026-03-31', '2026-04-03', '2026-04-14', '2026-05-01',
  '2026-08-15', '2026-10-02', '2026-11-10', '2026-12-25',
  '2027-01-26',
])

/** Epoch ms of IST midnight for the day containing `t`. */
export function istDayStart(t: number): number {
  return Math.floor((t + IST_OFFSET_MS) / DAY_MS) * DAY_MS - IST_OFFSET_MS
}

/** Epoch ms of a given IST minute-of-day on the day containing `t`. */
export function istTime(t: number, minuteOfDay: number): number {
  return istDayStart(t) + minuteOfDay * MINUTE_MS
}

export function istParts(t: number): { dateKey: string; dow: number; minutes: number } {
  const d = new Date(t + IST_OFFSET_MS)
  const dateKey = d.toISOString().slice(0, 10)
  return { dateKey, dow: d.getUTCDay(), minutes: d.getUTCHours() * 60 + d.getUTCMinutes() + d.getUTCSeconds() / 60 }
}

/** "HH:MM" -> minutes after midnight. */
export function hhmmToMinutes(s: string): number {
  const [h, m] = s.split(':').map(Number)
  return h * 60 + m
}

export function isTradingDay(t: number): boolean {
  const { dateKey, dow } = istParts(t)
  return dow >= 1 && dow <= 5 && !HOLIDAYS.has(dateKey)
}

/** 09:15 ≤ time < 15:30 IST on a trading day. */
export function isMarketOpen(t: number): boolean {
  if (!isTradingDay(t)) return false
  const m = istParts(t).minutes
  return m >= MARKET_OPEN_MIN && m < MARKET_CLOSE_MIN
}

/** 15:00 ≤ time < 15:30 IST: entries are blocked. */
export function inSquareOffWindow(t: number): boolean {
  const m = istParts(t).minutes
  return m >= SQUARE_OFF_WINDOW_MIN && m < MARKET_CLOSE_MIN
}

/** Trading days whose IST date falls between the dates of `from` and `to`, inclusive. */
export function tradingDaysBetween(from: number, to: number): number {
  let n = 0
  for (let d = istDayStart(from); d <= istDayStart(to); d += DAY_MS) if (isTradingDay(d)) n++
  return n
}

/** IST midnight of the next trading day strictly after the day containing `t`. */
export function nextTradingDay(t: number): number {
  let d = istDayStart(t) + DAY_MS
  while (!isTradingDay(d)) d += DAY_MS
  return d
}

/** IST midnight of the latest trading day strictly before the day containing `t`. */
export function previousTradingDay(t: number): number {
  let d = istDayStart(t) - DAY_MS
  while (!isTradingDay(d)) d -= DAY_MS
  return d
}

/** The next market open at or after `t`. */
export function nextMarketOpen(t: number): number {
  if (isTradingDay(t) && istParts(t).minutes < MARKET_OPEN_MIN) return istTime(t, MARKET_OPEN_MIN)
  if (isMarketOpen(t)) return t
  return istTime(nextTradingDay(t), MARKET_OPEN_MIN)
}
