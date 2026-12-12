/**
 * DEMO_MODE only. By default, a banner on every screen that says plainly what
 * this is (offline demo, simulated market data, simulated broker, no real
 * orders), with the replay controls: speed and the demo's kill switch.
 *
 * With DEMO_CLEAN_UI (recording mode) the banner is not drawn. The same
 * controls open in a compact panel at the top right when D is pressed (Esc
 * or D closes it). The header pill, the run card's SIMULATED tag and the
 * account heading still say "simulated": the flag changes this chrome only.
 */
import { useEffect, useState } from 'react'
import { istParts } from '@nct/core'
import { C, F, shadowSm } from '../lib/theme'
import { toast } from '../lib/toasts'
import { demoChrome, isDemoPanelKey } from '../server/mode'
import type { ServerLink } from '../server/useServer'
import { DEMO_SPEEDS } from '../server/useDemoStrategies'

const hhmm = (t: number) => {
  const m = Math.floor(istParts(t).minutes)
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
}

export function DemoBanner({ server, panelOpen = false }: { server: ServerLink; /** Clean mode: start with the D panel open (tests). */ panelOpen?: boolean }) {
  const chrome = demoChrome(server.status)
  if (chrome.banner) return <FullBanner server={server} />
  if (chrome.hotkeyPanel) return <HotkeyPanel server={server} initiallyOpen={panelOpen} />
  return null
}

/** The replay clock, speed buttons and kill switch, shared by the banner and the D panel. */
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

function FullBanner({ server }: { server: ServerLink }) {
  const d = server.demo
  if (!d) return null
  return (
    <div
      role="note"
      aria-label="Demo mode: offline, simulated market data and a simulated broker. No real orders."
      style={{
        maxWidth: 1180, margin: '0 auto 16px', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12,
        padding: '10px 14px', borderRadius: 14, background: C.amberBg, border: `1px solid ${C.amberLine}`, color: C.amberDeep,
      }}
    >
      <span style={{ font: `800 11px/1 ${F.body}`, letterSpacing: '.14em', padding: '6px 10px', borderRadius: 999, background: C.amberDeep, color: C.inkInv }}>
        DEMO / SIMULATED
      </span>
      <span style={{ font: `600 12px/1.4 ${F.body}` }}>
        Offline demo: seeded market data (seed {d.seed}) and a simulated broker. No broker is connected; no real order can be sent.
      </span>
      <span style={{ flex: 1 }} />
      <DemoControls server={server} />
    </div>
  )
}

/** Clean mode: hidden until D is pressed; a small panel at the top right. */
function HotkeyPanel({ server, initiallyOpen }: { server: ServerLink; initiallyOpen: boolean }) {
  const [open, setOpen] = useState(initiallyOpen)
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
  if (!open) return null
  return (
    <div
      role="dialog"
      aria-label="Demo controls (press D or Esc to close)"
      style={{
        position: 'fixed', top: 12, right: 12, zIndex: 60, display: 'flex', alignItems: 'center', gap: 8,
        padding: '8px 10px', borderRadius: 12, background: C.surface, border: `1px solid ${C.line4}`, boxShadow: shadowSm, color: C.ink,
      }}
    >
      <span style={{ font: `800 9px/1 ${F.body}`, letterSpacing: '.12em', color: C.muted }}>DEMO</span>
      <DemoControls server={server} />
    </div>
  )
}
