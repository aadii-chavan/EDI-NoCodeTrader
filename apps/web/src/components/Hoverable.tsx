import { useState } from 'react'
import type { CSSProperties, KeyboardEvent, ReactNode, SyntheticEvent } from 'react'

type Props = {
  style: CSSProperties
  hover?: CSSProperties
  onClick?: (e: SyntheticEvent) => void
  title?: string
  ariaLabel?: string
  ariaExpanded?: boolean
  disabled?: boolean
  children?: ReactNode
}

const BORDER_LONGHANDS = ['borderColor', 'borderWidth', 'borderStyle'] as const

/**
 * React warns — and can drop styles — when a re-render mixes the `border`
 * shorthand with a longhand like `borderColor`. Base styles use the shorthand
 * (it reads closer to the source design), while hover patches usually only want
 * to shift the color, so expand the shorthand whenever the two would collide.
 */
function mergeHover(base: CSSProperties, patch: CSSProperties): CSSProperties {
  const touchesBorder = BORDER_LONGHANDS.some(k => k in patch)
  if (!touchesBorder || typeof base.border !== 'string') return { ...base, ...patch }

  const { border, ...rest } = base
  const expanded: CSSProperties = { ...rest }

  if (border.trim() === 'none') {
    expanded.borderStyle = 'none'
    expanded.borderWidth = 0
  } else {
    // "<width> <style> <color…>" — color may itself contain spaces, e.g. rgba(…).
    const [width, style, ...color] = border.trim().split(/\s+/)
    expanded.borderWidth = width
    expanded.borderStyle = style
    if (color.length) expanded.borderColor = color.join(' ')
  }

  return { ...expanded, ...patch }
}

export function HoverBtn({ style, hover, onClick, title, ariaLabel, ariaExpanded, disabled, children }: Props) {
  const [on, setOn] = useState(false)
  const active = on && hover && !disabled
  return (
    <button
      type="button"
      title={title}
      aria-label={ariaLabel}
      aria-expanded={ariaExpanded}
      disabled={disabled}
      onClick={onClick}
      onMouseEnter={() => setOn(true)}
      onMouseLeave={() => setOn(false)}
      onBlur={() => setOn(false)}
      style={active ? mergeHover(style, hover) : style}
    >
      {children}
    </button>
  )
}

/**
 * A clickable card. When it has an onClick it is also focusable and opens on
 * Enter / Space, like a button, so keyboard users can reach it.
 */
export function HoverDiv({ style, hover, onClick, ariaLabel, children }: Props) {
  const [on, setOn] = useState(false)
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    // Ignore keys typed into a control inside the card (e.g. the rename field).
    if (e.target !== e.currentTarget) return
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      onClick?.(e)
    }
  }
  return (
    <div
      onClick={onClick}
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      aria-label={ariaLabel}
      onKeyDown={onClick ? onKeyDown : undefined}
      onFocus={() => setOn(true)}
      onBlur={() => setOn(false)}
      onMouseEnter={() => setOn(true)}
      onMouseLeave={() => setOn(false)}
      style={on && hover ? mergeHover(style, hover) : style}
    >
      {children}
    </div>
  )
}
