/**
 * What the app shows about the server: the mode badge, the connection panel
 * rows, and whether a live run would be DRY or REAL. Pure, so it is tested
 * without a browser.
 */
import type { ApiResult, ModeInfo, ModeLabel } from './api'

export type ServerStatus =
  | { state: 'checking' }
  | { state: 'online'; mode: ModeInfo; checkedAt: number }
  | { state: 'offline'; message: string; checkedAt: number }
  /** Reachable, but the proxy's token was refused: the app can't use it, so it stays simulated. */
  | { state: 'unauthorized'; message: string; checkedAt: number }

export const OFFLINE_BADGE = 'SIMULATED (server offline)'

export type Badge = {
  /** SIMULATED, LIVE DATA, LIVE, or SIMULATED (server offline). */
  text: string
  /** Where orders would go: SANDBOX or LIVE; null without a server. */
  target: string | null
  tone: 'sim' | 'data' | 'live' | 'offline'
  /** Longer text for a tooltip / screen readers. */
  title: string
}

const LABELS: ModeLabel[] = ['SIMULATED', 'LIVE DATA', 'LIVE']

/** The server's label; recomputed from env and dryRun (the server's own rule) if it sent something else. */
export function labelOf(mode: Pick<ModeInfo, 'env' | 'dryRun' | 'label'>): ModeLabel {
  if (LABELS.includes(mode.label)) return mode.label
  return mode.env === 'sandbox' ? 'SIMULATED' : mode.dryRun ? 'LIVE DATA' : 'LIVE'
}

/** Real orders can be sent only with DRY_RUN=false on the server (and then only with the confirm phrase). */
export const realSendsEnabled = (mode: Pick<ModeInfo, 'dryRun'>) => mode.dryRun === false

/** A live run started now is DRY unless the server allows real sends. */
export const liveRunMode = (mode: Pick<ModeInfo, 'dryRun'>): 'REAL' | 'DRY' => (realSendsEnabled(mode) ? 'REAL' : 'DRY')

export function modeBadge(s: ServerStatus): Badge {
  switch (s.state) {
    case 'online': {
      const text = labelOf(s.mode)
      const target = s.mode.orders?.target ?? s.mode.env
      const sends = realSendsEnabled(s.mode) ? 'real sends on (with the confirm phrase)' : 'dry run: no orders sent'
      return {
        text, target: target.toUpperCase(), tone: text === 'LIVE' ? 'live' : text === 'LIVE DATA' ? 'data' : 'sim',
        title: `${text}: orders target ${target}; ${sends}.`,
      }
    }
    case 'checking':
      return { text: OFFLINE_BADGE, target: null, tone: 'offline', title: 'Checking the server… Until it answers the app uses its built-in simulated data.' }
    case 'unauthorized':
      return { text: OFFLINE_BADGE, target: null, tone: 'offline', title: `${s.message} The app uses its built-in simulated data.` }
    case 'offline':
      return { text: OFFLINE_BADGE, target: null, tone: 'offline', title: `${s.message} The app uses its built-in simulated data.` }
  }
}

export type PanelRow = { label: string; value: string; ok: boolean | null }

/** The read-only server connection panel. */
export function connectionRows(s: ServerStatus): PanelRow[] {
  if (s.state === 'online') {
    const m = s.mode
    return [
      { label: 'Server', value: 'Reachable', ok: true },
      { label: 'Mode', value: labelOf(m), ok: null },
      { label: 'Order target', value: `${m.orders?.target ?? m.env} · ${m.orders?.url ?? ''}`.replace(/ · $/, ''), ok: null },
      { label: 'Real sends', value: realSendsEnabled(m) ? 'Enabled (each order needs the confirm phrase)' : 'Off: dry run, nothing is sent', ok: realSendsEnabled(m) ? false : true },
      { label: 'Static IP', value: STATIC_IP_TEXT, ok: null },
    ]
  }
  const why = s.state === 'checking' ? 'Checking…' : s.message
  return [
    { label: 'Server', value: s.state === 'unauthorized' ? 'Reachable, token refused' : s.state === 'checking' ? 'Checking…' : 'Not reachable', ok: s.state === 'checking' ? null : false },
    { label: 'Mode', value: OFFLINE_BADGE, ok: null },
    { label: 'Order target', value: 'None (no server)', ok: null },
    { label: 'Real sends', value: 'Off', ok: true },
    { label: 'Static IP', value: STATIC_IP_TEXT, ok: null },
    ...(s.state === 'checking' ? [] : [{ label: 'Details', value: why, ok: null }]),
  ]
}

/** The status after a GET /mode answer. */
export function statusFrom(r: ApiResult<ModeInfo>, now: number): ServerStatus {
  if (r.ok) return { state: 'online', mode: r.data, checkedAt: now }
  if (r.kind === 'unauthorized') return { state: 'unauthorized', message: r.message, checkedAt: now }
  if (r.kind === 'offline') return { state: 'offline', message: r.message, checkedAt: now }
  return { state: 'offline', message: `The server answered ${r.status}: ${r.message}`, checkedAt: now }
}

/** The static IP is whitelisted in the Dhan console; nothing here can check it before a real order. */
export const STATIC_IP_TEXT = 'Set in Dhan; verified at the first live order'

export type Pill = { text: string; tone: 'ok' | 'data' | 'live' | 'offline'; title: string }

/** The top-bar pill: the broker link as the server reports it. */
export function brokerPill(s: ServerStatus): Pill {
  if (s.state === 'online') {
    const m = s.mode
    if (!realSendsEnabled(m)) return { text: 'Dhan · DRY', tone: 'ok', title: `${modeBadge(s).title} Orders are not sent.` }
    if (m.env === 'live') return { text: 'Dhan · LIVE', tone: 'live', title: 'Real sends are enabled to Dhan live (each order needs the confirm phrase).' }
    return { text: 'Dhan · SANDBOX', tone: 'data', title: 'Real sends are enabled to the Dhan sandbox (no real money).' }
  }
  if (s.state === 'checking') return { text: 'Server…', tone: 'offline', title: 'Checking the server.' }
  return { text: 'Server offline', tone: 'offline', title: `${s.message} The app uses its built-in simulated data.` }
}
