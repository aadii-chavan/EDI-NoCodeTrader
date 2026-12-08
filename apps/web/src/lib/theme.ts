/** Design tokens lifted from the NoCodeTrader design-system mockup. */
export const C = {
  bg: '#f1efe9',
  surface: '#fffefb',
  surfaceAlt: '#faf8f3',
  rowAlt: '#fbfaf6',
  ink: '#15150f',
  inkInv: '#fdfcf9',
  // Text colours meet WCAG AA (4.5:1) on surface and surfaceAlt: muted 6.4:1, faint 4.8:1.
  muted: '#5f5b52',
  faint: '#757166',
  /** Decorative only (dots, rules, placeholders): never for text. */
  decor: '#a7a39a',
  soft: '#4f4b40',
  lime: '#d8f533',
  green: '#6c9c16',
  greenInk: '#3d5416',
  amber: '#c79b1e',
  amberInk: '#7a6535',
  amberDeep: '#5d4a14',
  amberBg: '#f8f2e2',
  amberLine: '#e3d5ae',
  amberEdge: '#d9c495',
  clay: '#d8a596',
  pos: '#3d6b12',
  neg: '#a8341f',
  line: 'rgba(20,20,15,.09)',
  line2: 'rgba(20,20,15,.06)',
  line3: 'rgba(20,20,15,.1)',
  line4: 'rgba(20,20,15,.16)',
  line5: 'rgba(20,20,15,.24)',
  hover: 'rgba(20,20,15,.05)',
  edgeStrong: 'rgba(20,20,15,.32)',
} as const

export const F = {
  display: 'Outfit,sans-serif',
  body: 'Manrope,system-ui,sans-serif',
  mono: 'JetBrains Mono,monospace',
} as const

/** Uppercase micro-label used throughout the mockup. */
export const caps = (size = 10, weight = 700): React.CSSProperties => ({
  font: `${weight} ${size}px/1 ${F.body}`,
  letterSpacing: '.13em',
  textTransform: 'uppercase',
})

export const shadowSm = '0 1px 2px rgba(20,20,15,.04)'
export const shadowPop = '0 34px 70px -34px rgba(20,20,15,.5)'

/** Semantic P&L colors. */
export const POS = C.pos
export const NEG = C.neg

/**
 * One type scale, one spacing scale, one radius and shadow set. New and
 * restyled UI uses these; numbers outside them are the exception.
 */
export const TYPE = {
  hero: `700 56px/1 ${F.display}`,
  h1: `700 40px/1.05 ${F.display}`,
  h2: `700 26px/1.15 ${F.display}`,
  h3: `700 18px/1.25 ${F.display}`,
  body: `500 15px/1.55 ${F.body}`,
  small: `500 13px/1.55 ${F.body}`,
  caption: `500 12px/1.5 ${F.body}`,
  micro: `700 10.5px/1 ${F.body}`,
  figure: `700 22px/1 ${F.mono}`,
  figureLg: `700 32px/1.05 ${F.mono}`,
} as const
export const SPACE = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32, xxxl: 48 } as const
export const RADIUS = { card: 22, inner: 14, control: 12, pill: 999 } as const
export const SHADOW = {
  sm: shadowSm,
  card: `${shadowSm},0 18px 40px -30px rgba(20,20,15,.3)`,
  raised: '0 1px 2px rgba(20,20,15,.06),0 24px 48px -28px rgba(20,20,15,.38)',
  pop: shadowPop,
} as const
