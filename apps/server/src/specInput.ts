/**
 * A strategy spec from a request body: shape-checked with core's specOk and
 * its symbols normalised the way the web form does before validating. Shared
 * by POST /runs and POST /live-runs; callers then run core's validateSpec.
 */
import { normConditionSymbols, normSymbol, specOk } from '@nct/core'
import type { StrategySpec } from '@nct/core'

export function prepareSpec(v: unknown): { spec: StrategySpec } | { message: string } {
  if (!specOk(v, true)) return { message: 'The body is not a complete strategy spec.' }
  return {
    spec: {
      ...v,
      conditions: v.conditions.map(normConditionSymbols),
      action: { ...v.action, symbol: normSymbol(v.action.symbol) },
    },
  }
}
