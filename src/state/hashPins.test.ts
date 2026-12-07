/**
 * Byte-level pins. These literals were recorded from the code before the
 * workspace refactor: if any of them changes, a spec hash, the engine's
 * output or the ledger format has changed, and stored strategies / ledgers
 * would no longer verify. Do not update them to make a test pass.
 */
import { describe, expect, it } from 'vitest'
import { INSTRUMENTS } from '../data/instruments'
import { FixtureFeed } from '../engine/feed'
import { MARKET_CLOSE_MIN, MARKET_OPEN_MIN, istTime } from '../engine/market'
import { buildReport, createPaperRun, stepPaperRun } from '../engine/paper'
import { EMPTY_LEDGER, appendToLedger, collectDrafts, verifyChain } from './ledger'
import { createStrategy, defaultSpec, specHash } from './strategy'
import type { Strategy, StrategySpec } from './strategy'

/** Mon 7 Sep 2026 and Wed 9 Sep 2026 (IST), no holidays in between. */
const MON = Date.UTC(2026, 8, 7, 0, 0)
const WED = Date.UTC(2026, 8, 9, 0, 0)
const START = istTime(MON, MARKET_OPEN_MIN)
const END = istTime(WED, MARKET_CLOSE_MIN)

const multi: StrategySpec = {
  entryMode: 'condition',
  conditions: [
    {
      kind: 'rule', symbol: 'WIPRO', timeframe: '5m',
      left: { kind: 'indicator', indicator: 'volume', params: {} },
      comparator: 'crosses_above',
      right: { kind: 'indicator', indicator: 'avg_volume', params: { period: 20 }, multiplier: 2 },
    },
    {
      kind: 'rule', symbol: 'WIPRO', timeframe: '15m',
      left: { kind: 'indicator', indicator: 'rsi', params: { period: 14 } },
      comparator: 'is_below',
      right: { kind: 'value', value: 45 },
    },
  ],
  join: 'OR',
  window: { start: '09:30', end: '14:30', days: [1, 2, 3, 4, 5] },
  action: { side: 'BUY', symbol: 'WIPRO', sizing: { mode: 'fixed', qty: 10 } },
  exits: { takeProfitPct: 1, stopLossPct: 0.5 },
  riskCeiling: 2500,
  paperCapital: 500000,
}

describe('pinned hashes (must stay byte-identical)', () => {
  it('specHash of known specs', () => {
    expect(specHash(defaultSpec())).toBe('3c409290445c70a5')
    expect(specHash(multi)).toBe('20c134b240cbcdc9')
  })

  it('a deterministic 3-day paper run and its ledger chain', async () => {
    const feed = new FixtureFeed(INSTRUMENTS)
    const spec = multi
    const { run } = stepPaperRun(createPaperRun(specHash(spec), START), spec, feed, END)
    const report = buildReport(run)
    expect([run.status, run.tradingDaysCompleted, run.checks, run.signals, run.rejections, run.trades.length, report.netPnl])
      .toEqual(['complete', 3, 222, 45, 40, 5, 61.57])

    const st: Strategy = { ...createStrategy({ id: 'pin', name: 'Pin', spec, now: START }), status: 'paper_complete', paper: run }
    const { drafts, cursors } = collectDrafts(null, [st], {})
    const led = await appendToLedger(EMPTY_LEDGER, drafts, cursors)
    expect(led.entries.length).toBe(30)
    expect(led.entries[0].hash).toBe('498c26b88f375f6468ac78cb99828ba80f3c79ce1120f139d64340a26b9dbea9')
    expect(led.entries.at(-1)?.hash).toBe('f1c21e78333d5992299d0aaaf4e041015cb6ca348e4e7fa68e253bf5368873ad')
    expect(await verifyChain(led.entries)).toEqual({ state: 'verified' })
  })
})
