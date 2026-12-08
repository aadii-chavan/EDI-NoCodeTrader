import { CHIP_TONE, TONE_STYLE } from '../lib/chips'
import type { ChipKind } from '../lib/chips'
import { F } from '../lib/theme'

/** A status chip: SIMULATED, LIVE DATA, LIVE, DRY, ARMED, HOLDING, CLOSED, ... */
export function StatusChip({ kind, title }: { kind: ChipKind; title?: string }) {
  const t = TONE_STYLE[CHIP_TONE[kind]]
  return (
    <span
      title={title}
      style={{
        display: 'inline-flex', alignItems: 'center', gap: 7, padding: '6px 11px 6px 9px', borderRadius: 999,
        background: t.bg, border: `1px solid ${t.border}`, color: t.color,
        font: `700 10.5px/1 ${F.body}`, letterSpacing: '.11em', textTransform: 'uppercase', whiteSpace: 'nowrap', flex: 'none',
      }}
    >
      <span className={t.pulse ? 'nct-live-dot' : undefined} aria-hidden style={{ width: 7, height: 7, borderRadius: '50%', background: t.dot, ...(t.pulse ? { boxShadow: undefined } : {}) }} />
      {kind}
    </span>
  )
}
