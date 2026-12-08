import { describe, expect, it } from 'vitest'
import { CHIP_TONE, TONE_STYLE, liveChip } from './chips'
import type { LiveStatus } from '../server/api'
import { inr } from './uiFormat'

const lum = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) }

describe('inr', () => {
  it('formats rupees in Indian grouping with 2 decimals', () => {
    expect(inr(100000)).toBe('₹1,00,000.00')
    expect(inr(12345678.9)).toBe('₹1,23,45,678.90')
    expect(inr(0)).toBe('₹0.00')
    expect(inr(-1234.5)).toBe('−₹1,234.50')
    expect(inr(999.999)).toBe('₹1,000.00')
    expect(inr(null)).toBe('—')
    expect(inr(Number.NaN)).toBe('—')
    expect(inr(1500, 0)).toBe('₹1,500')
  })
})

describe('status chips', () => {
  it('every live-run status has a chip; the requested ones exist', () => {
    const all: LiveStatus[] = ['armed', 'entering', 'holding', 'exiting', 'closed', 'entry_not_filled', 'entry_rejected', 'stopped', 'no_signal', 'needs_attention', 'acknowledged']
    expect(all.map(liveChip)).toEqual(['ARMED', 'ENTERING', 'HOLDING', 'EXITING', 'CLOSED', 'NOT FILLED', 'REJECTED', 'STOPPED', 'NO SIGNAL', 'NEEDS ATTENTION', 'ACKNOWLEDGED'])
    for (const k of ['SIMULATED', 'LIVE DATA', 'LIVE', 'DRY', 'ARMED', 'HOLDING', 'CLOSED'] as const) expect(CHIP_TONE[k]).toBeDefined()
  })

  it('chip text meets WCAG AA contrast on solid backgrounds', () => {
    for (const [tone, s] of Object.entries(TONE_STYLE)) {
      if (!s.bg.startsWith('#')) continue // translucent backgrounds sit on white cards; checked against the card below
      expect([tone, contrast(s.color, s.bg) >= 4.5]).toEqual([tone, true])
    }
    expect(contrast(TONE_STYLE.quiet.color, '#fffefb')).toBeGreaterThanOrEqual(4.5)
  })
})
