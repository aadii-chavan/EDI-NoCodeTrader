import { C, F, shadowSm } from '../lib/theme'
import { demoChrome, modeBadge } from '../server/mode'
import { TONE_STYLE } from '../lib/chips'
import type { ServerStatus } from '../server/mode'

// The shared chip tones (lib/chips.ts), so the badge and every status chip look alike.
const TONE = {
  sim: { dot: TONE_STYLE.sim.dot, bg: TONE_STYLE.sim.bg, ink: TONE_STYLE.sim.color },
  data: { dot: TONE_STYLE.data.dot, bg: TONE_STYLE.data.bg, ink: TONE_STYLE.data.color },
  live: { dot: TONE_STYLE.live.dot, bg: TONE_STYLE.live.bg, ink: TONE_STYLE.live.color },
  offline: { dot: C.decor, bg: C.surface, ink: C.muted },
} as const

/**
 * On screen everywhere (except DEMO_CLEAN_UI): the server's mode and order
 * target, or SIMULATED (server offline). Given onClick (DEMO_MODE), it is a
 * button that opens the demo controls.
 */
export function ModeBadge({ status, onClick, expanded }: { status: ServerStatus; onClick?: () => void; expanded?: boolean }) {
  // DEMO_CLEAN_UI (recording mode) hides this floating badge; the header pill still says SIMULATED BROKER · DEMO.
  if (!demoChrome(status).floatingBadge) return null
  const b = modeBadge(status)
  const t = TONE[b.tone]
  const style = {
    position: 'fixed', left: 16, bottom: 16, zIndex: 40, display: 'flex', alignItems: 'center', gap: 8,
    padding: '9px 14px', borderRadius: 999, background: t.bg, border: `1px solid ${expanded ? C.edgeStrong : C.line4}`,
    boxShadow: shadowSm, font: `700 10px/1 ${F.body}`, letterSpacing: '.12em', textTransform: 'uppercase', color: t.ink,
  } as const
  const inner = (
    <>
      <span style={{ width: 7, height: 7, borderRadius: '50%', background: t.dot, flex: 'none' }} />
      <span>{b.text}</span>
      {b.target && <span style={{ color: C.muted, fontWeight: 600 }}>· orders → {b.target}</span>}
      {onClick && <span aria-hidden style={{ color: C.muted, fontWeight: 600, marginLeft: 2 }}>{expanded ? '▾' : '▴'}</span>}
    </>
  )
  if (onClick) {
    return (
      <button type="button" onClick={onClick} aria-expanded={expanded === true} aria-controls="demo-controls"
        aria-label={`Mode: ${b.title} Opens the demo controls (replay speed, kill switch); D also opens them.`}
        title={`${b.title}\nClick (or press D) for replay speed and the kill switch.`} style={{ ...style, cursor: 'pointer' }}>
        {inner}
      </button>
    )
  }
  return (
    <div role="status" aria-label={`Mode: ${b.title}`} title={b.title} style={style}>
      {inner}
    </div>
  )
}
