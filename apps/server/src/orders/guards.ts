/**
 * Order guards, as pure functions. OrderManager applies them; tests cover
 * each one. Nothing here sends anything.
 */
import { existsSync } from 'node:fs'
import { MARKET_OPEN_MIN, findInstrument, istParts, isTradingDay, normSymbol } from '@nct/core'
import type { DhanEnv } from '../config'
import { CONFIRM_PHRASE, CORRELATION_ID } from './types'
import type { OrderIntent } from './types'

export const LIMITS = {
  maxQuantity: 1,
  /** Rupees: quantity × limit price. */
  maxOrderValue: 2000,
  /** A limit price further than this fraction from the last price is rejected. */
  maxPriceDeviation: 0.1,
  /** Orders are accepted from 09:15 up to (not including) 15:15 IST on trading days. */
  windowStartMin: MARKET_OPEN_MIN,
  windowEndMin: 15 * 60 + 15,
} as const

export const KILL_FILE = '/etc/nct/KILL'

export type GuardFailure = { guard: string; message: string }

/** An order request body, checked for shape. Values the guards judge (order type, quantity) pass through. */
export function parseIntent(body: unknown): { intent: OrderIntent; confirm: string | null } | { errors: string[] } {
  const errors: string[] = []
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return { errors: ['The body must be a JSON object.'] }
  const b = body as Record<string, unknown>
  const side = b.side
  if (side !== 'BUY' && side !== 'SELL') errors.push('side must be BUY or SELL.')
  const symbol = typeof b.symbol === 'string' ? findInstrument(normSymbol(b.symbol))?.symbol : undefined
  if (!symbol) errors.push('symbol must be a listed instrument.')
  if (typeof b.quantity !== 'number' || !Number.isInteger(b.quantity) || b.quantity < 1) errors.push('quantity must be a whole number of at least 1.')
  if (typeof b.orderType !== 'string') errors.push('orderType is required (only LIMIT is accepted).')
  if (typeof b.price !== 'number' || !Number.isFinite(b.price) || b.price <= 0) errors.push('price must be a positive number.')
  const product = b.product ?? 'INTRADAY'
  if (product !== 'INTRADAY') errors.push('product must be INTRADAY.')
  const validity = b.validity ?? 'DAY'
  if (validity !== 'DAY') errors.push('validity must be DAY.')
  if (typeof b.correlationId !== 'string' || !CORRELATION_ID.test(b.correlationId)) {
    errors.push('correlationId is required: 1-30 characters from A-Z, a-z, 0-9, - and _.')
  }
  if (b.confirm !== undefined && typeof b.confirm !== 'string') errors.push('confirm must be a string.')
  if (errors.length) return { errors }
  return {
    intent: {
      side: side as OrderIntent['side'], symbol: symbol!, quantity: b.quantity as number,
      orderType: b.orderType as 'LIMIT', price: b.price as number, product: 'INTRADAY', validity: 'DAY',
      correlationId: b.correlationId as string,
    },
    confirm: (b.confirm as string | undefined) ?? null,
  }
}

/** Why trading is halted, or null. Checked on every call: the file or the variable can appear at any time. */
export function killSwitch(o: { env: Record<string, string | undefined>; killFile?: string; exists?: (p: string) => boolean }): string | null {
  if (o.env.NCT_KILL?.trim() === '1') return 'Kill switch is on (NCT_KILL=1).'
  const file = o.killFile ?? KILL_FILE
  if ((o.exists ?? existsSync)(file)) return `Kill switch is on (${file} exists).`
  return null
}

/** True when `price` is a whole number of ticks (to a tenth of a paisa, against float noise). */
export const onTick = (price: number, tick: number) => Math.abs(price / tick - Math.round(price / tick)) < 1e-6

/** `price` moved down to the tick grid (a BUY limit never rounds up), to whole paise. */
export const floorToTick = (price: number, tick: number) => Math.round(Math.floor(price / tick + 1e-9) * tick * 100) / 100

/** Every guard an order fails (empty = it may proceed). The kill switch is checked separately, first. */
export function checkGuards(intent: OrderIntent, ctx: { now: number; lastPrice: number | null; tick: number | null }): GuardFailure[] {
  const out: GuardFailure[] = []
  const fail = (guard: string, message: string) => out.push({ guard, message })
  if (intent.orderType !== 'LIMIT') fail('order_type', `Only LIMIT orders are allowed, not ${intent.orderType}.`)
  if (intent.quantity > LIMITS.maxQuantity) fail('max_quantity', `Quantity ${intent.quantity} is over the maximum of ${LIMITS.maxQuantity}.`)
  const value = intent.quantity * intent.price
  if (value > LIMITS.maxOrderValue) fail('max_order_value', `Order value ₹${value.toFixed(2)} is over the maximum of ₹${LIMITS.maxOrderValue}.`)
  const { minutes } = istParts(ctx.now)
  if (!isTradingDay(ctx.now)) fail('market_hours', 'Today is not a trading day (weekend or NSE holiday).')
  else if (minutes < LIMITS.windowStartMin || minutes >= LIMITS.windowEndMin) fail('market_hours', 'Orders are accepted only from 09:15 to 15:15 IST.')
  if (ctx.lastPrice === null) fail('last_price', 'No last price is available, so the price band cannot be checked.')
  else {
    const dev = Math.abs(intent.price - ctx.lastPrice) / ctx.lastPrice
    if (dev > LIMITS.maxPriceDeviation) {
      fail('price_band', `Limit ₹${intent.price} is ${(dev * 100).toFixed(1)}% from the last price ₹${ctx.lastPrice}; the maximum is ${LIMITS.maxPriceDeviation * 100}%.`)
    }
  }
  if (ctx.tick !== null && !onTick(intent.price, ctx.tick)) fail('tick_size', `Limit ₹${intent.price} is not a multiple of the tick size ₹${ctx.tick}.`)
  return out
}

/**
 * Whether a real request may go to the broker, where, and if not, why not (all reasons).
 *   sandbox send: DHAN_ENV=sandbox AND DRY_RUN=false AND confirm="PLACE_REAL_ORDER"
 *   live send:    DHAN_ENV=live    AND DRY_RUN=false AND confirm="PLACE_REAL_ORDER"
 * The target is always DHAN_ENV, so it always comes with that environment's
 * base URL and credentials (config.ts reads only the active environment's
 * credential variables). Fail-safe config turns any missing or odd DHAN_ENV /
 * DRY_RUN into sandbox with DRY_RUN=true, which never sends.
 */
export function realSendAllowed(config: { env: DhanEnv; dryRun: boolean }, confirm: string | null | undefined): { allowed: boolean; target: DhanEnv; reasons: string[] } {
  const reasons: string[] = []
  if (config.env !== 'live' && config.env !== 'sandbox') reasons.push('DHAN_ENV is neither live nor sandbox')
  if (config.dryRun !== false) reasons.push('DRY_RUN is not false')
  if (confirm !== CONFIRM_PHRASE) reasons.push(`the request did not carry confirm="${CONFIRM_PHRASE}"`)
  return { allowed: reasons.length === 0, target: config.env, reasons }
}
