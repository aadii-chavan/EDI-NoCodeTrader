/**
 * Trading-cost and slippage ASSUMPTIONS for simulated fills. These model an
 * Indian discount broker's intraday equity charges and are approximations,
 * not quotes from any broker or exchange. Change them here; nothing else
 * hard-codes a rate.
 */

/** Slippage applied to every simulated fill: buys pay more, sells receive less. 0.05%. */
export const SLIPPAGE_PCT = 0.05

/** ASSUMPTION: brokerage per executed order = min(₹20, 0.03% of order value). */
export const BROKERAGE_FLAT = 20
export const BROKERAGE_PCT = 0.03
/** ASSUMPTION: Securities Transaction Tax, intraday, on the sell side only. */
export const STT_SELL_PCT = 0.025
/** ASSUMPTION: exchange transaction charges, both sides. */
export const EXCHANGE_TXN_PCT = 0.00297
/** ASSUMPTION: SEBI turnover fee, ₹10 per crore, both sides. */
export const SEBI_FEE_PCT = 0.0001
/** ASSUMPTION: stamp duty, intraday, buy side only. */
export const STAMP_BUY_PCT = 0.003
/** ASSUMPTION: GST on brokerage + exchange + SEBI charges. */
export const GST_PCT = 18

const pct = (value: number, p: number) => (value * p) / 100

/** Fill price after slippage for an order of the given side at `quote`. */
export function fillPrice(side: 'BUY' | 'SELL', quote: number): number {
  return side === 'BUY' ? quote * (1 + SLIPPAGE_PCT / 100) : quote * (1 - SLIPPAGE_PCT / 100)
}

export type CostBreakdown = {
  brokerage: number
  stt: number
  exchange: number
  sebi: number
  stamp: number
  gst: number
  total: number
}

/** Charges for one executed order (one leg) of `qty` shares at `price`. */
export function orderCosts(side: 'BUY' | 'SELL', qty: number, price: number): CostBreakdown {
  const value = qty * price
  const brokerage = Math.min(BROKERAGE_FLAT, pct(value, BROKERAGE_PCT))
  const stt = side === 'SELL' ? pct(value, STT_SELL_PCT) : 0
  const exchange = pct(value, EXCHANGE_TXN_PCT)
  const sebi = pct(value, SEBI_FEE_PCT)
  const stamp = side === 'BUY' ? pct(value, STAMP_BUY_PCT) : 0
  const gst = pct(brokerage + exchange + sebi, GST_PCT)
  const round2 = (n: number) => Math.round(n * 100) / 100
  const parts = {
    brokerage: round2(brokerage), stt: round2(stt), exchange: round2(exchange), sebi: round2(sebi),
    stamp: round2(stamp), gst: round2(gst),
  }
  // The total is the sum of the rounded parts, so a breakdown always adds up.
  const total = round2(parts.brokerage + parts.stt + parts.exchange + parts.sebi + parts.stamp + parts.gst)
  return { ...parts, total }
}
