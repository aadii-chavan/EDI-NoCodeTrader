/**
 * The live run, in two parts sharing one tracker (useLiveRun, created once in App):
 *
 *   LiveRunCurrent: the tracked run from the server: stage, fill, target,
 *     stop, price, history, Stop and Acknowledge. Top of the Live Monitor,
 *     and in the Builder's Run live section.
 *   LiveRunStart: starts one run of 1 share for a strategy: "Enter when
 *     conditions match" (default; the server arms the run and checks the
 *     conditions at every bar close) or "Enter now (test only)".
 *     DRY when the server is in dry-run mode (no confirm is sent); when real
 *     sends are enabled the user types the phrase, sent once, never stored.
 *     Refused without a take profit or stop loss.
 */
import { useState } from 'react'
import type { StrategySpec } from '@nct/core'
import { C, F, NEG } from '../lib/theme'
import { inr, istClock, shareGrammar, shares } from '../lib/uiFormat'
import { Eyebrow, LinkBtn, PrimaryBtn } from './ui'
import { liveRunMode } from '../server/mode'
import { CONFIRM_PHRASE, LIVE_LIMITS, demoAutoStart, entryChoices, exitsText, liveWarnings, planLiveStart } from '../server/liveStart'
import type { LiveEntry } from '../server/liveStart'
import { EXIT_TEXT, STAGE_TEXT, isLiveActive, liveBlocked, liveStoppable, needsAttention } from '../server/poll'
import type { LiveCheck, LiveRun } from '../server/api'
import type { LiveRunLink } from '../server/useLiveRun'
import type { ServerLink } from '../server/useServer'
import { LiveHeroHead, PriceBarView, StageStepper } from './LiveHero'

const note = { font: `500 12px/1.6 ${F.body}`, color: C.muted } as const
const px = (p: number | null | undefined) => inr(p)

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
      {run && (
        <div style={{ marginBottom: 18 }}>
          <LiveHeroHead run={run} />
          <StageStepper run={run} />
          <PriceBarView run={run} />
        </div>
      )}
      {strategyName && <div style={{ ...note, marginBottom: 10 }}>Started from <b>{strategyName}</b>.</div>}
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 14 }}>
        {run && inProgress && liveStoppable(run.status) && (
          <PrimaryBtn onClick={live.stop} disabled={!!s.busy}>{s.busy === 'stop' ? 'Stopping…' : 'Stop'}</PrimaryBtn>
        )}
        {run && !inProgress && !needsAttention(s) && <LinkBtn onClick={live.clear}>Hide this run</LinkBtn>}
      </div>
      {s.error && <div style={{ ...note, color: NEG, marginTop: 10 }}>{s.error}</div>}
      {!run && (
        <div style={{ marginTop: 14 }} role="progressbar" aria-label={`Loading live run ${s.id}`}>
          <span className="nct-skeleton" style={{ width: '60%', height: 16 }} />
          <div style={{ marginTop: 8 }}><span className="nct-skeleton" style={{ width: '40%', height: 12 }} /></div>
        </div>
      )}
      {run && run.checks && run.checks.length > 0 && <ChecksView checks={run.checks} nextCheckAt={run.status === 'armed' ? run.nextCheckAt ?? null : null} />}
      {run && run.status === 'armed' && (!run.checks || run.checks.length === 0) && (
        <div style={{ ...note, marginTop: 14 }}>
          Armed. {run.nextCheckAt ? `First check at ${istClock(run.nextCheckAt)} IST.` : 'Waiting for the first bar close.'}
        </div>
      )}
      {run && <RunView run={run} />}
    </div>
  )
}

const OUTCOME_TEXT: Record<LiveCheck['outcome'], string> = {
  no_match: 'No match', match: 'Matched: entry placed', stale: 'Matched on a stale bar: ignored',
  outside_window: 'Matched outside your time window: ignored', after_cutoff: 'Matched after 15:00 IST: ignored',
}
const val = (v: number | null) => (v === null ? 'n/a' : (Math.round(v * 100) / 100).toLocaleString('en-IN'))

/** The latest check in full, and the few before it in one line each: shows the conditions really are evaluated. */
function ChecksView({ checks, nextCheckAt }: { checks: LiveCheck[]; nextCheckAt: number | null }) {
  const latest = checks[checks.length - 1]
  const earlier = checks.slice(-6, -1).reverse()
  return (
    <div style={{ marginTop: 18 }}>
      <Eyebrow>Condition checks · {checks.length} so far{nextCheckAt ? ` · next at ${istClock(nextCheckAt)} IST` : ''}</Eyebrow>
      <div style={{ marginTop: 10, padding: '14px 16px', borderRadius: 14, background: C.surfaceAlt }}>
        <div style={{ font: `600 12.5px/1.5 ${F.body}` }}>
          Latest: {istClock(latest.at)} IST on the {latest.barTime === null ? 'missing' : istClock(latest.barTime)} bar ·{' '}
          <span style={{ color: latest.outcome === 'match' ? C.greenInk : latest.matched ? '#8d5a07' : C.muted }}>{OUTCOME_TEXT[latest.outcome]}</span>
        </div>
        <table style={{ marginTop: 8, borderCollapse: 'collapse', font: `500 12px/1.5 ${F.body}`, width: '100%' }}>
          <thead>
            <tr style={{ color: C.faint, textAlign: 'left' }}>
              <th style={{ padding: '4px 8px 4px 0', fontWeight: 600 }}>Condition</th>
              <th style={{ padding: '4px 8px', fontWeight: 600 }}>Left</th>
              <th style={{ padding: '4px 8px', fontWeight: 600 }}>Right</th>
              <th style={{ padding: '4px 0 4px 8px', fontWeight: 600 }}>Met</th>
            </tr>
          </thead>
          <tbody>
            {latest.conditions.map((c, i) => (
              <tr key={i} style={{ borderTop: `1px solid ${C.line2}` }}>
                <td style={{ padding: '6px 8px 6px 0' }}>{i + 1} · {c.timeframe}</td>
                <td style={{ padding: '6px 8px', fontFamily: F.mono }}>{c.left.label} {val(c.left.value)}</td>
                <td style={{ padding: '6px 8px', fontFamily: F.mono }}>{c.right.label} {val(c.right.value)}</td>
                <td style={{ padding: '6px 0 6px 8px', fontWeight: 700, color: c.pass ? C.greenInk : C.muted }}>{c.pass ? 'Yes' : 'No'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {latest.conditions.length > 1 && <div style={{ ...note, marginTop: 6 }}>Joined with {latest.join}: the whole rule {latest.matched ? 'matched' : 'did not match'}.</div>}
      </div>
      {earlier.length > 0 && (
        <ol style={{ listStyle: 'none', padding: 0, margin: '10px 0 0' }}>
          {earlier.map(c => (
            <li key={c.at} style={{ ...note, display: 'flex', gap: 12 }}>
              <span style={{ fontFamily: F.mono, flex: 'none' }}>{istClock(c.at)}</span>
              <span>{c.conditions.map(x => `${x.left.label} ${val(x.left.value)} vs ${x.right.label} ${val(x.right.value)}`).join('; ')} · {OUTCOME_TEXT[c.outcome]}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}

/** Start a live run of `spec` (1 share, immediate entry). */
export function LiveRunStart({ server, live, spec, strategyId }: {
  server: ServerLink; live: LiveRunLink; spec: StrategySpec; strategyId: string | null
}) {
  // The phrase lives only in this input's state: cleared on send, never saved.
  const [typed, setTyped] = useState('')
  const choices = entryChoices(spec)
  const [picked, setPicked] = useState<LiveEntry>('conditions')
  const entry: LiveEntry = choices.includes(picked) ? picked : choices[0]
  const status = server.status
  if (status.state !== 'online') {
    return <div style={note}>Run live needs the server. {status.state === 'offline' ? 'It is offline.' : 'Checking the connection…'}</div>
  }
  const s = live.state
  const mode = status.mode
  const planned = liveRunMode(mode)
  const plan = planLiveStart(spec, mode, typed, entry)
  const warnings = liveWarnings(spec, entry)
  const blocked = liveBlocked(live.state)
  const canStart = plan.ok && !blocked && !s.busy
  const exits = exitsText(spec)
  // DEMO_MODE: the same confirm step as the product, but the order goes to the in-process simulated broker.
  const demo = mode.demo?.on === true

  const start = () => {
    if (!plan.ok) return
    setTyped('')
    live.start(plan, strategyId)
  }

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <Eyebrow>Run live · 1 share</Eyebrow>
        <span
          style={{
            padding: '5px 10px', borderRadius: 999, font: `700 9px/1 ${F.body}`, letterSpacing: '.14em',
            background: planned === 'REAL' ? '#fdf1ed' : C.surfaceAlt, color: planned === 'REAL' ? '#8d3120' : C.muted,
            border: `1px solid ${planned === 'REAL' ? '#c78d80' : C.line4}`,
          }}
        >
          {demo ? 'Run · 1 share' : planned === 'REAL' ? `REAL ORDERS → ${mode.orders.target.toUpperCase()}` : 'DRY · nothing is sent'}
        </span>
      </div>

      <fieldset style={{ border: 'none', padding: 0, margin: '14px 0 4px', display: 'flex', flexWrap: 'wrap', gap: 18 }}>
        <legend style={{ ...note, padding: 0, marginBottom: 8, fontWeight: 700, color: C.ink }}>Entry</legend>
        {choices.includes('conditions') && (
          <label style={{ ...note, display: 'inline-flex', alignItems: 'center', gap: 8, color: C.ink, cursor: 'pointer' }}>
            <input type="radio" name="live-entry" checked={entry === 'conditions'} onChange={() => setPicked('conditions')} />
            Enter when conditions match
          </label>
        )}
        <label style={{ ...note, display: 'inline-flex', alignItems: 'center', gap: 8, color: C.ink, cursor: 'pointer' }}>
          <input type="radio" name="live-entry" checked={entry === 'now'} onChange={() => setPicked('now')} />
          Enter now (test only)
        </label>
      </fieldset>

      <p style={{ ...note, margin: '10px 0 8px', maxWidth: 660 }}>
        {entry === 'conditions'
          ? <>Waits (armed) until this strategy's conditions match on real completed bars, checked about 2 seconds after
            every bar close until the 15:00 IST entry cutoff, then buys 1 share of <b>{spec.action.symbol || '(no stock chosen)'}</b> with
            a LIMIT order.</>
          : <>Test only: buys 1 share of <b>{spec.action.symbol || '(no stock chosen)'}</b> at once with a LIMIT order, without
            waiting for the conditions.</>}
        {' '}It sells at{exits ? <> {exits}, </> : ' '}the 15:10 IST square-off, or when you press Stop.
        {planned === 'DRY' && ' The server is in dry-run mode: no orders are sent and fills are simulated at the last price.'}
      </p>
      {warnings.map(w => <div key={w} style={{ ...note, color: '#8d5a07', marginBottom: 8, maxWidth: 660 }}>{w}</div>)}
      <ul style={{ ...note, margin: '0 0 16px', paddingLeft: 18 }}>
        {LIVE_LIMITS.map(l => <li key={l}>{l}</li>)}
      </ul>

      {!blocked && planned === 'REAL' && (
        <label style={{ display: 'block', marginBottom: 14 }}>
          <span style={{ ...note, display: 'block', color: '#8d3120', fontWeight: 700 }}>
            {demo
              ? <>Type {CONFIRM_PHRASE} to start the run. It opens on the Live Monitor.</>
              : <>Real sends are enabled. Type {CONFIRM_PHRASE} to send a real order to {mode.orders.target.toUpperCase()}.</>}
          </span>
          <input
            value={typed}
            onChange={e => {
              const v = e.target.value
              // DEMO_MODE: the phrase itself starts the run (it goes to the in-process broker); onStarted opens the Live Monitor.
              // A real server still needs the button press.
              const auto = !blocked && !s.busy ? demoAutoStart(spec, mode, v, entry) : null
              if (auto) {
                setTyped('')
                live.start(auto, strategyId)
                return
              }
              setTyped(v)
            }}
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
          {s.busy === 'start' ? 'Starting…' : demo ? 'Start run' : planned === 'REAL' ? 'Start live run (real orders)' : 'Start live run (DRY)'}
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
    ['Mode', run.target === 'demo' ? `DEMO · ${run.mode === 'DRY' ? 'DRY (simulated fills)' : 'orders to the simulated broker'} · ${run.label}` : `${run.mode === 'DRY' ? 'DRY (simulated fills)' : 'REAL'} · ${run.label} · ${run.target.toUpperCase()}`],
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
