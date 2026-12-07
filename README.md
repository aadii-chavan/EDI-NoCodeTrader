# NoCodeTrader

Plain-English strategy builder for retail algo trading, implemented from the
`NoCodeTrader.dc.html` design project.

**React 19 + Vite + TypeScript.** Front end only. Strategies are
validated by a **paper run**: the real rule logic (`src/engine/`) runs on
live-style market data with simulated fills, and a strategy is activated after
a completed paper run of that exact strategy. Alternatively a draft can **go live
directly with real orders, skipping the paper run** (never both at once): the
rule, checks and button exist, but the button stays disabled until the backend
places orders (`REAL_TRADING` in `src/state/features.ts`). Market data comes
from a deterministic fixture feed and broker connections are simulated. Every
decision (signals, simulated fills, exits, rejections, pauses) is written to a
tamper-evident, SHA-256 hash-chained audit ledger stored in this browser.
Paper runs advance only while the app is open: when it reopens after a gap, the
run logs the gap, closes any open position at the first price and continues
from now (no backfill).

## Run

```bash
npm install
npm run dev      # dev server
npm run build    # typecheck + production build
npm run lint
npm test         # Vitest unit tests
```

## Entry point

There is no landing page. A signed-out visitor lands straight on **Log in**
(`#/login`), with a link to **Create an account** (`#/signup`); signing in or
registering drops them into the app on the Strategies overview, and a saved
session means a refresh opens the app directly.

Screens are selected by the `stage` / `screen` state machine in
`src/state/useApp.ts`. `src/state/route.ts` mirrors that state into a hash URL
(`#/strategies`, `#/builder/<id>`, `#/monitor/<id>`, `#/audit`, `#/settings`,
`#/login`, `#/signup`, `#/broker`, …), so the browser's back / forward buttons, refresh and
deep links all work, with no router dependency. Hash URLs need no server rewrite
rules, so the build runs on any static host. A guard keeps signed-out visitors
out of the app, sends new accounts through broker connection first, and sends
an unknown strategy id to `#/strategies`.

Session persistence is `localStorage` via `src/lib/session.ts`; it is demo-only
and is not authentication. Log out from the account menu (avatar, top right),
or from Settings; it returns to Log in.

## Screens

| Screen | Component |
| --- | --- |
| Strategies overview | `src/screens/Strategies.tsx` |
| Strategy Builder | `src/screens/Builder.tsx` |
| Live Monitor | `src/screens/Monitor.tsx` — strategy dropdown; feed, position and P&L from paper/live runs |
| Audit Log | `src/screens/Audit.tsx` — rows flow with the page; filters collapse above the table below 1100px |
| Account & Settings | `src/screens/Settings.tsx` |
| Sign up / Log in | `src/screens/Auth.tsx` |
| Broker onboarding | `src/screens/BrokerFlow.tsx` |

## Variants

The design exposed editor props for its alternate states. They are read from the
query string instead (see `src/state/propsFromUrl.ts`):

| Param | Effect |
| --- | --- |
| `?stage=signup` \| `login` \| `broker` \| `app` | **Dev only.** Open on that flow when the URL has no `#/…` route; the route guard still applies, so a signed-out visitor never reaches the app. |
| `?empty=1` | Zero-data variants of Strategies / Monitor / Audit |
| `?offline=1` | Start with the broker session down |
| `?ghost=0` | Hide the oversized ghost numerals |
| `?pills=0` | Render strategy sentences without inline value pills |
| `?paperSpeed=N` | **Dev only.** Run paper/live strategies on a clock N× faster that skips closed-market hours (e.g. `600` finishes a 3-day paper run in about two minutes) |

## Structure

- `src/state/useApp.ts` — all app state and derived view-model. Screens are
  presentational.
- `src/state/strategy.ts`, `strategyValidate.ts`, `strategyStore.ts`,
  `strategyShape.ts`, `userData.ts`, `lifecycle.ts` — the strategy model,
  whole-spec validation, per-user persistence (`nct.strategies:<email>`, checked
  on load, unreadable data kept under a backup key) and the draft → paper run →
  paper complete → live ↔ paused lifecycle.
- `src/state/ledger.ts`, `useLedger.ts`, `notifications.ts` — the audit ledger
  (`nct.ledger:<email>`: append-only, SHA-256 chained, `verifyChain`, CSV
  export) and the notifications derived from it (read state saved in
  `nct.notifs.read:<email>`).
- `src/state/usePaperRunner.ts` — steps running paper and live runs, and applies
  the offline gap policy.
- `src/engine/` — pure, deterministic engine: indicators, condition evaluator,
  market calendar, fixture feed, sizing, costs, pre-trade checks and
  `stepPaperRun` / `buildReport`.
- `src/data/instruments.ts` — the instrument list (the only source for symbol
  validation); `src/data/mock.ts` — the sample strategies.
- `src/lib/format.ts` — the one place for ₹ / number / IST date formatting;
  `src/engine/market.ts` holds the IST and timeframe constants.
- `src/lib/theme.ts` — design tokens (colors, type families).
- `src/components/ui.tsx` — shared primitives (fields, segmented controls,
  toggles, banner, sentence renderer).

Styling is inline style objects with design tokens, 1:1 with the design source.
Tailwind v4 is still wired into the build (`@import "tailwindcss"` in
`index.css`), but no component uses its classes.
