/** Symbol normalisation shared by the form, the loader, validation and the engine. */
import type { StrategyCondition } from './conditions'

/** The one spelling of a symbol that validation, the feed and the engine all use. */
export const normSymbol = (s: string) => s.trim().toUpperCase()

/** A condition with its symbols normalised. */
export function normConditionSymbols(c: StrategyCondition): StrategyCondition {
  return c.kind === 'compare'
    ? { ...c, symbol: normSymbol(c.symbol), symbol2: normSymbol(c.symbol2) }
    : { ...c, symbol: normSymbol(c.symbol) }
}
