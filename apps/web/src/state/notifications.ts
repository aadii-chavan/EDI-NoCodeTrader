/**
 * Notifications come from the audit ledger: the decisions a user would want
 * to hear about (fills, exits, rejections, gaps, pauses, completed paper
 * runs, activations). Nothing is made up; signals alone are not notified.
 */
import type { LedgerEntry, LedgerType } from '@nct/core'
import type { Screen } from './types'

export type Notification = {
  key: string
  at: number
  tag: string
  title: string
  body: string
  unread: boolean
  goTo: Screen
}

const TAGS: Partial<Record<LedgerType, string>> = {
  fill: 'Executed', exit: 'Exit', manual_exit: 'Exit', gap_exit: 'Exit', rejection: 'Rejected',
  gap: 'Gap', pause: 'Paused', paper_complete: 'Paper', activation: 'Active',
}

export const NOTIFY_LIMIT = 20

/** The newest notable ledger entries, newest first; entries after `readAt` are unread. */
export function notificationsFrom(entries: LedgerEntry[], readAt: number, limit = NOTIFY_LIMIT): Notification[] {
  const out: Notification[] = []
  for (let i = entries.length - 1; i >= 0 && out.length < limit; i--) {
    const e = entries[i]
    const tag = TAGS[e.type]
    if (!tag) continue
    const cut = e.reason.indexOf('. ')
    out.push({
      key: `n-${e.seq}`,
      at: e.ts,
      tag,
      title: `${e.strategyName}: ${cut > 0 ? e.reason.slice(0, cut) : e.reason}`,
      body: `${e.mode === 'paper' ? 'Paper run' : 'Live, simulated fills'}. ${cut > 0 ? e.reason.slice(cut + 2) : ''}`.trim(),
      unread: e.ts > readAt,
      goTo: e.type === 'gap' || e.type === 'pause' || e.type === 'activation' ? 'monitor' : 'audit',
    })
  }
  return out
}
