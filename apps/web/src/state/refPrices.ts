/**
 * Reference prices for the Builder's defaults (e.g. "price crosses above ₹X"
 * when a condition is added). Real last prices from the server once known
 * (useRefPrices); until then core's sample reference price.
 */
import { priceOf } from '@nct/core'

const real = new Map<string, number>()

export function setRealPrice(symbol: string, price: number): void {
  if (Number.isFinite(price) && price > 0) real.set(symbol, price)
}

/** The real last price when the server gave one, else the sample reference price, rounded to whole rupees. */
export function refPriceOf(symbol: string): number {
  return Math.round(real.get(symbol) ?? priceOf(symbol))
}

export const hasRealPrice = (symbol: string) => real.has(symbol)

/** Tests only. */
export const clearRealPrices = () => real.clear()
