/**
 * The tradable instruments. This list is the only source for symbol lookup and
 * validation: a strategy may only reference symbols that appear here.
 */
export type Instrument = {
  symbol: string
  name: string
  /** Reference price used to seed defaults and the fixture market feed. */
  refPrice: number
}

export const INSTRUMENTS: Instrument[] = [
  { symbol: 'RELIANCE', name: 'Reliance Industries Ltd', refPrice: 2850 },
  { symbol: 'TCS', name: 'Tata Consultancy Services', refPrice: 4120 },
  { symbol: 'INFY', name: 'Infosys Ltd', refPrice: 1585 },
  { symbol: 'HDFC BANK', name: 'HDFC Bank Ltd', refPrice: 1690 },
  { symbol: 'ICICI BANK', name: 'ICICI Bank Ltd', refPrice: 1245 },
  { symbol: 'WIPRO', name: 'Wipro Ltd', refPrice: 498 },
]

/** Exact (case-insensitive, trimmed) match against the instrument list. */
export function findInstrument(symbol: string, list: Instrument[] = INSTRUMENTS): Instrument | null {
  const s = symbol.trim().toUpperCase()
  return list.find(i => i.symbol === s) ?? null
}
