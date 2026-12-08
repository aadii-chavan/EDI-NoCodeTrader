/**
 * Status chips (pure, tested): one look for every status the app shows.
 * Modes: SIMULATED, LIVE DATA, LIVE, DRY. Live-run stages: ARMED, ENTERING,
 * HOLDING, EXITING, CLOSED, and the ends that need a look.
 */
import type { LiveStatus } from '../server/api'

export type ChipKind =
  | 'SIMULATED' | 'LIVE DATA' | 'LIVE' | 'DRY'
  | 'ARMED' | 'ENTERING' | 'HOLDING' | 'EXITING' | 'CLOSED' | 'NO SIGNAL' | 'STOPPED' | 'NOT FILLED' | 'REJECTED'
  | 'NEEDS ATTENTION' | 'ACKNOWLEDGED'

export type ChipTone = 'sim' | 'data' | 'live' | 'dry' | 'armed' | 'active' | 'done' | 'quiet' | 'alert'

export const CHIP_TONE: Record<ChipKind, ChipTone> = {
  'SIMULATED': 'sim', 'LIVE DATA': 'data', 'LIVE': 'live', 'DRY': 'dry',
  'ARMED': 'armed', 'ENTERING': 'active', 'HOLDING': 'active', 'EXITING': 'active',
  'CLOSED': 'done', 'NO SIGNAL': 'quiet', 'STOPPED': 'quiet', 'NOT FILLED': 'quiet', 'REJECTED': 'alert',
  'NEEDS ATTENTION': 'alert', 'ACKNOWLEDGED': 'quiet',
}

/** Text colours all meet 4.5:1 on their background. `pulse`: in progress on live data. */
export const TONE_STYLE: Record<ChipTone, { bg: string; border: string; color: string; dot: string; pulse: boolean }> = {
  sim: { bg: '#fffefb', border: 'rgba(20,20,15,.16)', color: '#15150f', dot: '#6c9c16', pulse: false },
  data: { bg: '#f8f2e2', border: '#e3d5ae', color: '#5d4a14', dot: '#c79b1e', pulse: true },
  live: { bg: '#fdf1ed', border: '#f0c9bd', color: '#8d3120', dot: '#a8341f', pulse: true },
  dry: { bg: '#eef0f6', border: '#cfd5e6', color: '#323b5c', dot: '#5b6796', pulse: false },
  armed: { bg: '#f4fbd9', border: '#cfe88a', color: '#3d5416', dot: '#6c9c16', pulse: true },
  active: { bg: '#15150f', border: '#15150f', color: '#fdfcf9', dot: '#d8f533', pulse: true },
  done: { bg: '#eafbc9', border: '#bfe479', color: '#3d5416', dot: '#3d6b12', pulse: false },
  quiet: { bg: 'rgba(20,20,15,.05)', border: 'rgba(20,20,15,.1)', color: '#5f5b52', dot: '#a7a39a', pulse: false },
  alert: { bg: '#fdf1ed', border: '#f0c9bd', color: '#8d3120', dot: '#a8341f', pulse: false },
}

const LIVE_CHIP: Record<LiveStatus, ChipKind> = {
  armed: 'ARMED', entering: 'ENTERING', holding: 'HOLDING', exiting: 'EXITING', closed: 'CLOSED',
  entry_not_filled: 'NOT FILLED', entry_rejected: 'REJECTED', stopped: 'STOPPED', no_signal: 'NO SIGNAL',
  needs_attention: 'NEEDS ATTENTION', acknowledged: 'ACKNOWLEDGED',
}
export const liveChip = (s: LiveStatus): ChipKind => LIVE_CHIP[s]
