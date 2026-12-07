/**
 * Demo session persistence. There is no backend here — signing in records who
 * the visitor claims to be so a refresh doesn't drop them back on the log-in
 * page. Never treat this as authentication.
 */
export type Session = {
  name: string
  email: string
  /** Connected broker; null while a new sign-up hasn't connected one yet, or after a disconnect. */
  broker: string | null
  /**
   * True after the user disconnected their broker: they keep using the app
   * (strategies paused, nothing can trade) until they connect one again.
   * Distinguishes "disconnected" from "never connected" (a new sign-up).
   */
  connectionLost?: boolean
  /** When the (simulated) broker link was made, epoch ms. */
  connectedAt?: number | null
}

/** Whether the app opens for this session: a broker is linked, or was linked and then disconnected. */
export const hasBrokerAccess = (s: Session) => s.broker !== null || s.connectionLost === true

const KEY = 'nct.session'

/** Storage can throw (private mode, blocked cookies), so every access is guarded. */
export function loadSession(): Session | null {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<Session>
    if (typeof parsed?.email !== 'string') return null
    // Sessions saved before `broker` existed came from a completed sign-in.
    const broker =
      typeof parsed.broker === 'string' ? parsed.broker : parsed.broker === null ? null : 'Zerodha'
    const connectedAt = typeof parsed.connectedAt === 'number' && Number.isFinite(parsed.connectedAt) ? parsed.connectedAt : null
    return { name: String(parsed.name ?? ''), email: parsed.email, broker, connectionLost: parsed.connectionLost === true, connectedAt }
  } catch {
    return null
  }
}

export function saveSession(s: Session): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s))
  } catch {
    // Non-fatal: the visitor just gets the log-in form again on refresh.
  }
}

export function clearSession(): void {
  try {
    localStorage.removeItem(KEY)
  } catch {
    // Non-fatal.
  }
}

/** "ananya.rao@email.com" -> "Ananya Rao": a display name when none was given. */
export function nameFromEmail(email: string): string {
  const local = email.split('@')[0] ?? ''
  const words = local.split(/[._\-+]+/).filter(Boolean)
  if (!words.length) return 'Trader'
  return words.map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(' ')
}
