/**
 * Whether the droplet server may be (re)started or stopped, from the live
 * run store. Used by scripts/live-runs.ts, which the demo's droplet scripts
 * call before touching the server.
 */
import { isActive } from './types'
import type { LiveRun } from './types'

export type Gate = { ok: true; lines: string[] } | { ok: false; code: 20 | 21; lines: string[] }

const describe = (r: LiveRun) => `${r.id} (${r.symbol}, ${r.status}, ${r.mode} to ${r.target.toUpperCase()}, position ${r.position.qty})`

/**
 * start: refuse while any run needs attention, and while a run is in
 *   progress on a running server (restarting would interrupt it).
 * stop: refuse while a run is in progress (entering, holding or exiting).
 */
export function liveGate(runs: readonly LiveRun[], purpose: 'start' | 'stop', serverRunning: boolean): Gate {
  const attention = runs.filter(r => r.status === 'needs_attention')
  const active = runs.filter(r => isActive(r.status))
  if (purpose === 'start' && attention.length) {
    return {
      ok: false, code: 20,
      lines: [
        ...attention.map(r => `Live run ${describe(r)} needs attention: ${r.message ?? ''}`),
        'Not starting the server. Check the position and any open order in the Dhan app, then acknowledge the run on the droplet:',
        ...attention.map(r => `  cd ~/nocodetrader/apps/server && set -a && . /etc/nct/env && set +a && node --import tsx scripts/live-runs.ts --ack ${r.id}`),
      ],
    }
  }
  if (active.length && (purpose === 'stop' || serverRunning)) {
    return {
      ok: false, code: 21,
      lines: [
        ...active.map(r => `Live run ${describe(r)} is in progress.`),
        purpose === 'stop'
          ? 'The droplet server was NOT stopped. Stop the run first (Stop in the web app), wait for it to end, then stop the demo again.'
          : 'The droplet server is running it, so it was NOT restarted. Stop the run first (or let it square off at 15:10 IST).',
      ],
    }
  }
  const notes = active.length
    ? active.map(r => `Live run ${describe(r)} was in progress when the server stopped: on start it is marked needs_attention and nothing is sent.`)
    : []
  return { ok: true, lines: notes }
}
