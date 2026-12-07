/**
 * Explainable position sizing. Never resizes silently: when the rules can't
 * produce an acceptable quantity the result is a rejection with a reason.
 *
 *   riskPerShare = price × (stop-loss on ? stopLossPct / 100 : 1)
 *     (with no stop, the ceiling caps the notional value of the trade)
 *   maxQtyByRisk = floor(riskCeiling / riskPerShare)
 *   Auto:  finalQty = floor(min(maxQtyByRisk × avgATR / currentATR, maxQtyByRisk))
 *          avgATR = mean of ATR(14) over the last 20 bars
 *   Fixed: qty, rejected if qty × riskPerShare > riskCeiling
 */
import { atr } from './indicators'
import type { Bar } from './types'
import type { StrategySpec } from '../state/strategy'

export const SIZING_ATR_PERIOD = 14
export const SIZING_ATR_AVG_BARS = 20
/** Bars of history needed for the volatility adjustment. */
export const SIZING_BARS = SIZING_ATR_PERIOD + SIZING_ATR_AVG_BARS

export type SizingResult = {
  ok: boolean
  baseQty: number
  /** avgATR / currentATR (1 when there isn't enough history). */
  atrRatio: number
  maxQtyByRisk: number
  finalQty: number
  riskPerShare: number
  reason: string
  reject?: 'risk_ceiling' | 'qty_below_one' | 'insufficient_capital'
}

const money = (n: number) => '₹' + n.toLocaleString('en-IN', { maximumFractionDigits: 2 })

/** avgATR / currentATR over the given bars, or null without enough history. */
export function atrRatio(bars: Bar[]): number | null {
  const a = atr(bars, SIZING_ATR_PERIOD)
  const tail = a.slice(-SIZING_ATR_AVG_BARS)
  if (tail.length < SIZING_ATR_AVG_BARS || tail.some(v => v === null)) return null
  const cur = tail[tail.length - 1] as number
  if (cur <= 0) return null
  const avg = (tail as number[]).reduce((s, v) => s + v, 0) / tail.length
  return avg / cur
}

export function sizePosition(spec: StrategySpec, price: number, bars: Bar[]): SizingResult {
  const sl = spec.exits.stopLossPct
  const riskPerShare = price * (sl !== null ? sl / 100 : 1)
  const maxQtyByRisk = Math.floor(spec.riskCeiling / riskPerShare)
  const basis = sl !== null
    ? `${money(riskPerShare)} at risk per share (${sl}% stop on ${money(price)})`
    : `no stop-loss, so the ${money(spec.riskCeiling)} ceiling caps the trade value at ${money(price)} a share`
  const base = { maxQtyByRisk, riskPerShare }

  if (spec.action.sizing.mode === 'fixed') {
    const qty = spec.action.sizing.qty
    if (qty * riskPerShare > spec.riskCeiling) {
      return {
        ...base, ok: false, baseQty: qty, atrRatio: 1, finalQty: 0, reject: 'risk_ceiling',
        reason: `Fixed ${qty} shares would risk ${money(qty * riskPerShare)}, above your ${money(spec.riskCeiling)} ceiling (max ${maxQtyByRisk} at ${basis}).`,
      }
    }
    return capitalCheck(spec, price, { ...base, ok: true, baseQty: qty, atrRatio: 1, finalQty: qty, reason: `Fixed ${qty} shares; ${money(qty * riskPerShare)} at risk, inside your ${money(spec.riskCeiling)} ceiling.` })
  }

  const measured = atrRatio(bars)
  const ratio = measured ?? 1
  const finalQty = Math.floor(Math.min(maxQtyByRisk * ratio, maxQtyByRisk))
  const vol = measured === null
    ? 'Not enough history for the volatility adjustment, so no reduction'
    : ratio >= 1
      ? `Volatility is at or below its 20-bar average (ATR ratio ${ratio.toFixed(2)}), so no reduction`
      : `Volatility is above its 20-bar average (ATR ratio ${ratio.toFixed(2)}), so size is reduced`
  if (finalQty < 1) {
    return {
      ...base, ok: false, baseQty: maxQtyByRisk, atrRatio: ratio, finalQty, reject: 'qty_below_one',
      reason: `Your ${money(spec.riskCeiling)} ceiling allows ${maxQtyByRisk} shares at ${basis}; after adjustment that is ${finalQty}, below one share.`,
    }
  }
  return capitalCheck(spec, price, {
    ...base, ok: true, baseQty: maxQtyByRisk, atrRatio: ratio, finalQty,
    reason: `Up to ${maxQtyByRisk} shares fit your ${money(spec.riskCeiling)} ceiling (${basis}). ${vol}: ${finalQty} shares.`,
  })
}

function capitalCheck(spec: StrategySpec, price: number, r: SizingResult): SizingResult {
  const value = r.finalQty * price
  if (value <= spec.paperCapital) return r
  return {
    ...r, ok: false, reject: 'insufficient_capital',
    reason: `${r.finalQty} shares cost ${money(value)}, more than the ${money(spec.paperCapital)} capital.`,
  }
}
