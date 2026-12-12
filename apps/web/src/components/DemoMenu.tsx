/**
 * DEMO_MODE only: the replay controls (market time, speed, the demo's kill
 * switch). There is no banner. They open from the floating badge
 * "DEMO · SIMULATED · orders → SIMULATED BROKER" at the bottom left, which is
 * a button in demo mode, or with the D key (Esc closes).
 *
 * DEMO_CLEAN_UI (recording mode) hides the badge too. The controls then open
 * with D only, in a small panel at the top right. The header pill, the run
 * card's SIMULATED tag and the account heading say "simulated" in every case.
 */
import { useEffect, useState } from 'react'
import { istParts } from '@nct/core'
import { C, F, shadowSm } from '../lib/theme'
import { toast } from '../lib/toasts'
import { demoChrome, isDemoPanelKey } from '../server/mode'
import type { ServerLink } from '../server/useServer'
import { DEMO_SPEEDS } from '../server/useDemoStrategies'
import { ModeBadge } from './ModeBadge'

const hhmm = (t: number) => {
  const m = Math.floor(istParts(t).minutes)
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
}

export function DemoMenu({ server, initiallyOpen = false }: { server: ServerLink; /** Start with the controls open (tests). */ initiallyOpen?: boolean }) {
  const [open, setOpen] = useState(initiallyOpen)
  const chrome = demoChrome(server.status)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
      else if (isDemoPanelKey(e)) {
        e.preventDefault()
        setOpen(o => !o)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  if (!chrome.controls) return null
  const atBadge = chrome.controls === 'badge'
  return (
    <>
      {atBadge && <ModeBadge status={server.status} onClick={() => setOpen(o => !o)} expanded={open} />}
      {open && (
        <div
          id="demo-controls"
          role="dialog"
          aria-label="Demo controls (press D or Esc to close)"
          style={{
            position: 'fixed', zIndex: 60, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, maxWidth: 'calc(100vw - 32px)',
            ...(atBadge ? { left: 16, bottom: 62 } : { top: 12, right: 12 }),
            padding: '9px 11px', borderRadius: 14, background: C.surface, border: `1px solid ${C.line4}`, boxShadow: shadowSm, color: C.ink,
          }}
        >
          <span style={{ font: `800 9px/1 ${F.body}`, letterSpacing: '.12em', color: C.muted }}>DEMO</span>
          <DemoControls server={server} />
        </div>
      )}
    </>
  )
}

/** The replay clock, speed buttons and kill switch. */
function DemoControls({ server }: { server: ServerLink }) {
  const d = server.demo
  const [now, setNow] = useState(() => server.now())
  useEffect(() => {
    const t = setInterval(() => setNow(server.now()), 1000)
    return () => clearInterval(t)
  }, [server])
  if (!d) return null
  const speed = d.clock.speed
  const btn = (active: boolean, danger = false) => ({
    padding: '5px 9px', borderRadius: 999, cursor: 'pointer', font: `700 10px/1 ${F.body}`, letterSpacing: '.06em',
    border: `1px solid ${active ? (danger ? C.neg : C.ink) : C.line4}`,
    background: active ? (danger ? C.neg : C.ink) : 'transparent', color: active ? C.inkInv : C.ink,
  })
  const setSpeed = async (s: number) => {
    const r = await server.api.demoClock({ speed: s })
    if (r.ok) toast(`Replay speed ${s}x`)
    server.refresh()
  }
  const setKill = async (on: boolean) => {
    const r = await server.api.demoKill(on)
    if (r.ok) toast(on ? 'Kill switch ON: new orders are blocked' : 'Kill switch off')
    server.refresh()
  }
  return (
    <>
      <span className="nct-figure" style={{ font: `700 11px/1 ${F.body}` }} title="Market time on the replay clock">
        {hhmm(now)} IST · {istParts(now).dateKey}
      </span>
      <span style={{ display: 'flex', gap: 4 }} role="group" aria-label="Replay speed">
        {DEMO_SPEEDS.map(s => (
          <button key={s} type="button" onClick={() => void setSpeed(s)} aria-pressed={speed === s} style={btn(speed === s)}>{s}x</button>
        ))}
      </span>
      <button type="button" onClick={() => void setKill(!d.killSwitch)} aria-pressed={d.killSwitch} style={btn(d.killSwitch, true)}
        title="The demo's kill switch (a file in the demo folder, read on every check like /etc/nct/KILL)">
        Kill switch {d.killSwitch ? 'ON' : 'off'}
      </button>
    </>
  )
}
