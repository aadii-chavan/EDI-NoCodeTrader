/**
 * "Your strategies" on the Live Monitor. Pure and tested.
 *
 * Every saved strategy (never-saved Builder drafts are left out, as on the
 * Strategies page), newest first, with a status chip and whether it can
 * start a live run. "Live" means the server's tracked live run, started
 * from this strategy, is in progress. The app's in-browser activation is
 * a simulation on sample prices and is called "Simulated live".
 */
import { displayName } from '@nct/core'
import type { Strategy } from '@nct/core'
import { isListed } from './drafts'
import type { Unsaved } from './drafts'
import { liveIneligible } from '../server/liveStart'

export type Chip = 'Live' | 'Draft' | 'Paper running' | 'Paper complete' | 'Simulated live' | 'Simulated, paused'

export type MonitorRow = {
  id: string
  name: string
  symbol: string
  chip: Chip
  /** Why Run live can't start for it (no exit, not a BUY), or null. */
  runLiveBlocked: string | null
}

const CHIP: Record<Strategy['status'], Chip> = {
  draft: 'Draft', paper_running: 'Paper running', paper_complete: 'Paper complete', live: 'Simulated live', paused: 'Simulated, paused',
}

export function monitorRows(strategies: readonly Strategy[], unsaved: Unsaved, live: { strategyId: string | null; active: boolean }): MonitorRow[] {
  return strategies
    .filter(s => isListed(s, unsaved))
    .slice()
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map(s => ({
      id: s.id,
      name: displayName(s),
      symbol: s.spec.action.symbol,
      chip: live.active && live.strategyId === s.id ? 'Live' : CHIP[s.status],
      runLiveBlocked: liveIneligible(s.spec),
    }))
}
