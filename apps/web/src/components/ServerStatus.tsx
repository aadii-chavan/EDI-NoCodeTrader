import { C, F } from '../lib/theme'
import { brokerPill, connectionRows } from '../server/mode'
import type { ServerStatus } from '../server/mode'

/** The read-only server connection rows (sign-up step 2 and Settings). */
export function ConnectionRows({ status, minWidth = 200 }: { status: ServerStatus; minWidth?: number }) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: `repeat(auto-fit,minmax(${minWidth}px,1fr))`, gap: 22 }}>
      {connectionRows(status).map(r => (
        <div key={r.label}>
          <div style={{ font: `600 10px/1 ${F.body}`, letterSpacing: '.13em', textTransform: 'uppercase', color: C.faint, marginBottom: 9 }}>
            {r.label}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span
              style={{
                width: 6, height: 6, borderRadius: '50%', flex: 'none',
                background: r.ok === true ? C.green : r.ok === false ? C.neg : C.faint,
              }}
            />
            <span style={{ font: `600 13px/1.4 ${F.mono}`, overflowWrap: 'anywhere' }}>{r.value}</span>
          </div>
        </div>
      ))}
    </div>
  )
}

const PILL_TONE = {
  ok: { bg: C.ink, fg: C.inkInv, dot: C.lime, border: 'transparent' },
  data: { bg: C.amberBg, fg: C.amberDeep, dot: C.amber, border: C.amberEdge },
  live: { bg: '#fdf1ed', fg: '#8d3120', dot: C.neg, border: '#c78d80' },
  offline: { bg: 'transparent', fg: C.muted, dot: C.faint, border: C.line4 },
} as const

/** The top-bar pill: the broker link as GET /mode reports it ("Dhan · DRY", "Server offline", ...). */
export function BrokerPill({ status }: { status: ServerStatus }) {
  // DEMO_MODE: no broker pill in the header (the run card and account heading still say simulated).
  if (status.state === 'online' && status.mode.demo?.on) return null
  const p = brokerPill(status)
  const t = PILL_TONE[p.tone]
  return (
    <div
      role="status"
      title={p.title}
      aria-label={`Broker: ${p.text}. ${p.title}`}
      style={{
        display: 'flex', alignItems: 'center', gap: 10, padding: '11px 18px 11px 14px', borderRadius: 999,
        background: t.bg, color: t.fg, border: `1px solid ${t.border}`,
      }}
    >
      <span
        style={{
          width: 8, height: 8, borderRadius: '50%', background: t.dot,
          animation: p.tone === 'offline' ? undefined : 'blip 2.4s ease-in-out infinite',
        }}
      />
      <span style={{ font: `700 11px/1 ${F.body}`, letterSpacing: '.1em', textTransform: 'uppercase', whiteSpace: 'nowrap' }}>
        {p.text}
      </span>
    </div>
  )
}
