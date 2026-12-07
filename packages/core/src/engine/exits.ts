/**
 * Exit levels and price ticks, shared by the paper engine and the server's
 * live runner and order guards. Pure.
 */
import type { StrategySpec } from '../state/strategy'

/**
 * Stop and target prices for a position entered at `entry`, from the spec's
 * percentages (null when that exit is off). Long: target above, stop below;
 * short: the reverse.
 */
export function exitLevels(side: 'BUY' | 'SELL', entry: number, exits: StrategySpec['exits']): { stopPrice: number | null; targetPrice: number | null } {
  const { takeProfitPct: tp, stopLossPct: sl } = exits
  const long = side === 'BUY'
  return {
    stopPrice: sl === null ? null : entry * (long ? 1 - sl / 100 : 1 + sl / 100),
    targetPrice: tp === null ? null : entry * (long ? 1 + tp / 100 : 1 - tp / 100),
  }
}

/** True when `price` is a whole number of ticks (to a millionth of a tick, against float noise). */
export const onTick = (price: number, tick: number) => Math.abs(price / tick - Math.round(price / tick)) < 1e-6

/** `price` moved down onto the tick grid, to whole paise. */
export const floorToTick = (price: number, tick: number) => Math.round(Math.floor(price / tick + 1e-9) * tick * 100) / 100

/** `price` moved up onto the tick grid, to whole paise. */
export const ceilToTick = (price: number, tick: number) => Math.round(Math.ceil(price / tick - 1e-9) * tick * 100) / 100
