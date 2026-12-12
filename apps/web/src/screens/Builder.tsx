import { toast } from '../lib/toasts'
import { useState } from 'react'
import type { ReactNode } from 'react'
import { C, F, NEG, SHADOW, SPACE, TYPE, shadowSm } from '../lib/theme'
import { HoverBtn } from '../components/Hoverable'
import {
  BackLink, Eyebrow, Label, LinkBtn, PrimaryBtn, Section, SelectField, Segmented,
  Sentence, TextField, Toggle,
  SectionHead,
} from '../components/ui'
import type { App, CondField } from '../state/useApp'
import { RealDataRun, RealPrice } from '../components/ServerPanels'
import { PaperReportView } from '../components/PaperReportView'
import { LiveRunCurrent, LiveRunStart } from '../components/LiveRunPanel'
import type { LiveRunLink } from '../server/useLiveRun'
import { displayName } from '@nct/core'
import { StockPicker } from '../components/StockPicker'
import type { ServerLink } from '../server/useServer'
import { brokerPill } from '../server/mode'

export function Builder({ app, server, live }: { app: App; server: ServerLink; live: LiveRunLink }) {
  return (
    <div style={{ maxWidth: 920, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: SPACE.xl, minWidth: 0 }}>
      <BackLink onClick={app.goStrategies} style={{ marginBottom: -8 }}>All strategies</BackLink>
      <Header app={app} />

      <StockSection app={app} server={server} />
      <Conditions app={app} server={server} />
      <OrderSection app={app} />
      <ExitRules app={app} />
      <Review app={app} />

      <ActionArea app={app} server={server} live={live} />
      {/* DEMO_MODE: no in-browser sample-price simulation (the server runs everything). */}
      {!server.demo && <Advanced app={app} server={server} />}
      <StickyActions app={app} server={server} />
    </div>
  )
}

const jumpTo = (id: string) => {
  const el = document.getElementById(id)
  if (!el) return
  el.scrollIntoView({ behavior: 'smooth', block: 'start' })
  el.focus({ preventScroll: true })
}

/**
 * Always in reach at the bottom of the Builder: Save draft saves at once;
 * Run on real data and Run live take you to their sections, where each
 * starts (Run live keeps its entry choice and confirmation there).
 */
function StickyActions({ app, server }: { app: App; server: ServerLink }) {
  const online = server.status.state === 'online'
  return (
    <div
      role="region"
      aria-label="Strategy actions"
      style={{
        position: 'sticky', bottom: SPACE.lg, zIndex: 30, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: SPACE.md,
        padding: '12px 14px 12px 20px', borderRadius: 999, background: C.ink, color: C.inkInv, boxShadow: SHADOW.raised,
      }}
    >
      <span style={{ font: TYPE.caption, color: 'rgba(253,252,249,.75)', flex: '1 1 160px', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        {app.isDraft ? (app.saveText || 'Draft') : 'Saved'}
      </span>
      {app.isDraft && (
        <button type="button" className="nct-bar-btn nct-bar-btn-primary" onClick={() => { app.saveDraft(); toast('Saved') }}>Save draft</button>
      )}
      <button type="button" className="nct-bar-btn" onClick={() => jumpTo('builder-real-data')} disabled={!online} title={online ? undefined : 'Needs the server'}>{server.demo ? 'Run backtest' : 'Run on real data'}</button>
      <button type="button" className="nct-bar-btn" onClick={() => jumpTo('builder-run-live')} disabled={!online} title={online ? undefined : 'Needs the server'}>Run live</button>
    </div>
  )
}

/** The numbered section heading: the shared SectionHead (as on the Live Monitor) and an optional hint. */
function StepHead({ n, title, hint, action }: { n: number; title: string; hint?: string; action?: ReactNode }) {
  return (
    <div style={{ marginBottom: SPACE.xl }}>
      <SectionHead step={n} title={title} action={action} />
      {hint && <div style={{ marginTop: -SPACE.sm, font: TYPE.caption, color: C.muted }}>{hint}</div>}
    </div>
  )
}

function StockSection({ app, server }: { app: App; server: ServerLink }) {
  const S = app.state
  const [open, setOpen] = useState(false)
  return (
    <Section>
      <StepHead n={1} title="Stock" hint="The stock this strategy trades. Conditions on the same stock follow it." />
      <div style={{ maxWidth: 360 }}>
        <Label>Stock symbol</Label>
        <TextField
          value={S.actionSymbol}
          onChange={v => app.touch({ actionSymbol: v.toUpperCase() })}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          disabled={app.locked}
          ariaLabel="Stock symbol"
          placeholder="Search NSE stocks"
        />
      </div>
      {open && !app.locked && (
        <StockPicker
          server={server}
          query={S.actionSymbol}
          onPick={sym => {
            app.pickStock(sym)
            setOpen(false)
          }}
        />
      )}
      <div style={{ marginTop: 18 }}>
        <RealPrice server={server} spec={app.spec} />
      </div>
    </Section>
  )
}

function Review({ app }: { app: App }) {
  const { errors, warnings } = app.issues
  return (
    <Section style={{ boxShadow: undefined }}>
      <StepHead n={5} title="Review" hint="The strategy in plain English, updated as you edit." />
      <Sentence parts={app.previewParts} fontSize="25px/1.75" />
      <div style={{ marginTop: 16 }}>
        {!errors.length && !warnings.length && (
          <div style={{ font: `600 13px/1.6 ${F.body}`, color: C.greenInk }}>No problems found.</div>
        )}
        <Issues app={app} />
      </div>
    </Section>
  )
}

/** Save draft, Run on real data, Run live: in that order. */
function ActionArea({ app, server, live }: { app: App; server: ServerLink; live: LiveRunLink }) {
  const online = server.status.state === 'online'
  const blocked = app.issues.errors.length ? app.issues.errors[0].message : null
  const owner = live.strategyId ? app.state.strategies.find(s => s.id === live.strategyId) ?? null : null
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
      <Section style={{ boxShadow: undefined }}>
        <Eyebrow style={{ marginBottom: 14 }}>Save</Eyebrow>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 14 }}>
          {app.isDraft && <PrimaryBtn onClick={() => { app.saveDraft(); toast('Saved') }}>Save draft</PrimaryBtn>}
          {app.isDraft && app.saveText && (
            <span
              role="status"
              style={{ font: `600 13px/1.5 ${F.body}`, color: app.saveState === 'saved' ? C.greenInk : C.muted }}
            >
              {app.saveState === 'saved' ? `✓ ${app.saveText}` : app.saveText}
            </span>
          )}
          {(app.isPaperComplete || app.isLive) && <PrimaryBtn onClick={app.edit}>Edit strategy</PrimaryBtn>}
          {!app.isDraft && (
            <span style={{ font: `500 12px/1.5 ${F.body}`, color: C.muted }}>
              {app.isPaperRunning
                ? (server.demo ? 'A run is in progress, so the rules are locked.' : 'A simulated run on sample prices is in progress (see Advanced), so the rules are locked.')
                : app.isPaused ? 'Paused. Resume it from the Live Monitor.' : 'Saved. Edit strategy to change its rules.'}
            </span>
          )}
        </div>
      </Section>

      <div id="builder-real-data" tabIndex={-1} style={{ scrollMarginTop: SPACE.xl, outline: 'none' }}>
      {online
        ? <RealDataRun server={server} spec={app.spec} blocked={blocked} />
        : (
          <Section style={{ boxShadow: undefined }}>
            <Eyebrow>{server.demo ? 'Backtest' : 'Run on real data'}</Eyebrow>
            <div style={{ marginTop: 10, font: `500 13px/1.6 ${F.body}`, color: C.muted }}>
              Needs the server. {server.status.state === 'offline' ? 'It is offline.' : 'Checking the connection…'}
            </div>
          </Section>
        )}
      </div>

      <Section style={{ boxShadow: undefined, scrollMarginTop: SPACE.xl }}>
        <div id="builder-run-live" tabIndex={-1} style={{ outline: 'none' }} />
        <LiveRunCurrent live={live} strategyName={owner ? displayName(owner) : null} />
        <div style={{ marginTop: live.state.id ? 22 : 0 }}>
          <LiveRunStart server={server} live={live} spec={app.spec} strategyId={app.state.selectedId} />
        </div>
      </Section>
    </div>
  )
}

/** Everything else, collapsed: the in-browser simulation on sample prices and the compliance notes. */
function Advanced({ app, server }: { app: App; server: ServerLink }) {
  return (
    <details>
      <summary style={{ cursor: 'pointer', font: `700 11px/1 ${F.body}`, letterSpacing: '.13em', textTransform: 'uppercase', color: C.muted }}>
        Advanced
      </summary>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 22, marginTop: 18 }}>
        {app.stale && (
          <div
            style={{
              display: 'flex', alignItems: 'center', gap: 12, padding: '15px 20px',
              borderRadius: 16, background: '#fff6e0', border: '1px solid #edd49a',
            }}
          >
            <span style={{ font: `600 13px/1.4 ${F.body}`, color: '#6b4e07' }}>
              Strategy changed since its simulated run. Run it again before activating the simulation, or restore the tested version.
            </span>
          </div>
        )}
        <Section style={{ boxShadow: undefined }}>
          <Eyebrow style={{ marginBottom: 8 }}>Simulated run on sample prices</Eyebrow>
          <div style={{ marginBottom: 16, font: `500 12.5px/1.6 ${F.body}`, color: C.muted }}>
            Runs in this browser on the built-in sample price feed, not market data. No orders are sent.
          </div>
          <SimulatedRun app={app} />
          <div style={{ marginTop: 14 }}><PaperStatus app={app} /></div>
        </Section>
        <ComplianceRail app={app} server={server} sticky={false} />
      </div>
    </details>
  )
}

function Header({ app }: { app: App }) {
  return (
    <div style={{ position: 'relative', overflow: 'hidden', padding: '4px 2px 2px' }}>
      <div style={{ display: 'flex', alignItems: 'flex-end', gap: 16, flexWrap: 'wrap' }}>
        <h1 style={{ margin: 0, font: `700 66px/.92 ${F.display}`, letterSpacing: '-.045em' }}>
          Strategy
          <br />
          Builder
        </h1>
        <div
          style={{
            paddingBottom: 10, display: 'flex', flexDirection: 'column',
            alignItems: 'flex-start', gap: 10,
          }}
        >
          {app.isDraft && (
            <StatusChip dot={C.faint} bg="rgba(20,20,15,.06)" border={C.line3} color={C.muted}>
              Draft
            </StatusChip>
          )}
          {app.isLive && (
            <StatusChip dot={C.green} bg="#eafbc9" border="#bfe479" color={C.greenInk}>
              Activated
            </StatusChip>
          )}
          <div style={{ font: `500 12px/1.5 ${F.body}`, color: '#8b877c', maxWidth: 240 }}>
            {app.stateNote}
          </div>
        </div>
      </div>

      <div style={{ marginTop: 22, maxWidth: 420 }}>
        <Label>Strategy name</Label>
        <TextField
          value={app.strategyName}
          onChange={app.onStrategyName}
          placeholder={app.strategyNamePlaceholder}
        />
        <div style={{ marginTop: 8, font: `500 12px/1.5 ${F.body}`, color: '#8b877c' }}>
          {app.strategyName.trim()
            ? 'Used on the Live Monitor tab and anywhere this strategy is listed.'
            : `Leave blank and it will be called “${app.strategyNamePlaceholder}”.`}
        </div>
      </div>
    </div>
  )
}

function StatusChip({
  dot, bg, border, color, children,
}: {
  dot: string; bg: string; border: string; color: string; children: React.ReactNode
}) {
  return (
    <span
      style={{
        display: 'inline-flex', alignItems: 'center', gap: 8, padding: '8px 15px',
        borderRadius: 999, background: bg, border: `1px solid ${border}`,
        font: `700 10px/1 ${F.body}`, letterSpacing: '.13em', textTransform: 'uppercase', color,
      }}
    >
      <span style={{ width: 6, height: 6, borderRadius: '50%', background: dot }} />
      {children}
    </span>
  )
}

function Conditions({ app, server }: { app: App; server: ServerLink }) {
  return (
    <Section>
      <StepHead n={2} title="Conditions" action={<span style={{ font: `500 12px/1 ${F.mono}`, color: C.faint }}>{app.condCount}/3</span>} />

      <div style={{ display: 'flex', flexDirection: 'column' }}>
        {app.conds.map(c => (
          <div key={c.num} style={{ display: 'flex', flexDirection: 'column' }}>
            {c.hasJoin && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 0 12px 8px' }}>
                <div style={{ width: 1, height: 20, background: 'rgba(20,20,15,.12)' }} />
                <div style={{ display: 'flex', gap: 3, padding: 3, borderRadius: 999, background: C.hover }}>
                  {c.joinOpts.map(j => (
                    <button
                      key={j.label}
                      type="button"
                      onClick={j.pick}
                      disabled={c.locked}
                      aria-pressed={j.on}
                      style={{
                        border: 'none', cursor: c.locked ? 'not-allowed' : 'pointer',
                        padding: '7px 15px', borderRadius: 999,
                        background: j.on ? C.ink : 'transparent',
                        color: j.on ? C.inkInv : '#8b877c',
                        font: `${j.on ? 700 : 600} 10px/1 ${F.body}`, letterSpacing: '.13em',
                      }}
                    >
                      {j.label}
                    </button>
                  ))}
                </div>
                <div style={{ flex: 1, height: 1, background: C.line2 }} />
              </div>
            )}

            <div
              style={{
                position: 'relative', border: `1px solid ${C.line3}`, borderRadius: 20,
                padding: 22, background: C.surfaceAlt,
              }}
            >
              <div
                style={{
                  display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                  marginBottom: 18,
                }}
              >
                <span
                  style={{
                    display: 'inline-flex', alignItems: 'center', padding: '5px 11px',
                    borderRadius: 8, border: '1px solid rgba(20,20,15,.18)',
                    font: `600 10px/1 ${F.mono}`, letterSpacing: '.06em', color: C.muted,
                  }}
                >
                  CONDITION&nbsp;{c.num}
                </span>
                {c.removable && (
                  <HoverBtn
                    onClick={c.remove}
                    hover={{ color: '#c0392b' }}
                    style={{
                      border: 'none', background: 'transparent', cursor: 'pointer',
                      font: `600 11px/1 ${F.body}`, letterSpacing: '.08em',
                      textTransform: 'uppercase', color: C.faint,
                    }}
                  >
                    Remove
                  </HoverBtn>
                )}
              </div>

              {c.isCompare ? (
                <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: 16 }}>
                  <div>
                    <Label>Indicator</Label>
                    <SelectField ariaLabel="Indicator"
                      value={c.leftValue} onChange={c.onLeft}
                      disabled={c.locked} options={c.leftOpts}
                    />
                  </div>
                  <div
                    style={{
                      display: 'grid', gridTemplateColumns: '1fr auto 1fr',
                      gap: 12, alignItems: 'end',
                    }}
                  >
                    <div>
                      <Label>Stock A</Label>
                      <TextField
                        value={c.symbol} onChange={c.onSymbol} onFocus={c.focusSymbol}
                        onBlur={c.blurSymbol(1)} ariaLabel="Stock A"
                        disabled={c.locked} placeholder="Search symbol"
                      />
                    </div>
                    <div style={{ paddingBottom: 13, font: `600 12px/1 ${F.mono}`, color: '#8b877c' }}>
                      vs
                    </div>
                    <div>
                      <Label>Stock B</Label>
                      <TextField
                        value={c.symbol2} onChange={c.onSymbol2} onFocus={c.focusSymbol2}
                        onBlur={c.blurSymbol(2)} ariaLabel="Stock B"
                        disabled={c.locked} placeholder="Search symbol"
                      />
                    </div>
                  </div>
                  <FieldError msg={c.errors.symbol || c.errors.symbol2} />
                  <div
                    style={{
                      display: 'grid', gap: 12, alignItems: 'start',
                      gridTemplateColumns: 'repeat(auto-fit,minmax(170px,1fr))',
                    }}
                  >
                    <div>
                      <Label>Relative move over</Label>
                      <SelectField ariaLabel="Relative move over" value={c.cmpValue} onChange={c.onCmp} disabled={c.locked} options={c.cmpOpts} />
                    </div>
                    {c.pct && <AffixInput f={c.pct} disabled={c.locked} />}
                    <TimeframeSelect c={c} />
                  </div>
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                  <div style={{ position: 'relative', maxWidth: 360 }}>
                    <Label>Stock symbol</Label>
                    <TextField
                      value={c.symbol} onChange={c.onSymbol} onFocus={c.focusSymbol}
                      onBlur={c.blurSymbol(1)} ariaLabel={`Condition ${c.num} stock symbol`}
                      disabled={c.locked} placeholder="Search symbol"
                    />
                    <FieldError msg={c.errors.symbol} />
                  </div>
                  <div
                    style={{
                      display: 'grid', gap: 12, alignItems: 'start',
                      gridTemplateColumns: 'repeat(auto-fit,minmax(170px,1fr))',
                    }}
                  >
                    <div>
                      <Label>Indicator</Label>
                      <SelectField ariaLabel="Indicator"
                        value={c.leftValue} onChange={c.onLeft}
                        disabled={c.locked} options={c.leftOpts}
                      />
                      <FieldError msg={c.errors.left} />
                      <ParamInputs params={c.leftParams} disabled={c.locked} />
                      <LineSelect line={c.leftLine} disabled={c.locked} />
                    </div>
                    <div>
                      <Label>Comparator</Label>
                      <SelectField ariaLabel="Comparator" value={c.cmpValue} onChange={c.onCmp} disabled={c.locked} options={c.cmpOpts} />
                      <Helper>{c.cmpHint}</Helper>
                      <FieldError msg={c.errors.comparator} />
                      {c.lookback && (
                        <div style={{ marginTop: 12 }}>
                          <AffixInput f={c.lookback} disabled={c.locked} />
                        </div>
                      )}
                      {c.tolerance && (
                        <div style={{ marginTop: 12 }}>
                          <AffixInput f={c.tolerance} disabled={c.locked} />
                        </div>
                      )}
                    </div>
                    <div>
                      <Label>Compared with</Label>
                      <SelectField ariaLabel="Compared with"
                        value={c.rightValue} onChange={c.onRight}
                        disabled={c.locked} options={c.rightOpts}
                      />
                      <FieldError msg={c.errors.right} />
                      {c.valueField && (
                        <div style={{ marginTop: 12 }}>
                          <AffixInput f={c.valueField} disabled={c.locked} />
                        </div>
                      )}
                      <ParamInputs params={c.rightParams} disabled={c.locked} />
                      <LineSelect line={c.rightLine} disabled={c.locked} />
                      {c.multiplier && (
                        <div style={{ marginTop: 12 }}>
                          <AffixInput f={c.multiplier} disabled={c.locked} />
                        </div>
                      )}
                    </div>
                    <TimeframeSelect c={c} />
                  </div>
                </div>
              )}

              {c.showSuggest && <StockPicker server={server} query={c.suggestQuery} onPick={c.pickSymbol} />}
            </div>
          </div>
        ))}
      </div>

      {app.canAddCond && (
        <HoverBtn
          onClick={app.addCond}
          hover={{ background: 'rgba(20,20,15,.04)', borderColor: 'rgba(20,20,15,.45)' }}
          style={{
            marginTop: 16, display: 'inline-flex', alignItems: 'center', gap: 10,
            padding: '13px 22px', borderRadius: 999,
            border: `1px dashed ${C.line5}`, background: 'transparent', cursor: 'pointer',
            font: `700 11px/1 ${F.body}`, letterSpacing: '.12em', textTransform: 'uppercase',
            color: C.ink,
          }}
        >
          <svg width="11" height="11" viewBox="0 0 11 11">
            <rect x="5" y="0" width="1.4" height="11" fill={C.ink} />
            <rect x="0" y="5" width="11" height="1.4" fill={C.ink} />
          </svg>
          Add another condition
        </HoverBtn>
      )}

      <TimeWindow app={app} />
    </Section>
  )
}

type CondView = App['conds'][number]

/** Inline validation message under a field. */
function FieldError({ msg }: { msg: string }) {
  if (!msg) return null
  return <div style={{ marginTop: 6, font: `500 12px/1.4 ${F.body}`, color: NEG }}>{msg}</div>
}

function Helper({ children }: { children: React.ReactNode }) {
  return <div style={{ marginTop: 8, font: `500 12px/1.4 ${F.body}`, color: '#8b877c' }}>{children}</div>
}

/** Number box with an optional ₹ prefix and a unit hint (%, ×, 0–100, bars). */
function AffixInput({ f, disabled }: { f: CondField; disabled: boolean }) {
  return (
    <div>
      <Label>{f.label}</Label>
      <div
        style={{
          display: 'flex', alignItems: 'center',
          border: '1px solid rgba(20,20,15,.14)', borderRadius: 14,
          background: '#fff', overflow: 'hidden',
        }}
      >
        <span style={{ padding: '13px 0 13px 15px', font: `600 15px/1.2 ${F.mono}`, color: '#8b877c' }}>
          {f.prefix}
        </span>
        <input
          aria-label={f.label}
          value={f.text}
          onChange={e => f.onChange(e.target.value)}
          disabled={disabled}
          inputMode="decimal"
          style={{
            flex: 1, minWidth: 0, padding: '13px 15px 13px 8px', border: 'none',
            outline: 'none', background: 'transparent',
            font: `600 15px/1.2 ${F.body}`, color: C.ink,
          }}
        />
        <span style={{ padding: '13px 15px 13px 0', font: `500 11px/1.2 ${F.body}`, color: C.faint }}>
          {f.hint}
        </span>
      </div>
      <FieldError msg={f.error} />
    </div>
  )
}

/** An indicator's params (period, fast/slow, std dev …), prefilled with defaults. */
function ParamInputs({ params, disabled }: { params: CondField[]; disabled: boolean }) {
  if (params.length === 0) return null
  return (
    <>
      <div style={{ marginTop: 12, display: 'grid', gridTemplateColumns: 'repeat(3,minmax(0,1fr))', gap: 6 }}>
        {params.map(p => (
          <div key={p.key} style={{ minWidth: 0 }}>
            <Label>{p.label}</Label>
            <TextField
              value={p.text} onChange={p.onChange} disabled={disabled}
              style={{ padding: '10px 11px', font: `600 14px/1.2 ${F.mono}` }}
            />
          </div>
        ))}
      </div>
      {params.filter(p => p.error).map(p => (
        <FieldError
          key={p.key}
          msg={p.error.startsWith(p.label) ? p.error : `${p.label}: ${p.error}`}
        />
      ))}
    </>
  )
}

function LineSelect({ line, disabled }: { line: CondView['leftLine']; disabled: boolean }) {
  if (!line) return null
  return (
    <div style={{ marginTop: 12 }}>
      <Label>Line</Label>
      <SelectField ariaLabel="Line" value={line.value} onChange={line.onChange} disabled={disabled} options={line.options} />
      <FieldError msg={line.error} />
    </div>
  )
}

function TimeframeSelect({ c }: { c: CondView }) {
  return (
    <div>
      <Label>Timeframe</Label>
      <SelectField ariaLabel="Timeframe" value={c.tfValue} onChange={c.onTf} disabled={c.locked} options={c.tfOpts} />
      <FieldError msg={c.errors.timeframe} />
    </div>
  )
}

function TimeWindow({ app }: { app: App }) {
  const S = app.state
  return (
    <div style={{ marginTop: 22, paddingTop: 20, borderTop: '1px solid rgba(20,20,15,.08)' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16 }}>
        <div>
          <div style={{ font: `600 14px/1.3 ${F.body}` }}>Only run during specific times</div>
          <div style={{ font: `500 12px/1.4 ${F.body}`, color: '#8b877c', marginTop: 4 }}>
            Outside this window the strategy stays dormant.
          </div>
        </div>
        <Toggle on={S.timeOn} onClick={app.toggleTime} disabled={app.locked} label="Only run during specific times" />
      </div>

      {S.timeOn && (
        <div
          style={{
            marginTop: 18, display: 'flex', flexWrap: 'wrap', gap: 22,
            alignItems: 'flex-end', animation: 'fadein .2s ease',
          }}
        >
          <div>
            <Label>Start</Label>
            <TimeInput ariaLabel="Start"
              value={S.tStart} disabled={app.locked}
              onChange={v => app.touch({ tStart: v })}
            />
          </div>
          <div>
            <Label>End</Label>
            <TimeInput ariaLabel="End" value={S.tEnd} disabled={app.locked} onChange={v => app.touch({ tEnd: v })} />
          </div>
          <div>
            <Label>Days</Label>
            <div style={{ display: 'flex', gap: 6 }}>
              {app.dayOpts.map(d => (
                <button
                  key={d.label}
                  type="button"
                  onClick={d.toggle}
                  disabled={app.locked}
                  aria-pressed={d.on}
                  style={{
                    cursor: app.locked ? 'not-allowed' : 'pointer', padding: '10px 13px', borderRadius: 11,
                    background: d.on ? C.ink : '#fff',
                    border: d.on ? 'none' : '1px solid rgba(20,20,15,.14)',
                    color: d.on ? C.inkInv : C.faint,
                    font: `${d.on ? 700 : 600} 11px/1 ${F.body}`, letterSpacing: '.06em',
                  }}
                >
                  {d.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function TimeInput({
  value, onChange, disabled, ariaLabel,
}: {
  value: string; onChange: (v: string) => void; disabled?: boolean; ariaLabel?: string
}) {
  return (
    <input
      aria-label={ariaLabel}
      type="time"
      value={value}
      disabled={disabled}
      onChange={e => onChange(e.target.value)}
      style={{
        padding: '12px 14px', border: '1px solid rgba(20,20,15,.14)', borderRadius: 13,
        background: '#fff', font: `600 14px/1 ${F.mono}`,
      }}
    />
  )
}

function OrderSection({ app }: { app: App }) {
  const S = app.state
  return (
    <Section>
      <StepHead n={3} title="Order size and risk" />

      <div
        style={{
          display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(200px,auto))',
          gap: 16, alignItems: 'end',
        }}
      >
        <div>
          <Label>Order side</Label>
          <Segmented items={app.sideOpts} disabled={app.locked} />
        </div>
      </div>

      <div style={{ marginTop: 22 }}>
        <Label>Position size</Label>
        <Segmented items={app.sizeOpts} pad="11px 22px" letterSpacing=".1em" upper disabled={app.locked} />

        {app.isAuto && (
          <div
            style={{
              marginTop: 16, display: 'flex', gap: 14, padding: '18px 20px', borderRadius: 16,
              background: C.surfaceAlt, border: '1px solid rgba(20,20,15,.08)',
              animation: 'fadein .2s ease',
            }}
          >
            <div
              style={{
                flex: 'none', width: 8, height: 8, borderRadius: '50%',
                background: C.lime, marginTop: 6,
              }}
            />
            <div style={{ font: `500 13px/1.6 ${F.body}`, color: C.soft, maxWidth: 560 }}>
              Quantity is computed at signal time: as many shares as your risk ceiling allows (the
              loss at your stop-loss plus entry and exit slippage and round-trip costs, or the full
              trade value with no stop), reduced when volatility (ATR) is above its recent average.
              It is never increased, and a trade that can't fit is rejected rather than resized.
            </div>
          </div>
        )}
        {app.isFixed && (
          <div style={{ marginTop: 16, animation: 'fadein .2s ease' }}>
            <Label>Quantity (shares)</Label>
            <TextField
              value={S.qty}
              onChange={v => app.touch({ qty: v })}
              disabled={app.locked}
              style={{ width: 180, font: `600 15px/1.2 ${F.mono}` }}
            />
          </div>
        )}
      </div>
      <div style={{ marginTop: 24 }}>
        <RiskCeiling app={app} />
      </div>
    </Section>
  )
}

function ExitRules({ app }: { app: App }) {
  const S = app.state
  return (
    <Section style={{ padding: '24px 28px', boxShadow: shadowSm }}>
      <StepHead
        n={4}
        title="Exits (take profit, stop loss)"
        action={(
          <HoverBtn
            onClick={app.toggleExit}
            hover={{ background: C.hover }}
            style={{
              display: 'inline-flex', alignItems: 'center', gap: 9, padding: '11px 18px',
              borderRadius: 999, border: '1px solid rgba(20,20,15,.14)', background: 'transparent',
              cursor: 'pointer', font: `700 10px/1 ${F.body}`, letterSpacing: '.12em',
              textTransform: 'uppercase', color: C.ink,
            }}
          >
            {app.exitBtnLabel}
          </HoverBtn>
        )}
      />

      {S.exitOpen && (
        <div
          style={{
            marginTop: 20, display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(230px,1fr))', gap: 16,
            animation: 'fadein .2s ease',
          }}
        >
          {app.exitRows.map(e => (
            <div
              key={e.label}
              style={{
                border: `1px solid ${C.line3}`, borderRadius: 18, padding: 18,
                background: C.surfaceAlt,
              }}
            >
              <div
                style={{
                  display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12,
                }}
              >
                <div style={{ font: `600 14px/1.2 ${F.body}` }}>{e.label}</div>
                <Toggle on={e.on} onClick={e.toggle} size="sm" disabled={app.locked} label={e.label} />
              </div>
              {e.on ? (
                <div
                  style={{
                    marginTop: 14, display: 'flex', alignItems: 'center',
                    border: '1px solid rgba(20,20,15,.14)', borderRadius: 13, background: '#fff',
                    overflow: 'hidden', width: 150,
                  }}
                >
                  <input
                    aria-label={`${e.label} percentage`}
                    value={e.value}
                    onChange={ev => e.onChange(ev.target.value)}
                    disabled={app.locked}
                    style={{
                      flex: 1, minWidth: 0, padding: '12px 6px 12px 14px', border: 'none',
                      outline: 'none', background: 'transparent', font: `600 15px/1 ${F.mono}`,
                    }}
                  />
                  <span
                    style={{ padding: '12px 14px 12px 0', font: `600 13px/1 ${F.body}`, color: '#8b877c' }}
                  >
                    %
                  </span>
                </div>
              ) : (
                <div style={{ marginTop: 14, font: `500 12px/1.5 ${F.body}`, color: C.faint }}>
                  {e.offNote}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </Section>
  )
}

function RiskCeiling({ app }: { app: App }) {
  // While typing, the box shows exactly what was typed (so the caret stays put);
  // it is re-formatted with grouping commas only when the box loses focus.
  // Re-formatting on every keystroke moved the caret to the end, so digits typed
  // mid-number were appended instead: that is how ₹25,00,90,99,999 happened.
  const [draft, setDraft] = useState<string | null>(null)
  const [note, setNote] = useState('')
  return (
    <section
      style={{
        position: 'relative', overflow: 'hidden', background: C.ink, color: C.inkInv,
        borderRadius: 28, padding: '34px 34px 30px',
        boxShadow: '0 30px 70px -40px rgba(20,20,15,.85)',
      }}
    >
      {app.ghost && (
        <div
          style={{
            position: 'absolute', right: -14, top: -44, font: `800 230px/1 ${F.display}`,
            letterSpacing: '-.06em', color: 'rgba(253,252,249,.055)',
            pointerEvents: 'none', userSelect: 'none',
          }}
        >
          ₹
        </div>
      )}
      <div
        style={{
          position: 'relative', display: 'flex', flexWrap: 'wrap', gap: 34,
          justifyContent: 'space-between', alignItems: 'flex-end',
        }}
      >
        <div style={{ minWidth: 280 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 18 }}>
            <span style={{ width: 7, height: 7, borderRadius: '50%', background: C.lime }} />
            <span
              style={{
                font: `700 10px/1 ${F.body}`, letterSpacing: '.18em', textTransform: 'uppercase',
                color: 'rgba(253,252,249,.6)',
              }}
            >
              Planned maximum loss per trade
            </span>
          </div>
          <div
            style={{
              font: `700 11px/1 ${F.body}`, letterSpacing: '.16em', textTransform: 'uppercase',
              color: 'rgba(253,252,249,.5)', marginBottom: 14,
            }}
          >
            Maximum risk per trade
          </div>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
            <span style={{ font: `600 46px/1 ${F.display}`, color: 'rgba(253,252,249,.45)' }}>₹</span>
            <input
              value={draft ?? app.riskText}
              onChange={e => {
                const r = app.onRisk(e.target.value)
                if (r.ok) {
                  setDraft(e.target.value)
                  setNote('')
                } else setNote(r.message)
              }}
              onBlur={() => {
                setDraft(null)
                setNote('')
              }}
              disabled={app.locked}
              aria-label="Maximum risk per trade in rupees"
              inputMode="numeric"
              style={{
                width: 260, maxWidth: '100%', background: 'transparent', border: 'none', outline: 'none',
                borderBottom: '2px solid rgba(253,252,249,.25)', color: C.inkInv,
                font: `700 86px/1 ${F.display}`, letterSpacing: '-.05em', padding: '0 0 6px',
              }}
            />
          </div>
          <div
            style={{
              marginTop: 18, font: `500 13px/1.6 ${F.body}`,
              color: 'rgba(253,252,249,.62)', maxWidth: 420,
            }}
          >
            {note && (
              <span role="alert" style={{ display: 'block', marginBottom: 8, color: '#f4b8a8', fontWeight: 700 }}>{note}</span>
            )}
            Planned maximum loss per trade. A price gap past your stop can exceed it. Each signal is
            sized so the loss at your stop, with slippage and costs, stays within this number; if no
            quantity fits, the signal is rejected and logged — not resized silently, not queued for later.
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div
            style={{
              font: `700 10px/1 ${F.body}`, letterSpacing: '.16em', textTransform: 'uppercase',
              color: 'rgba(253,252,249,.45)',
            }}
          >
            Quick select
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, maxWidth: 300 }}>
            {app.riskPresets.map(p => (
              <button
                key={p.label}
                type="button"
                onClick={p.pick}
                disabled={app.locked}
                aria-pressed={p.on}
                style={{
                  cursor: app.locked ? 'not-allowed' : 'pointer', opacity: app.locked && !p.on ? 0.5 : 1,
                  padding: '11px 17px', borderRadius: 999,
                  background: p.on ? C.lime : 'transparent',
                  border: p.on ? 'none' : '1px solid rgba(253,252,249,.24)',
                  color: p.on ? C.ink : 'rgba(253,252,249,.8)',
                  font: `${p.on ? 700 : 600} 12px/1 ${F.mono}`,
                }}
              >
                {p.label}
              </button>
            ))}
          </div>
          <div
            style={{
              marginTop: 6, padding: '14px 16px', borderRadius: 14,
              background: 'rgba(253,252,249,.07)', font: `500 12px/1.5 ${F.body}`,
              color: 'rgba(253,252,249,.7)', maxWidth: 300,
            }}
          >
            At {app.riskText} per trade, a full stop-out costs roughly {app.riskPctNote} of a
            {app.paperCapitalText} paper account.
          </div>
        </div>
      </div>
    </section>
  )
}

/** Validation results as plain text (styled in a later UI pass). */
function Issues({ app }: { app: App }) {
  const { errors, warnings } = app.issues
  if (!errors.length && !warnings.length) return null
  return (
    <div style={{ font: `500 13px/1.6 ${F.body}` }}>
      {errors.map(e => (
        <div key={`e-${e.path}-${e.message}`} style={{ color: NEG }}>Error: {e.message}</div>
      ))}
      {warnings.map(w => (
        <div key={`w-${w.path}-${w.message}`} style={{ color: C.muted }}>Note: {w.message}</div>
      ))}
    </div>
  )
}

/** The in-browser simulation's lifecycle buttons (sample prices). No real orders: "Go live now" is gone from the UI. */
function SimulatedRun({ app }: { app: App }) {
  const note = (text: string, color: string = C.muted) => (
    <span style={{ font: `500 12px/1.5 ${F.body}`, color }}>{text}</span>
  )
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 14 }}>
      {app.isDraft && (
        <SecondaryBtn onClick={app.startPaper} disabled={!app.canStartPaper}>
          Simulated run on sample prices
        </SecondaryBtn>
      )}
      {app.isDraft && !app.canStartPaper && note(app.startPaperReason, NEG)}
      {app.isPaperRunning && (
        <>
          <SecondaryBtn onClick={app.stopPaper}>Stop simulated run</SecondaryBtn>
          <LinkBtn onClick={app.openBuilderInMonitor}>Watch in Live Monitor →</LinkBtn>
        </>
      )}
      {app.canActivate && <SecondaryBtn onClick={app.activate}>Activate simulation</SecondaryBtn>}
      {(app.isPaperComplete || app.isDraft) && !app.canActivate && app.paperProgress?.status === 'complete' &&
        note(`Activation blocked: ${app.activateReason}`)}
      {app.isLive && <LinkBtn onClick={app.openBuilderInMonitor}>Open Live Monitor →</LinkBtn>}
      {app.notice && note(app.notice, NEG)}
    </div>
  )
}

function SecondaryBtn({ onClick, disabled, children }: { onClick: () => void; disabled?: boolean; children: React.ReactNode }) {
  return (
    <HoverBtn
      onClick={onClick}
      disabled={disabled}
      hover={disabled ? {} : { background: '#fff', borderColor: 'rgba(20,20,15,.4)' }}
      style={{
        padding: '15px 24px', borderRadius: 999, border: `1px solid ${C.line4}`, background: C.surface,
        color: C.ink, cursor: disabled ? 'default' : 'pointer', opacity: disabled ? 0.5 : 1,
        font: `700 11px/1 ${F.body}`, letterSpacing: '.13em', textTransform: 'uppercase',
      }}
    >
      {children}
    </HoverBtn>
  )
}

/** Paper-run progress and report as plain text (styled in a later UI pass). */
function PaperStatus({ app }: { app: App }) {
  const p = app.paperProgress
  const r = app.paperReport
  if (!p) return null
  return (
    <div style={{ font: `500 13px/1.7 ${F.body}`, color: C.ink }}>
      <div>{p.text}</div>
      {p.status === 'running' && <div style={{ color: C.muted }}>{app.runNote}</div>}
      {r && <PaperReportView r={r} title="Paper run report" />}
    </div>
  )
}

function ComplianceRail({ app, server, sticky }: { app: App; server: ServerLink; sticky: boolean }) {
  // The broker row is the server's real status, never a saved broker name.
  const rows = app.compliance.map(k =>
    k.label === 'Broker account' ? { label: 'Broker', value: brokerPill(server.status).text, ok: server.status.state === 'online' } : k)
  return (
    <aside
      style={{
        display: 'flex', flexDirection: 'column', gap: 18,
        ...(sticky ? { position: 'sticky' as const, top: 22 } : null),
      }}
    >
      <div
        style={{
          background: C.surface, border: '1px solid rgba(20,20,15,.08)', borderRadius: 22,
          padding: 24, boxShadow: shadowSm,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 9, marginBottom: 6 }}>
          <svg width="11" height="13" viewBox="0 0 11 13">
            <rect x="1" y="5" width="9" height="7.2" rx="1.6" fill="none" stroke="#8b877c" strokeWidth="1.3" />
            <path d="M3.2 5V3.4a2.3 2.3 0 0 1 4.6 0V5" fill="none" stroke="#8b877c" strokeWidth="1.3" />
          </svg>
          <Eyebrow>Compliance · read only</Eyebrow>
        </div>
        <div style={{ font: `500 12px/1.55 ${F.body}`, color: '#8b877c', marginBottom: 18 }}>
          Planned checks. Until the broker integration exists they are simulated, not verified.
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          {rows.map(k => (
            <div key={k.label} style={{ padding: '14px 0', borderTop: `1px solid ${C.line2}` }}>
              <div
                style={{
                  font: `600 11px/1 ${F.body}`, letterSpacing: '.09em',
                  textTransform: 'uppercase', color: C.faint, marginBottom: 9,
                }}
              >
                {k.label}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
                <span
                  style={{
                    width: 7, height: 7, borderRadius: '50%', flex: 'none',
                    background: k.ok ? C.green : '#c9c5ba',
                  }}
                />
                <span
                  style={{
                    font: `600 14px/1.3 ${F.mono}`, color: C.ink, overflowWrap: 'anywhere',
                  }}
                >
                  {k.value}
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div
        style={{
          position: 'relative', overflow: 'hidden', border: `1px solid ${C.line3}`,
          borderRadius: 22, padding: 24, background: 'transparent',
        }}
      >
        <div style={{ font: `700 44px/1 ${F.display}`, letterSpacing: '-.04em' }}>100%</div>
        <div style={{ marginTop: 10, font: `500 12.5px/1.6 ${F.body}`, color: C.muted }}>
          of decisions — signals, simulated fills, exits and rejections — are written to the
          tamper-evident audit ledger in this browser. No real orders are sent.
        </div>
        <button
          type="button"
          onClick={app.goAudit}
          style={{
            marginTop: 16, border: 'none', background: 'transparent', cursor: 'pointer',
            padding: '0 0 4px', font: `700 10px/1 ${F.body}`, letterSpacing: '.13em',
            textTransform: 'uppercase', color: C.ink, borderBottom: `1px solid ${C.line5}`,
          }}
        >
          View audit log
        </button>
      </div>
    </aside>
  )
}
