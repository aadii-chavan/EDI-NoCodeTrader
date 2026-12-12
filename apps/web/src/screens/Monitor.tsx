import { useEffect, useState } from 'react'
import { C, F, SHADOW, TYPE, shadowSm } from '../lib/theme'
import { HoverBtn } from '../components/Hoverable'
import { BackLink, LinkBtn, PrimaryBtn, Section, SectionHead, Sentence } from '../components/ui'
import { LiveRunCurrent, LiveRunStart } from '../components/LiveRunPanel'
import { AccountPanel } from '../components/AccountPanel'
import { PriceStrip } from '../components/PriceStrip'
import { displayName } from '@nct/core'
import { monitorRows } from '../state/monitorList'
import type { Chip } from '../state/monitorList'
import { liveInProgress } from '../server/poll'
import type { LiveRunLink } from '../server/useLiveRun'
import type { ServerLink } from '../server/useServer'
import { useMediaQuery } from '../lib/useMediaQuery'
import type { App } from '../state/useApp'

export function Monitor({ app, server, live }: { app: App; server: ServerLink; live: LiveRunLink }) {
  // The feed and position card sit side by side only when both have room.
  const narrow = useMediaQuery('(max-width: 900px)')
  const active = liveInProgress(live.state)
  const rows = monitorRows(app.state.strategies, app.state.unsaved, { strategyId: live.strategyId, active })
  const owner = live.strategyId ? app.state.strategies.find(s => s.id === live.strategyId) ?? null : null
  const [openId, setOpenId] = useState<string | null>(null)
  // The live run's stock, else the first listed strategy's.
  const stripSymbol = live.state.run?.symbol || owner?.spec.action.symbol || app.state.strategies.find(s => rows.some(r => r.id === s.id))?.spec.action.symbol || ''
  return (
    <div style={{ maxWidth: 1180, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 22 }}>
      <BackLink onClick={app.goStrategies} style={{ marginBottom: -8 }}>All strategies</BackLink>
      <h1 style={{ margin: 0, font: TYPE.hero, letterSpacing: '-.045em' }}>Live Monitor</h1>

      <Section style={{ boxShadow: SHADOW.raised, borderTop: `4px solid ${C.lime}` }}>
        <SectionHead title="Current live run" note="from the server" />
        {server.status.state !== 'online' && !live.state.id ? (
          <div style={{ font: `500 13px/1.6 ${F.body}`, color: C.muted }}>
            {server.status.state === 'offline' ? 'The server is offline, so live runs can\'t be shown or started.' : 'Checking the server…'}
          </div>
        ) : (
          <LiveRunCurrent
            live={live}
            strategyName={owner ? displayName(owner) : null}
            emptyText="No live run. Start one with Run live on a strategy below."
          />
        )}
        {stripSymbol && (
          <div style={{ marginTop: 18, paddingTop: 16, borderTop: `1px solid ${C.line2}` }}>
            <PriceStrip server={server} symbol={stripSymbol} label={server.demo ? 'Price' : 'Live price'} />
          </div>
        )}
      </Section>

      <Section style={{ boxShadow: undefined }}>
        <SectionHead title={server.demo ? 'Simulated broker account (DEMO)' : 'Your Dhan account'} note={server.demo ? 'offline demo · not a real account' : 'read-only'} />
        <AccountPanel server={server} />
      </Section>

      <Section style={{ boxShadow: undefined }}>
        <SectionHead title="Your strategies" />
        {rows.length === 0 ? (
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 14 }}>
            <span style={{ font: `500 13px/1.6 ${F.body}`, color: C.muted }}>No strategies yet. Saved drafts appear here.</span>
            <PrimaryBtn onClick={app.newStrategy}>New strategy</PrimaryBtn>
          </div>
        ) : (
          <div role="list" style={{ display: 'flex', flexDirection: 'column' }}>
            {rows.map(r => (
              <div key={r.id} role="listitem" style={{ padding: '14px 0', borderTop: `1px solid ${C.line2}` }}>
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12 }}>
                  <span style={{ font: `600 15px/1.3 ${F.body}`, flex: '1 1 220px', minWidth: 0, overflowWrap: 'anywhere' }}>
                    {r.name}
                    <span style={{ marginLeft: 10, font: `500 12px/1 ${F.mono}`, color: C.faint }}>{r.symbol || '—'}</span>
                  </span>
                  <ChipView chip={r.chip} />
                  <LinkBtn onClick={() => app.openInBuilder(r.id)}>Open in builder</LinkBtn>
                  <HoverBtn
                    onClick={() => setOpenId(openId === r.id ? null : r.id)}
                    ariaExpanded={openId === r.id}
                    hover={{ background: 'rgba(20,20,15,.04)' }}
                    style={{
                      padding: '10px 18px', borderRadius: 999, border: `1px solid ${C.line4}`, background: 'transparent',
                      cursor: 'pointer', font: `700 10px/1 ${F.body}`, letterSpacing: '.13em', textTransform: 'uppercase', color: C.ink,
                    }}
                  >
                    {openId === r.id ? 'Close' : 'Run live'}
                  </HoverBtn>
                </div>
                {openId === r.id && (
                  <div style={{ marginTop: 16, padding: '18px 20px', borderRadius: 16, background: C.surfaceAlt }}>
                    <LiveRunStart server={server} live={live} spec={app.state.strategies.find(s => s.id === r.id)!.spec} strategyId={r.id} />
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </Section>

      {app.monLive && (
        <details>
          <summary style={{ cursor: 'pointer', font: `700 11px/1 ${F.body}`, letterSpacing: '.13em', textTransform: 'uppercase', color: C.muted }}>
            Advanced · simulated runs on sample prices
          </summary>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 22, marginTop: 18 }}>
            {app.hasMultipleStrategies && <StrategyPicker app={app} />}
            <StrategyBar app={app} />
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: narrow ? 'minmax(0,1fr)' : 'minmax(0,1.35fr) minmax(0,1fr)',
                gap: 22,
                alignItems: 'start',
              }}
            >
              <DecisionFeed app={app} />
              <div style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
                <Position app={app} />
                <IntradayChart app={app} />
              </div>
            </div>
          </div>
        </details>
      )}
    </div>
  )
}

const CHIP_TONE: Record<Chip, { bg: string; border: string; color: string }> = {
  'Live': { bg: '#eafbc9', border: '#bfe479', color: C.greenInk },
  'Draft': { bg: 'rgba(20,20,15,.06)', border: C.line3, color: C.muted },
  'Paper running': { bg: C.surfaceAlt, border: C.line4, color: C.ink },
  'Paper complete': { bg: C.surfaceAlt, border: C.line4, color: C.ink },
  'Simulated live': { bg: C.surfaceAlt, border: C.line4, color: C.muted },
  'Simulated, paused': { bg: C.surfaceAlt, border: C.line4, color: C.muted },
}

function ChipView({ chip }: { chip: Chip }) {
  const t = CHIP_TONE[chip]
  return (
    <span
      style={{
        padding: '6px 11px', borderRadius: 999, background: t.bg, border: `1px solid ${t.border}`, color: t.color,
        font: `700 9.5px/1 ${F.body}`, letterSpacing: '.12em', textTransform: 'uppercase', whiteSpace: 'nowrap',
      }}
    >
      {chip}
    </span>
  )
}

type Tab = App['monitorTabs'][number]

/** Status dot: lime and pulsing when running, grey when paused, dashed for a draft. */
function StatusDot({ t, onDark }: { t: Tab; onDark?: boolean }) {
  return (
    <span
      aria-hidden
      style={{
        width: 8, height: 8, borderRadius: '50%', flex: 'none',
        background: t.draft ? 'transparent' : t.running ? (onDark ? C.lime : C.green) : C.faint,
        border: t.draft ? `1px dashed ${C.faint}` : undefined,
        animation: t.running && !t.draft ? 'blip 2.4s ease-in-out infinite' : undefined,
      }}
    />
  )
}

const statusText = (t: Tab) => t.statusLabel

/** Dropdown for switching between the strategies being monitored. */
function StrategyPicker({ app }: { app: App }) {
  const [open, setOpen] = useState(false)
  const current = app.monitorTabs.find(t => t.on) ?? app.monitorTabs[0]
  const runningCount = app.monitorTabs.filter(t => t.running && !t.draft).length

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
      <span
        style={{
          font: `700 10px/1 ${F.body}`, letterSpacing: '.16em',
          textTransform: 'uppercase', color: C.faint,
        }}
      >
        Monitoring
      </span>

      <div style={{ position: 'relative', minWidth: 0, maxWidth: '100%' }}>
        <HoverBtn
          onClick={() => setOpen(o => !o)}
          ariaLabel={`Strategy: ${current.name}. Change strategy`}
          ariaExpanded={open}
          hover={{ borderColor: C.edgeStrong }}
          style={{
            display: 'flex', alignItems: 'center', gap: 12, maxWidth: '100%',
            minWidth: 280, padding: '12px 16px 12px 18px', borderRadius: 999,
            border: `1px solid ${open ? C.ink : C.line4}`, background: C.surface,
            boxShadow: shadowSm, cursor: 'pointer', color: C.ink, textAlign: 'left',
          }}
        >
          <StatusDot t={current} />
          <span
            style={{
              flex: 1, minWidth: 0, font: `600 14px/1.2 ${F.body}`, letterSpacing: '-.01em',
              overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
            }}
          >
            {current.name}
          </span>
          <span style={{ font: `500 11px/1 ${F.mono}`, color: C.faint, whiteSpace: 'nowrap' }}>
            {current.sym}
          </span>
          <svg
            width="11" height="7" viewBox="0 0 11 7" aria-hidden
            style={{ flex: 'none', transform: open ? 'rotate(180deg)' : undefined, transition: 'transform .15s' }}
          >
            <path d="M1 1l4.5 4.5L10 1" fill="none" stroke={C.ink} strokeWidth="1.5" strokeLinecap="round" />
          </svg>
        </HoverBtn>

        {open && (
          <>
            {/* Click anywhere outside the list to close it. */}
            <div
              aria-hidden
              onClick={() => setOpen(false)}
              style={{ position: 'fixed', inset: 0, zIndex: 30 }}
            />
            <div
              role="group"
              aria-label="Strategies"
              style={{
                position: 'absolute', top: 'calc(100% + 8px)', left: 0, zIndex: 40,
                width: 'max(100%, 340px)', maxWidth: '90vw', maxHeight: 360, overflowY: 'auto',
                background: C.surface, border: `1px solid ${C.line3}`, borderRadius: 20,
                boxShadow: '0 34px 70px -34px rgba(20,20,15,.5)', animation: 'fadein .16s ease',
              }}
            >
              <div
                style={{
                  padding: '12px 18px', background: C.surfaceAlt, borderBottom: `1px solid ${C.line2}`,
                  font: `700 9px/1 ${F.body}`, letterSpacing: '.16em',
                  textTransform: 'uppercase', color: C.faint,
                }}
              >
                {app.monitorTabs.length} strategies · {runningCount} running
              </div>
              {app.monitorTabs.map(t => (
                <HoverBtn
                  key={t.id}
                  onClick={() => {
                    t.pick()
                    setOpen(false)
                  }}
                  hover={t.on ? undefined : { background: C.hover }}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 12, width: '100%',
                    padding: '14px 18px', border: 'none', borderTop: `1px solid ${C.line2}`,
                    background: t.on ? C.ink : 'transparent', color: t.on ? C.inkInv : C.ink,
                    cursor: 'pointer', textAlign: 'left',
                  }}
                >
                  <StatusDot t={t} onDark={t.on} />
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span
                      style={{
                        display: 'block', font: `600 13.5px/1.25 ${F.body}`,
                        overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                      }}
                    >
                      {t.name}
                    </span>
                    <span
                      style={{
                        display: 'block', marginTop: 4, font: `500 11px/1 ${F.mono}`,
                        color: t.on ? 'rgba(253,252,249,.55)' : C.faint,
                      }}
                    >
                      {t.sym}
                    </span>
                  </span>
                  <span
                    style={{
                      font: `700 9px/1 ${F.body}`, letterSpacing: '.13em', textTransform: 'uppercase',
                      color: t.on ? 'rgba(253,252,249,.7)' : t.running && !t.draft ? C.greenInk : C.muted,
                    }}
                  >
                    {statusText(t)}
                  </span>
                </HoverBtn>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  )
}

function StrategyBar({ app }: { app: App }) {
  const running = app.running
  return (
    <div
      style={{
        background: C.surface, border: '1px solid rgba(20,20,15,.08)', borderRadius: 24,
        padding: '26px 28px', boxShadow: shadowSm,
      }}
    >
      <div
        style={{
          display: 'flex', flexWrap: 'wrap', gap: 22,
          alignItems: 'flex-start', justifyContent: 'space-between',
        }}
      >
        <div style={{ minWidth: 0, flex: 1 }}>
          <div
            style={{
              display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 14,
            }}
          >
            <span
              style={{
                display: 'inline-flex', alignItems: 'center', gap: 9, padding: '8px 15px',
                borderRadius: 999,
                background: running ? '#eafbc9' : 'rgba(20,20,15,.06)',
                border: `1px solid ${running ? '#bfe479' : 'rgba(20,20,15,.14)'}`,
                font: `700 10px/1 ${F.body}`, letterSpacing: '.14em',
                textTransform: 'uppercase', color: running ? C.greenInk : C.muted,
              }}
            >
              <span
                style={{
                  width: 7, height: 7, borderRadius: '50%',
                  background: running ? C.green : C.faint,
                  animation: running ? 'blip 1.6s ease-in-out infinite' : undefined,
                }}
              />
              {app.selectedStatus}
            </span>
            <span
              style={{
                font: `600 13px/1 ${F.body}`, color: C.ink, letterSpacing: '-.01em',
                whiteSpace: 'nowrap',
              }}
            >
              {app.monitorName}
            </span>
            <span style={{ font: `500 12px/1 ${F.mono}`, color: '#c9c5ba' }}>·</span>
            <span style={{ font: `500 12px/1 ${F.mono}`, color: '#8b877c', whiteSpace: 'nowrap' }}>
              Last checked {app.lastCheck}
            </span>
            <span style={{ font: `500 12px/1 ${F.body}`, color: C.faint, whiteSpace: 'nowrap' }}>
              {app.samplePricesNote}
            </span>
            <span style={{ font: `500 12px/1 ${F.mono}`, color: '#c9c5ba' }}>·</span>
            <span style={{ font: `500 12px/1 ${F.mono}`, color: '#8b877c', whiteSpace: 'nowrap' }}>
              Algo-ID {app.algoIdDisplay}
            </span>
            <span style={{ font: `500 12px/1 ${F.mono}`, color: '#c9c5ba' }}>·</span>
            <span style={{ font: `500 12px/1 ${F.mono}`, color: app.marketOpen ? '#8b877c' : '#8d3120', whiteSpace: 'nowrap' }}>
              {app.marketText}
            </span>
          </div>
          <Sentence
            parts={app.monitorSentence}
            fontSize="20px/1.7"
            pillPad="1px 9px"
            pillRadius={8}
          />
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, alignItems: 'flex-end' }}>
          {app.canPause && <HoverBtn
            onClick={app.togglePause}
            hover={running ? { background: '#2c2c22' } : undefined}
            style={{
              display: 'inline-flex', alignItems: 'center', gap: 12, padding: '20px 34px',
              borderRadius: 999, border: 'none', background: C.ink, color: C.inkInv,
              cursor: 'pointer', font: `700 13px/1 ${F.body}`, letterSpacing: '.15em',
              textTransform: 'uppercase',
            }}
          >
            {running ? (
              <svg width="12" height="13" viewBox="0 0 12 13">
                <rect x="1" y="1" width="3.4" height="11" fill={C.lime} />
                <rect x="7.6" y="1" width="3.4" height="11" fill={C.lime} />
              </svg>
            ) : (
              <svg width="12" height="13" viewBox="0 0 12 13">
                <polygon points="2,1 11,6.5 2,12" fill={C.lime} />
              </svg>
            )}
            {running ? 'Pause Strategy' : 'Resume Strategy'}
          </HoverBtn>}
          {!app.canPause && (
            <span style={{ font: `500 12px/1.5 ${F.body}`, color: C.muted }}>
              Paper run: simulated fills, no orders sent. Stop it from the builder. {app.runNote}
            </span>
          )}
          {/* Opens the selected strategy in the builder (read-only unless it is a draft). */}
          <button
            type="button"
            onClick={app.selectedIsBuilder ? app.openSelectedInBuilder : app.goAudit}
            style={{
              border: 'none', background: 'transparent', cursor: 'pointer', padding: '0 0 4px',
              font: `700 10px/1 ${F.body}`, letterSpacing: '.13em', textTransform: 'uppercase',
              color: C.muted, borderBottom: '1px solid rgba(20,20,15,.22)',
            }}
          >
            {app.selectedIsBuilder ? 'Open in builder' : 'View audit log'}
          </button>
        </div>
      </div>
    </div>
  )
}

function DecisionFeed({ app }: { app: App }) {
  return (
    <section
      style={{
        background: C.surface, border: '1px solid rgba(20,20,15,.08)', borderRadius: 24,
        padding: 26, boxShadow: shadowSm,
      }}
    >
      <div
        style={{
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          gap: 14, marginBottom: 20,
        }}
      >
        <h2 style={{ margin: 0, font: `600 24px/1 ${F.display}`, letterSpacing: '-.03em' }}>
          Decision feed
        </h2>
        <span
          style={{
            display: 'inline-flex', alignItems: 'center', gap: 8, padding: '6px 12px',
            borderRadius: 999, border: '1px solid rgba(20,20,15,.14)',
            font: `600 10px/1 ${F.body}`, letterSpacing: '.12em',
            textTransform: 'uppercase', color: C.muted,
          }}
        >
          <span style={{ width: 6, height: 6, borderRadius: '50%', background: C.lime }} />
          <span>{app.feedCount}&nbsp;entries</span>
        </span>
      </div>

      <div
        style={{
          display: 'flex', flexDirection: 'column', gap: 10, maxHeight: 520, overflow: 'auto',
        }}
      >
        {app.feed.map((f, i) => (
          <div
            key={`${f.title}-${i}`}
            style={{
              border: `1px solid ${f.isReject ? '#e8c0b4' : 'rgba(20,20,15,.08)'}`,
              borderRadius: 16, padding: '16px 18px',
              background: f.isReject ? '#fdf1ed' : C.surfaceAlt,
              animation: 'fadein .3s ease',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
              <span
                style={{ font: `500 11px/1 ${F.mono}`, color: f.isReject ? '#9c6a5c' : C.faint }}
              >
                {f.time}
              </span>
              <span
                style={{
                  display: 'inline-flex', padding: '3px 9px', borderRadius: 7,
                  background: f.isReject ? '#a8341f' : undefined,
                  border: f.isReject ? undefined : '1px solid rgba(20,20,15,.18)',
                  color: f.isReject ? '#fff' : C.muted,
                  font: `700 9px/1.4 ${F.body}`, letterSpacing: '.12em', textTransform: 'uppercase',
                }}
              >
                {f.isReject ? 'Rejected' : f.tag}
              </span>
            </div>
            <div
              style={{ font: `600 14px/1.5 ${F.body}`, color: f.isReject ? '#7d2a19' : C.ink }}
            >
              {f.title}
            </div>
            <div
              style={{
                marginTop: 5, font: `500 12.5px/1.6 ${F.body}`,
                color: f.isReject ? '#9c6a5c' : C.muted,
              }}
            >
              {f.body}
            </div>
          </div>
        ))}
      </div>
    </section>
  )
}

function Position({ app }: { app: App }) {
  const stat = (v: string, l: string) => (
    <div key={l}>
      <div style={{ font: `700 28px/1 ${F.display}`, letterSpacing: '-.03em' }}>{v}</div>
      <div
        style={{
          marginTop: 7, font: `600 10px/1 ${F.body}`, letterSpacing: '.13em',
          textTransform: 'uppercase', color: 'rgba(253,252,249,.5)',
        }}
      >
        {l}
      </div>
    </div>
  )
  return (
    <section
      style={{
        position: 'relative', overflow: 'hidden', background: C.ink, color: C.inkInv,
        borderRadius: 24, padding: 28, boxShadow: '0 26px 60px -42px rgba(20,20,15,.8)',
      }}
    >
      {app.ghost && (
        <div
          style={{
            position: 'absolute', right: -10, bottom: -56, font: `800 150px/1 ${F.display}`,
            color: 'rgba(253,252,249,.05)', pointerEvents: 'none', userSelect: 'none',
          }}
        >
          {app.posQty}
        </div>
      )}
      <div style={{ position: 'relative' }}>
        <div
          style={{
            font: `700 10px/1 ${F.body}`, letterSpacing: '.18em', textTransform: 'uppercase',
            color: 'rgba(253,252,249,.5)', marginBottom: 16,
          }}
        >
          Current position
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 22 }}>
          <span
            style={{
              display: 'inline-flex', padding: '4px 11px', borderRadius: 8,
              border: '1px solid rgba(253,252,249,.28)', font: `600 13px/1.3 ${F.mono}`,
            }}
          >
            {app.posSymbol}
          </span>
          <span
            style={{
              font: `600 11px/1 ${F.body}`, letterSpacing: '.12em', textTransform: 'uppercase',
              color: 'rgba(253,252,249,.55)',
            }}
          >
            {app.posSide}
          </span>
        </div>
        <div
          style={{
            font: `700 60px/1 ${F.display}`, letterSpacing: '-.045em',
            color: app.pnlUp ? C.lime : '#f0a898',
          }}
        >
          {app.pnlText}
        </div>
        <div
          style={{
            marginTop: 10, font: `600 11px/1 ${F.body}`, letterSpacing: '.14em',
            textTransform: 'uppercase', color: 'rgba(253,252,249,.5)',
          }}
        >
          Net P&L (run)
        </div>
        <div
          style={{
            marginTop: 24, display: 'flex', flexWrap: 'wrap', gap: 28, paddingTop: 20,
            borderTop: '1px solid rgba(253,252,249,.14)',
          }}
        >
          {stat(app.realisedText, 'Realised')}
          {stat(app.unrealisedText, 'Unrealised')}
          {stat(app.posQty, 'Quantity')}
          {stat(app.posAvg, 'Avg price')}
          {stat(app.posLtp, 'Last price · sample')}
        </div>
      </div>
    </section>
  )
}

function IntradayChart({ app }: { app: App }) {
  return (
    <section
      style={{
        background: C.surface, border: '1px solid rgba(20,20,15,.08)', borderRadius: 24,
        padding: 24, boxShadow: shadowSm,
      }}
    >
      <div
        style={{
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          gap: 12, marginBottom: 6,
        }}
      >
        <div style={{ font: `600 13px/1 ${F.body}`, color: C.soft }}>{app.chartLabel}</div>
        <div
          style={{
            display: 'flex', alignItems: 'center', gap: 8,
            font: `500 11px/1 ${F.body}`, color: '#8b877c',
          }}
        >
          <span style={{ width: 8, height: 8, borderRadius: '50%', background: C.ink }} />
          Execution
        </div>
      </div>
      <svg viewBox="0 0 400 160" width="100%" height="160" preserveAspectRatio="none">
        <polyline points={app.dayArea} fill="rgba(20,20,15,.05)" stroke="none" />
        <polyline
          points={app.dayCurve} fill="none" stroke={C.ink}
          strokeWidth="2" strokeLinejoin="round"
        />
        <line
          x1={app.execX} y1="0" x2={app.execX} y2="160"
          stroke="rgba(20,20,15,.25)" strokeWidth="1" strokeDasharray="3 4"
        />
        <circle cx={app.execX} cy={app.execY} r="5.5" fill={C.ink} />
        <circle
          cx={app.execX} cy={app.execY} r="10" fill="none"
          stroke={C.ink} strokeWidth="1" opacity=".3"
        />
      </svg>
      <div
        style={{
          display: 'flex', justifyContent: 'space-between', font: `500 10px/1 ${F.mono}`,
          color: C.faint, marginTop: 8,
        }}
      >
        <span>09:15</span>
        <span>12:00</span>
        <span>15:30</span>
      </div>
    </section>
  )
}
