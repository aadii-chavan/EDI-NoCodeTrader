/**
 * Explainable position sizing. Never resizes silently: when the rules can't
 * produce an acceptable quantity the result is a rejection with a reason.
 *
 * The risk ceiling bounds the PLANNED worst-case loss of a trade:
 *   with a stop:  qty × |entry fill − exit fill at the stop| + round-trip costs
 *                 (entry fill = quote ± slippage; the stop sits stopLossPct
 *                 from the entry fill; the exit at the stop pays slippage too)
 *   no stop:      qty × entry fill + round-trip costs (the whole position)
 * maxQtyWithin is the largest qty whose planned loss fits the ceiling.
 *   Auto:  finalQty = floor(maxQty × min(1, avgATR / currentATR))
 *          avgATR = mean of ATR(14) over the last 20 bars
 *   Fixed: qty, rejected if its planned loss is above the ceiling
 * A price gap through the stop can still lose more than planned; the engine
 * flags such trades (see paper.ts).
 */
import { atr } from './indicators'
import { fillPrice, orderCosts } from './costs'
import type { Bar } from './types'
import type { StrategySpec } from '../state/strategy'
import { numIN, rupees } from '../lib/format'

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
  /** Planned loss per share: stop distance plus entry and exit slippage (the whole entry fill with no stop). */
  riskPerShare: number
  /** Planned worst-case loss of the quantity sized (or rejected), costs included. */
  plannedLoss: number
  reason: string
  reject?: 'risk_ceiling' | 'qty_below_one' | 'insufficient_capital'
}

export type PlannedLoss = { perShare: number; costs: number; loss: number; entry: number }

/** The planned worst case of `qty` shares entered at `quote`. */
export function plannedLoss(spec: StrategySpec, quote: number, qty: number): PlannedLoss {
  const side = spec.action.side
  const exitSide = side === 'BUY' ? 'SELL' : 'BUY'
  const entry = fillPrice(side, quote)
  const sl = spec.exits.stopLossPct
  if (sl === null) {
    const costs = orderCosts(side, qty, entry).total + orderCosts(exitSide, qty, entry).total
    return { perShare: entry, costs, loss: qty * entry + costs, entry }
  }
  const stop = entry * (side === 'BUY' ? 1 - sl / 100 : 1 + sl / 100)
  const exit = fillPrice(exitSide, stop)
  const perShare = Math.abs(entry - exit)
  const costs = orderCosts(side, qty, entry).total + orderCosts(exitSide, qty, exit).total
  return { perShare, costs, loss: qty * perShare + costs, entry }
}

/** The largest quantity whose planned loss fits the ceiling (0 if not even one share does). */
export function maxQtyWithin(spec: StrategySpec, quote: number): number {
  const fits = (q: number) => plannedLoss(spec, quote, q).loss <= spec.riskCeiling
  // The loss grows with qty, so binary-search below the cost-free bound.
  let lo = 0
  let hi = Math.floor(spec.riskCeiling / plannedLoss(spec, quote, 1).perShare)
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2)
    if (fits(mid)) lo = mid
    else hi = mid - 1
  }
  return lo
}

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

export function sizePosition(spec: StrategySpec, quote: number, bars: Bar[]): SizingResult {
  const sl = spec.exits.stopLossPct
  const unit = plannedLoss(spec, quote, 1)
  const maxQtyByRisk = maxQtyWithin(spec, quote)
  const ceiling = rupees(spec.riskCeiling)
  const basis = sl !== null
    ? `${rupees(unit.perShare)} planned loss per share (your ${numIN(sl)}% stop plus entry and exit slippage)`
    : 'no stop-loss, so the whole trade value plus costs must fit'
  const base = { maxQtyByRisk, riskPerShare: unit.perShare }

  if (spec.action.sizing.mode === 'fixed') {
    const qty = spec.action.sizing.qty
    const pl = plannedLoss(spec, quote, qty)
    if (pl.loss > spec.riskCeiling) {
      return {
        ...base, ok: false, baseQty: qty, atrRatio: 1, finalQty: 0, plannedLoss: pl.loss, reject: 'risk_ceiling',
        reason: `Fixed ${qty} shares could lose ${rupees(pl.loss)} at the stop, costs included, above your ${ceiling} ceiling (at most ${maxQtyByRisk} shares fit: ${basis}).`,
      }
    }
    return capitalCheck(spec, pl.entry, {
      ...base, ok: true, baseQty: qty, atrRatio: 1, finalQty: qty, plannedLoss: pl.loss,
      reason: `Fixed ${qty} shares: planned worst case ${rupees(pl.loss)} including costs, inside your ${ceiling} ceiling.`,
    })
  }

  const measured = atrRatio(bars)
  const ratio = measured ?? 1
  const finalQty = Math.floor(maxQtyByRisk * Math.min(ratio, 1))
  const vol = measured === null
    ? 'Not enough history for the volatility adjustment, so no reduction'
    : ratio >= 1
      ? `Volatility is at or below its 20-bar average (ATR ratio ${ratio.toFixed(2)}), so no reduction`
      : `Volatility is above its 20-bar average (ATR ratio ${ratio.toFixed(2)}), so size is reduced`
  if (finalQty < 1) {
    return {
      ...base, ok: false, baseQty: maxQtyByRisk, atrRatio: ratio, finalQty, plannedLoss: plannedLoss(spec, quote, 1).loss, reject: 'qty_below_one',
      reason: `Your ${ceiling} ceiling allows ${maxQtyByRisk} shares at ${basis}; after adjustment that is ${finalQty}, below one share.`,
    }
  }
  const pl = plannedLoss(spec, quote, finalQty)
  return capitalCheck(spec, pl.entry, {
    ...base, ok: true, baseQty: maxQtyByRisk, atrRatio: ratio, finalQty, plannedLoss: pl.loss,
    reason: `Up to ${maxQtyByRisk} shares fit your ${ceiling} ceiling (${basis}, costs included). ${vol}: ${finalQty} shares, planned worst case ${rupees(pl.loss)}.`,
  })
}

function capitalCheck(spec: StrategySpec, entry: number, r: SizingResult): SizingResult {
  const value = r.finalQty * entry
  if (value <= spec.paperCapital) return r
  return {
    ...r, ok: false, reject: 'insufficient_capital',
    reason: `${r.finalQty} shares cost ${rupees(value)}, more than the ${rupees(spec.paperCapital)} capital.`,
  }
}
