import { C, F, shadowSm } from '../lib/theme'
import { modeBadge } from '../server/mode'
import type { ServerStatus } from '../server/mode'

const TONE = {
  sim: { dot: C.green, bg: C.surface, ink: C.ink },
  data: { dot: C.amber, bg: C.amberBg, ink: C.amberDeep },
  live: { dot: C.neg, bg: '#fdf1ed', ink: '#8d3120' },
  offline: { dot: C.faint, bg: C.surface, ink: C.muted },
} as const

/** Always on screen: the server's mode and order target, or SIMULATED (server offline). */
export function ModeBadge({ status }: { status: ServerStatus }) {
  const b = modeBadge(status)
  const t = TONE[b.tone]
  return (
    <div
      role="status"
      aria-label={`Mode: ${b.title}`}
      title={b.title}
      style={{
        position: 'fixed', left: 16, bottom: 16, zIndex: 40, display: 'flex', alignItems: 'center', gap: 8,
        padding: '9px 14px', borderRadius: 999, background: t.bg, border: `1px solid ${C.line4}`,
        boxShadow: shadowSm, font: `700 10px/1 ${F.body}`, letterSpacing: '.12em', textTransform: 'uppercase', color: t.ink,
      }}
    >
      <span style={{ width: 7, height: 7, borderRadius: '50%', background: t.dot, flex: 'none' }} />
      <span>{b.text}</span>
      {b.target && <span style={{ color: C.muted, fontWeight: 600 }}>· orders → {b.target}</span>}
    </div>
  )
}
