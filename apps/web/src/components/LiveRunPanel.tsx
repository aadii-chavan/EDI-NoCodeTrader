/**
 * The live run, in two parts sharing one tracker (useLiveRun, created once in App):
 *
 *   LiveRunCurrent: the tracked run from the server: stage, fill, target,
 *     stop, price, history, Stop and Acknowledge. Top of the Live Monitor,
 *     and in the Builder's Run live section.
 *   LiveRunStart: starts one immediate-entry run of 1 share for a strategy.
 *     DRY when the server is in dry-run mode (no confirm is sent); when real
 *     sends are enabled the user types the phrase, sent once, never stored.
 *     Refused without a take profit or stop loss.
 */
import { useState } from 'react'
import { rupees } from '@nct/core'
import type { StrategySpec } from '@nct/core'
import { C, F, NEG } from '../lib/theme'
import { istClock, shareGrammar, shares } from '../lib/uiFormat'
import { Eyebrow, LinkBtn, PrimaryBtn } from './ui'
import { liveRunMode } from '../server/mode'
import { CONFIRM_PHRASE, LIVE_LIMITS, exitsText, planLiveStart } from '../server/liveStart'
import { EXIT_TEXT, STAGE_TEXT, isLiveActive, liveBlocked, needsAttention } from '../server/poll'
import type { LiveRun } from '../server/api'
import type { LiveRunLink } from '../server/useLiveRun'
import type { ServerLink } from '../server/useServer'

const note = { font: `500 12px/1.6 ${F.body}`, color: C.muted } as const
const px = (p: number | null | undefined) => (p === null || p === undefined ? '—' : rupees(p))

/** The tracked live run, or a one-line "none" note when `emptyText` is given. */
export function LiveRunCurrent({ live, emptyText, strategyName }: { live: LiveRunLink; emptyText?: string; strategyName?: string | null }) {
  const s = live.state
  const run = s.run
  if (!s.id) {
    return (
      <>
        {emptyText && <div style={note}>{emptyText}</div>}
        {s.error && <div style={{ ...note, color: NEG, marginTop: 8 }}>{s.error}</div>}
      </>
    )
  }
  const inProgress = !run || isLiveActive(run.status)
  return (
    <div>
      {needsAttention(s) && run && (
        <div
          role="alert"
          style={{
            display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 14, padding: '15px 20px', marginBottom: 16,
            borderRadius: 16, background: '#fdf1ed', border: '1px solid #c78d80',
          }}
        >
          <div style={{ flex: '1 1 320px', font: `600 13px/1.5 ${F.body}`, color: '#8d3120' }}>
            Live run {run.id} needs attention. {run.message}
          </div>
          <PrimaryBtn onClick={live.ack} disabled={!!s.busy}>
            {s.busy === 'ack' ? 'Acknowledging…' : 'Acknowledge'}
          </PrimaryBtn>
        </div>
      )}
      {strategyName && <div style={{ ...note, marginBottom: 10 }}>Started from <b>{strategyName}</b>.</div>}
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 14 }}>
        {run && inProgress && (run.status === 'entering' || run.status === 'holding') && (
          <PrimaryBtn onClick={live.stop} disabled={!!s.busy}>{s.busy === 'stop' ? 'Stopping…' : 'Stop'}</PrimaryBtn>
        )}
        {run && !inProgress && !needsAttention(s) && <LinkBtn onClick={live.clear}>Hide this run</LinkBtn>}
      </div>
      {s.error && <div style={{ ...note, color: NEG, marginTop: 10 }}>{s.error}</div>}
      {!run && <div style={{ ...note, marginTop: 14 }}>Loading live run {s.id}…</div>}
      {run && <RunView run={run} />}
    </div>
  )
}

/** Start a live run of `spec` (1 share, immediate entry). */
export function LiveRunStart({ server, live, spec, strategyId }: {
  server: ServerLink; live: LiveRunLink; spec: StrategySpec; strategyId: string | null
}) {
  // The phrase lives only in this input's state: cleared on send, never saved.
  const [typed, setTyped] = useState('')
  const status = server.status
  if (status.state !== 'online') {
    return <div style={note}>Run live needs the server. {status.state === 'offline' ? 'It is offline.' : 'Checking the connection…'}</div>
  }
  const s = live.state
  const mode = status.mode
  const planned = liveRunMode(mode)
  const plan = planLiveStart(spec, mode, typed)
  const blocked = liveBlocked(live.state)
  const canStart = plan.ok && !blocked && !s.busy
  const exits = exitsText(spec)

  const start = () => {
    if (!plan.ok) return
    setTyped('')
    live.start(plan, strategyId)
  }

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <Eyebrow>Run live · 1 share · immediate entry</Eyebrow>
        <span
          style={{
            padding: '5px 10px', borderRadius: 999, font: `700 9px/1 ${F.body}`, letterSpacing: '.14em',
            background: planned === 'REAL' ? '#fdf1ed' : C.surfaceAlt, color: planned === 'REAL' ? '#8d3120' : C.muted,
            border: `1px solid ${planned === 'REAL' ? '#c78d80' : C.line4}`,
          }}
        >
          {planned === 'REAL' ? `REAL ORDERS → ${mode.orders.target.toUpperCase()}` : 'DRY · nothing is sent'}
        </span>
      </div>

      <p style={{ ...note, margin: '10px 0 8px', maxWidth: 660 }}>
        Buys 1 share of <b>{spec.action.symbol || '(no stock chosen)'}</b> at once with a LIMIT order, then sells it at
        {exits ? <> {exits}, </> : ' '}the 15:10 IST square-off, or when you press Stop. This strategy's conditions are
        not used for a live run.
        {planned === 'DRY' && ' The server is in dry-run mode: no orders are sent and fills are simulated at the last price.'}
      </p>
      <ul style={{ ...note, margin: '0 0 16px', paddingLeft: 18 }}>
        {LIVE_LIMITS.map(l => <li key={l}>{l}</li>)}
      </ul>

      {!blocked && planned === 'REAL' && (
        <label style={{ display: 'block', marginBottom: 14 }}>
          <span style={{ ...note, display: 'block', color: '#8d3120', fontWeight: 700 }}>
            Real sends are enabled. Type {CONFIRM_PHRASE} to send a real order to {mode.orders.target.toUpperCase()}.
          </span>
          <input
            value={typed}
            onChange={e => setTyped(e.target.value)}
            autoComplete="off"
            spellCheck={false}
            aria-label={`Type ${CONFIRM_PHRASE} to confirm`}
            placeholder={CONFIRM_PHRASE}
            style={{
              marginTop: 8, width: 'min(360px,100%)', padding: '12px 14px', borderRadius: 12,
              border: '1px solid #c78d80', background: '#fff', font: `600 14px/1.2 ${F.mono}`, color: C.ink,
            }}
          />
        </label>
      )}

      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 14 }}>
        <PrimaryBtn onClick={start} disabled={!canStart}>
          {s.busy === 'start' ? 'Starting…' : planned === 'REAL' ? 'Start live run (real orders)' : 'Start live run (DRY)'}
        </PrimaryBtn>
        {blocked && <span style={note}>A live run is already tracked (shown above). One live run at a time.</span>}
        {!blocked && !plan.ok && <span style={{ ...note, color: planned === 'REAL' ? '#8d3120' : NEG }}>{plan.reason}</span>}
      </div>
    </div>
  )
}

function RunView({ run }: { run: LiveRun }) {
  const cells: [string, string][] = [
    ['Stage', STAGE_TEXT[run.status] ?? run.status],
    ['Mode', `${run.mode === 'DRY' ? 'DRY (simulated fills)' : 'REAL'} · ${run.label} · ${run.target.toUpperCase()}`],
    ['Position', `${shares(run.position.qty)} of ${run.symbol}`],
    ['Fill price', px(run.position.entryPrice ?? run.entry?.fillPrice)],
    ['Target', px(run.targetPrice)],
    ['Stop', px(run.stopPrice)],
    ['Current price', run.lastPrice === null ? '—' : `${px(run.lastPrice)}${run.lastPriceAt ? ` at ${istClock(run.lastPriceAt)}` : ''}`],
    ['Exit', run.exitReason ? `${EXIT_TEXT[run.exitReason] ?? run.exitReason}${run.exitPrice !== null ? ` · sold at ${px(run.exitPrice)}` : ''}` : '—'],
  ]
  return (
    <div style={{ marginTop: 18 }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(170px,1fr))', gap: 16 }}>
        {cells.map(([k, v]) => (
          <div key={k}>
            <div style={{ font: `600 10px/1 ${F.body}`, letterSpacing: '.13em', textTransform: 'uppercase', color: C.faint, marginBottom: 7 }}>{k}</div>
            <div style={{ font: `600 13px/1.4 ${F.mono}`, overflowWrap: 'anywhere' }}>{v}</div>
          </div>
        ))}
      </div>
      {run.message && run.status !== 'needs_attention' && <div style={{ ...note, marginTop: 12 }}>{run.message}</div>}
      <div style={{ marginTop: 16 }}>
        <Eyebrow>History · {run.id}</Eyebrow>
        <ol style={{ listStyle: 'none', padding: 0, margin: '10px 0 0', borderLeft: `2px solid ${C.line4}` }}>
          {run.history.map((h, i) => (
            <li key={i} style={{ display: 'flex', gap: 12, padding: '5px 0 5px 12px', font: `500 12px/1.5 ${F.body}` }}>
              <span style={{ font: `600 11.5px/1.5 ${F.mono}`, color: C.muted, flex: 'none' }}>{istClock(h.at)}</span>
              <span>{shareGrammar(h.event)}</span>
            </li>
          ))}
        </ol>
      </div>
    </div>
  )
}
