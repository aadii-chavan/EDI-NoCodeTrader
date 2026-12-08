import type { CSSProperties, ReactNode } from 'react'
import { C, F, RADIUS, SHADOW, SPACE, TYPE } from '../lib/theme'
import { HoverBtn } from './Hoverable'
import type { Pill } from '../state/types'

/** Small uppercase field label. */
export function Label({ children, style }: { children: ReactNode; style?: CSSProperties }) {
  return (
    <div
      style={{
        font: `700 9px/1 ${F.body}`,
        letterSpacing: '.16em',
        textTransform: 'uppercase',
        color: C.faint,
        marginBottom: 8,
        ...style,
      }}
    >
      {children}
    </div>
  )
}

/** Step eyebrow above a section heading. */
export function Eyebrow({ children, style }: { children: ReactNode; style?: CSSProperties }) {
  return (
    <div
      style={{
        font: `700 10px/1 ${F.body}`,
        letterSpacing: '.16em',
        textTransform: 'uppercase',
        color: C.faint,
        ...style,
      }}
    >
      {children}
    </div>
  )
}

const cardStyle: CSSProperties = {
  background: C.surface,
  border: '1px solid rgba(20,20,15,.08)',
  borderRadius: RADIUS.card,
  padding: 28,
  boxShadow: SHADOW.card,
}

/** A section title shared by the Monitor and the Builder: title, optional note, optional step number. */
export function SectionHead({ title, note, step, action }: { title: string; note?: string; step?: number; action?: ReactNode }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '8px 12px', marginBottom: SPACE.lg }}>
      {step !== undefined && (
        <span aria-hidden style={{ width: 26, height: 26, borderRadius: '50%', background: C.ink, color: C.lime, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', font: `700 12px/1 ${F.body}` }}>{step}</span>
      )}
      <h2 style={{ margin: 0, font: TYPE.h3, letterSpacing: '-.01em' }}>{step !== undefined && <span className="nct-sr-only">Step {step}: </span>}{title}</h2>
      {note && <span style={{ font: TYPE.micro, letterSpacing: '.13em', textTransform: 'uppercase', color: C.faint }}>{note}</span>}
      {action && <span style={{ marginLeft: 'auto' }}>{action}</span>}
    </div>
  )
}

export function Section({ children, style }: { children: ReactNode; style?: CSSProperties }) {
  return <section style={{ ...cardStyle, ...style }}>{children}</section>
}

const fieldBase: CSSProperties = {
  width: '100%',
  padding: '13px 15px',
  border: `1px solid rgba(20,20,15,.14)`,
  borderRadius: 14,
  background: '#fff',
  font: `600 15px/1.2 ${F.body}`,
  color: C.ink,
}

/** Locked fields (a live strategy) read as read-only rather than editable. */
const disabledField: CSSProperties = {
  background: 'rgba(20,20,15,.03)', color: C.muted, cursor: 'not-allowed',
}

export function TextField({
  value, onChange, onFocus, onBlur, disabled, placeholder, style, type = 'text', ariaLabel,
}: {
  value: string
  onChange: (v: string) => void
  onFocus?: () => void
  onBlur?: () => void
  disabled?: boolean
  placeholder?: string
  style?: CSSProperties
  type?: string
  ariaLabel?: string
}) {
  return (
    <input
      type={type}
      aria-label={ariaLabel}
      value={value}
      onChange={e => onChange(e.target.value)}
      onFocus={onFocus}
      onBlur={onBlur}
      disabled={disabled}
      placeholder={placeholder}
      style={{ ...fieldBase, ...(disabled ? disabledField : null), ...style }}
    />
  )
}

export function SelectField({
  value, onChange, disabled, options, ariaLabel,
}: {
  value: string
  onChange: (v: string) => void
  disabled?: boolean
  options: string[]
  /** The visible label's text (Label above is not a <label for>). */
  ariaLabel?: string
}) {
  return (
    <select
      aria-label={ariaLabel}
      value={value}
      onChange={e => onChange(e.target.value)}
      disabled={disabled}
      style={{
        ...fieldBase, appearance: 'none', cursor: 'pointer',
        ...(disabled ? disabledField : null),
      }}
    >
      {options.map(o => (
        <option key={o} value={o}>
          {o}
        </option>
      ))}
    </select>
  )
}

/** Segmented pill group — the mockup's recurring on/off button row. */
export function Segmented({
  items, pad = '11px 26px', radius = 11, wrapRadius = 14, gap = 4, letterSpacing = '.13em', upper,
  disabled,
}: {
  items: { label: string; on: boolean; pick: () => void }[]
  disabled?: boolean
  pad?: string
  radius?: number
  wrapRadius?: number
  gap?: number
  letterSpacing?: string
  upper?: boolean
}) {
  return (
    <div
      style={{
        display: 'flex', gap, padding: 4, borderRadius: wrapRadius,
        background: C.hover, width: 'max-content', maxWidth: '100%', flexWrap: 'wrap',
        opacity: disabled ? 0.55 : 1,
      }}
    >
      {items.map(s => (
        <button
          key={s.label}
          type="button"
          onClick={s.pick}
          disabled={disabled}
          aria-pressed={s.on}
          style={{
            border: 'none', cursor: disabled ? 'not-allowed' : 'pointer', padding: pad, borderRadius: radius,
            background: s.on ? C.ink : 'transparent',
            color: s.on ? C.inkInv : '#8b877c',
            font: `${s.on ? 700 : 600} 11px/1 ${F.body}`,
            letterSpacing,
            textTransform: upper ? 'uppercase' : 'none',
          }}
        >
          {s.label}
        </button>
      ))}
    </div>
  )
}

/** Pill-shaped toggle switch. */
export function Toggle({
  on, onClick, size = 'lg', disabled, label,
}: {
  on: boolean; onClick: () => void; size?: 'lg' | 'sm'; disabled?: boolean; label?: string
}) {
  const w = size === 'lg' ? 52 : 44
  const h = size === 'lg' ? 30 : 26
  const k = size === 'lg' ? 24 : 20
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
      style={{
        flex: 'none', width: w, height: h, borderRadius: 999,
        cursor: disabled ? 'not-allowed' : 'pointer', opacity: disabled ? 0.5 : 1,
        border: on ? 'none' : '1px solid rgba(20,20,15,.12)',
        background: on ? C.ink : 'rgba(20,20,15,.06)',
        display: 'flex', alignItems: 'center',
        justifyContent: on ? 'flex-end' : 'flex-start',
        padding: 3,
      }}
    >
      <span
        style={{
          width: k, height: k, borderRadius: '50%',
          background: on ? C.lime : '#fff',
          boxShadow: on ? undefined : '0 1px 3px rgba(20,20,15,.2)',
        }}
      />
    </button>
  )
}

/** Renders a plain-language strategy sentence with inline value pills. */
export function Sentence({
  parts, fontSize, pillPad = '1px 10px', pillRadius = 9,
}: {
  parts: Pill[]
  fontSize: string
  pillPad?: string
  pillRadius?: number
}) {
  return (
    <p
      style={{
        margin: 0,
        font: `400 ${fontSize} ${F.display}`,
        letterSpacing: '-.015em',
        color: C.ink,
        textWrap: 'pretty',
      }}
    >
      {parts.map((p, i) =>
        p.pill ? (
          <span
            key={i}
            style={{
              display: 'inline-block', padding: pillPad, margin: '0 1px',
              border: `1px solid ${C.line5}`, borderRadius: pillRadius,
              background: C.surfaceAlt, font: `600 .86em/1.5 ${F.body}`,
            }}
          >
            {p.t}
          </span>
        ) : (
          <span key={i} style={{ whiteSpace: 'pre-wrap' }}>
            {p.t}
          </span>
        ),
      )}
    </p>
  )
}

/** Dark primary CTA. */
export function PrimaryBtn({
  onClick, children, style, disabled,
}: {
  onClick: () => void
  children: ReactNode
  style?: CSSProperties
  disabled?: boolean
}) {
  return (
    <HoverBtn
      onClick={onClick}
      disabled={disabled}
      hover={{ background: '#2c2c22' }}
      style={{
        display: 'inline-flex', alignItems: 'center', gap: 12,
        padding: '19px 32px', borderRadius: 999, border: 'none',
        background: C.ink, color: C.inkInv, cursor: 'pointer',
        font: `700 12px/1 ${F.body}`, letterSpacing: '.14em', textTransform: 'uppercase',
        ...(disabled ? { opacity: 0.4, cursor: 'not-allowed' } : null),
        ...style,
      }}
    >
      {children}
    </HoverBtn>
  )
}

/** Underlined text link used for secondary navigation. */
export function LinkBtn({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={{
        border: 'none', background: 'transparent', cursor: 'pointer',
        font: `700 11px/1 ${F.body}`, letterSpacing: '.12em', textTransform: 'uppercase',
        color: C.muted, borderBottom: `1px solid ${C.line5}`, padding: '0 0 4px',
      }}
    >
      {children}
    </button>
  )
}

export function StatTile({
  value, label, color, ghost, ghostChar,
}: {
  value: string
  label: string
  color: string
  ghost: boolean
  ghostChar: string
}) {
  return (
    <div
      style={{
        position: 'relative', overflow: 'hidden',
        border: `1px solid ${C.line}`, borderRadius: 18,
        padding: '20px 18px', background: C.surfaceAlt,
      }}
    >
      {ghost && (
        <div
          style={{
            position: 'absolute', right: -6, bottom: -34,
            font: `800 96px/1 ${F.display}`, color: 'rgba(20,20,15,.045)',
            pointerEvents: 'none', userSelect: 'none',
          }}
        >
          {ghostChar}
        </div>
      )}
      <div
        style={{
          position: 'relative', font: `700 38px/1 ${F.display}`,
          letterSpacing: '-.04em', color,
        }}
      >
        {value}
      </div>
      <div
        style={{
          position: 'relative', marginTop: 10, font: `600 11px/1.3 ${F.body}`,
          letterSpacing: '.1em', textTransform: 'uppercase', color: '#8b877c',
        }}
      >
        {label}
      </div>
    </div>
  )
}

/** "← Back to …" link shown at the top of a page. */
export function BackLink({
  onClick, children, style,
}: {
  onClick: () => void; children: ReactNode; style?: CSSProperties
}) {
  return (
    <HoverBtn
      onClick={onClick}
      hover={{ color: C.ink, background: C.hover }}
      style={{
        display: 'inline-flex', alignItems: 'center', gap: 8, alignSelf: 'flex-start',
        border: 'none', background: 'transparent', cursor: 'pointer',
        padding: '8px 12px 8px 8px', margin: '0 0 0 -8px', borderRadius: 999,
        font: `700 10.5px/1 ${F.body}`, letterSpacing: '.12em', textTransform: 'uppercase',
        color: C.muted, ...style,
      }}
    >
      <svg width="12" height="10" viewBox="0 0 12 10" aria-hidden>
        <path
          d="M5 1L1 5l4 4M1 5h10" fill="none" stroke="currentColor"
          strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"
        />
      </svg>
      {children}
    </HoverBtn>
  )
}

/** A one-line notice in the builder's amber warning style, with an optional dismiss. */
export function Banner({ children, onDismiss }: { children: ReactNode; onDismiss?: () => void }) {
  return (
    <div
      role="status"
      style={{
        display: 'flex', alignItems: 'center', gap: 12, padding: '15px 20px',
        borderRadius: 16, background: '#fff6e0', border: '1px solid #edd49a',
        animation: 'fadein .3s ease',
      }}
    >
      <span
        style={{
          width: 9, height: 9, flexShrink: 0, borderRadius: 2, background: '#c08a12',
          transform: 'rotate(45deg)',
        }}
      />
      <span style={{ flex: 1, font: `600 13px/1.4 ${F.body}`, color: '#6b4e07' }}>{children}</span>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          style={{
            border: 'none', background: 'transparent', cursor: 'pointer', padding: 4,
            font: `700 10px/1 ${F.body}`, letterSpacing: '.12em', textTransform: 'uppercase', color: '#6b4e07',
          }}
        >
          Dismiss
        </button>
      )}
    </div>
  )
}
