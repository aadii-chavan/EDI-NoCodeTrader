/** The live run's stage as a stepper, and the price between stop and target. */
import { C, F, TYPE } from '../lib/theme'
import { inr } from '../lib/uiFormat'
import { liveChip } from '../lib/chips'
import { priceBar, stageSteps } from '../lib/liveHero'
import type { StepState } from '../lib/liveHero'
import type { LiveRun } from '../server/api'
import { StatusChip } from './StatusChip'

const DOT: Record<StepState, { bg: string; border: string; text: string }> = {
  done: { bg: C.ink, border: C.ink, text: C.ink },
  current: { bg: C.lime, border: C.ink, text: C.ink },
  todo: { bg: C.surface, border: C.line5, text: C.muted },
  skipped: { bg: C.surface, border: C.line3, text: C.faint },
  ended: { bg: C.surface, border: C.muted, text: C.muted },
  attention: { bg: '#fdf1ed', border: C.neg, text: C.neg },
}
const STATE_WORD: Record<StepState, string> = { done: 'done', current: 'now', todo: 'to come', skipped: 'skipped', ended: 'ended here', attention: 'needs attention' }

export function LiveHeroHead({ run }: { run: LiveRun }) {
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '10px 14px' }}>
      <span style={{ font: TYPE.h2, letterSpacing: '-.02em' }}>{run.symbol}</span>
      {/* DEMO_MODE runs show no status / mode chips (the stage stepper below shows the stage). */}
      {run.target !== 'demo' && <StatusChip kind={liveChip(run.status)} />}
      {run.target !== 'demo' && <StatusChip kind={run.mode === 'DRY' ? 'DRY' : run.label} title={`Orders → ${run.target.toUpperCase()}`} />}
    </div>
  )
}

export function StageStepper({ run }: { run: LiveRun }) {
  const steps = stageSteps(run)
  return (
    <ol aria-label="Stage" style={{ listStyle: 'none', margin: '18px 0 0', padding: 0, display: 'grid', gridTemplateColumns: `repeat(${steps.length}, minmax(0,1fr))` }}>
      {steps.map((s, i) => {
        const d = DOT[s.state]
        return (
          <li key={s.label} aria-current={s.state === 'current' ? 'step' : undefined} style={{ position: 'relative', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8, minWidth: 0 }}>
            {i > 0 && (
              <span aria-hidden style={{ position: 'absolute', top: 7, right: '50%', width: '100%', height: 2, background: s.state === 'done' || s.state === 'current' ? C.ink : C.line3, zIndex: 0 }} />
            )}
            <span
              aria-hidden
              className={s.state === 'current' ? 'nct-live-dot' : undefined}
              style={{ position: 'relative', zIndex: 1, width: 16, height: 16, borderRadius: '50%', background: d.bg, border: `2px solid ${d.border}`, boxSizing: 'border-box', opacity: s.state === 'skipped' ? 0.6 : 1 }}
            />
            <span style={{ font: `${s.state === 'current' ? 700 : 600} 11.5px/1.2 ${F.body}`, color: d.text, textAlign: 'center', textDecoration: s.state === 'skipped' ? 'line-through' : undefined }}>
              {s.label}
              <span className="nct-sr-only">: {STATE_WORD[s.state]}</span>
            </span>
          </li>
        )
      })}
    </ol>
  )
}

export function PriceBarView({ run }: { run: LiveRun }) {
  const b = priceBar(run)
  if (!b) return null
  const pct = (p: number) => `${(p * 100).toFixed(1)}%`
  return (
    <div style={{ marginTop: 22 }} role="img" aria-label={`Price ${inr(b.price)}, between stop ${inr(b.stop)} and target ${inr(b.target)}${b.beyond ? `: at or past the ${b.beyond}` : ''}`}>
      <div style={{ position: 'relative', height: 10, borderRadius: 999, background: `linear-gradient(90deg, rgba(168,52,31,.22), rgba(20,20,15,.06) 50%, rgba(108,156,22,.28))` }}>
        {b.entryPos !== null && (
          <span aria-hidden title="Fill price" style={{ position: 'absolute', left: pct(b.entryPos), top: -3, width: 2, height: 16, background: C.muted, transform: 'translateX(-1px)' }} />
        )}
        <span aria-hidden style={{ position: 'absolute', left: pct(b.pricePos), top: '50%', width: 16, height: 16, borderRadius: '50%', background: C.ink, border: `3px solid ${C.lime}`, transform: 'translate(-50%,-50%)', transition: 'left .4s ease' }} />
      </div>
      <div className="nct-figure" style={{ display: 'flex', justifyContent: 'space-between', gap: 12, marginTop: 10, font: `600 12px/1.3 ${F.mono}` }}>
        <span style={{ color: C.neg }}>Stop {inr(b.stop)}</span>
        <span style={{ color: C.ink }}>Now {inr(b.price)}</span>
        <span style={{ color: C.pos }}>Target {inr(b.target)}</span>
      </div>
    </div>
  )
}
