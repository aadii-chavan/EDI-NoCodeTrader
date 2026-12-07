/**
 * The strategy a live run from the command line uses: buy 1 share of
 * `symbol` at once ("immediate" entry, no conditions), with take-profit and
 * stop-loss percentages. Validate it with core's validateSpec before use.
 */
import { defaultSpec } from '@nct/core'
import type { StrategySpec } from '@nct/core'

export const DEFAULT_LIVE_PCT = 0.3

export function immediateBuySpec(symbol: string, takeProfitPct = DEFAULT_LIVE_PCT, stopLossPct = DEFAULT_LIVE_PCT): StrategySpec {
  const base = defaultSpec(symbol)
  return {
    ...base,
    entryMode: 'immediate',
    conditions: [],
    window: null,
    action: { side: 'BUY', symbol, sizing: { mode: 'auto' } },
    exits: { takeProfitPct, stopLossPct },
  }
}
