# NoCodeTrader audit report

Read-only audit, 7 Dec 2026. It covers the working tree, which includes the uncommitted removal of the landing page. No source files were changed during the audit.

## A. Summary

**Build health**

| Check | Result |
|---|---|
| `npx tsc -b` | 0 errors |
| `npm run lint` (oxlint) | exit 0, no diagnostics |
| `npm test` | 7 files, **156/156 passed** (1.0 s) |
| `npm run build` | passes. JS 404.49 kB (116.37 kB gzip), CSS 8.75 kB (2.54 kB gzip), HTML 0.57 kB |

**Findings: 5 Critical · 7 High · 20 Medium · 14 Low (46 total)**

The worst problems:
- **Data leaks between accounts.** Strategies are not tied to a user, and logging out or deleting the account doesn't clear them.
- **The risk ceiling can be exceeded.** Sizing ignores slippage, costs and gaps.
- **The audit claims are false.** The UI says the log is hash-chained and can never be deleted, but normal lifecycle actions erase audit rows.
- **Sample strategies are live without any paper run.**

## B. Findings

| ID | Sev | Area | File:line | What is wrong | Failing scenario | Suggested fix |
|---|---|---|---|---|---|---|
| C1 | Critical | 4 | `useApp.ts:338-341`, `strategyStore.ts:19` | One global store key, `nct.strategies`. `signOut` (used by both logout and delete-account, `useApp.ts:863,994`) deliberately keeps `strategies`. | User A logs out, or deletes their account. User B signs up on the same browser and sees, edits and pauses A's strategies, including live runs and A's audit history. | Key the store per user (for example `nct.strategies:<email>`). On delete-account, remove the key. |
| C2 | Critical | 2 | `sizing.ts:48`, `paper.ts:190-213,135-145` | Risk per share is computed from the quote *before* slippage. Exit slippage, both legs' costs, and gaps past the stop (exits fill at the next minute's open) are all ignored. The stop is placed at fill × (1−sl). | RELIANCE ₹2,850, ceiling ₹5,000, stop 2% → 87 shares. Fill ≈ ₹2,851.43, stop ≈ ₹2,794.40, exit ≈ ₹2,793.0 after slippage → gross loss ≈ ₹5,083, plus ≈ ₹135 costs ≈ **₹5,218**. That breaks "Hard ceiling · cannot be bypassed" (`Builder.tsx:785`). Reasoned by hand, not executed. | Size on the slipped entry price with a buffer for exit slippage and costs, or soften the copy to "approximately". |
| C3 | Critical | 5 | `Audit.tsx:464` | "Append-only ledger · hash-chained" is false. Audit rows are rebuilt on every render from mutable `localStorage` runs (`useApp.ts:614-642`). Nothing is hashed or append-only. | Anyone can edit or clear `nct.strategies` and the "ledger" changes silently. | Remove the claim until it's implemented. |
| C4 | Critical | 1/5 | `lifecycle.ts:69` (`paper: null`), `lifecycle.ts:79` (live run replaced), `paper.ts:265-270` (scans trimmed) | Normal use destroys audit history. That contradicts "lands here permanently" (`Audit.tsx:74-75`), "can never be deleted" (`Settings.tsx:289`), "retained as required by regulation" (`Settings.tsx:497`) and "100% of signals… permanent audit log" (`Builder.tsx:1014-1017`). | 1. Stopping a paper run makes all its fills and rejections vanish from Audit. 2. Edit a live strategy, then re-activate it: the old live run's rows are gone. 3. Starting a second paper run drops the first run's rows. | Keep a separate append-only audit array that lifecycle actions never delete, or change the copy. |
| C5 | Critical | 1/3 | `mock.ts:31` (status live/paused, `paper: null`), `useApp.ts:48-58`, `strategyStore.ts:63-65` | Strategies can be live without a completed paper run. Samples are seeded live/paused with no paper run. The store also trusts the `status`, `specHash` and `paper` fields exactly as loaded. | First visit: two strategies are live with no paper run at all. Hand-editing a draft's status to `"live"` in `localStorage` is accepted on reload. | Seed the samples as `paper_complete` with real completed runs. On load, demote any live/paused strategy that lacks a complete paper run with a matching hash. |
| H1 | High | 3/2 | `condEdit.ts:226`, `strategyValidate.ts:40`, `instruments.ts:22-24`, `paper.ts:151`, `feed.ts:67-69` | Condition symbols are stored exactly as typed. Validation matches them case-insensitively, but the engine looks them up exactly. Only the *action* symbol is upper-cased (`strategyForm.ts`). | Type `tcs` in condition 1 → it validates, so a paper run starts. `FixtureFeed` has no `tcs` entry, so it falls back to a ₹1,000 reference price with a different seed. The engine judges the conditions on fake data while trades fill on real TCS prices. | Normalise symbols (trim + upper-case) in `setSymbol`/`specFromForm`, or require an exact match in validation. |
| H2 | High | 2 | `paper.ts:88-93,147-155`, `evaluate.ts:126-136` | With mixed timeframes, every condition is re-judged on its last completed bar at each evaluation of the fastest timeframe. A "crosses" event on a slower timeframe therefore stays true for many evaluations. The same applies to daily crosses judged on the partial daily bar. | `EMA crosses above (15m) OR RSI < 30 (1m)` → the cross is true for 15 consecutive 1-minute evaluations. After a stop-loss exit, the strategy re-enters on the same old cross. | Only judge a condition when its own bar completes, or latch each event per bar time. |
| H3 | High | 1/2 | `usePaperRunner.ts:45-51`, `lifecycle.ts:85-88,89-93` | Pause, Deactivate all and Edit (from live) stop stepping the run while a position is open. There is then no 15:15 square-off, no stop and no target. Resume moves the cursor to now; Edit marks the run `stopped` with the position still open. | Pause at 14:00 holding 18 RELIANCE → the intraday position is carried overnight. On resume, exits are checked against the next day's prices. Edit from live → the position is never booked and its P&L disappears. | On pause, deactivate or edit, close the position at the quote (as a manual exit), or keep checking exits while paused. |
| H4 | High | 7/1 | `paper.ts:265-270`, `useApp.ts:252-262`, `strategyStore.ts:72-77` | Only scan events are capped at 200. Rejections and session events grow without limit. The whole store is re-serialised every 3 s while any run ticks (the seeded samples are live, so always). A failed write is silently swallowed. | The TCS sample (RSI below 32) logs a `position_open` rejection every 15 minutes while holding; a 1-minute state rule can log about 375 a day. Over weeks this reaches the ~5 MB quota, writes start failing silently, and on reload the user gets stale state with recent runs lost. Unverified at runtime. | Cap the total number of events per run, or archive old ones. Tell the user when a write fails. |
| H5 | High | 5 | `Monitor.tsx:535`, `useApp.ts:713-714`, `Monitor.tsx:518` | The figure labelled "Unrealised profit / loss" is actually all-time realised net P&L plus unrealised P&L. "Long · intraday" is hard-coded, even for shorts or when there's no position. | A strategy with ₹3,000 of closed losses and a flat book shows "−₹3,000 Unrealised" and "Long". | Relabel it "Net P&L (run)" and derive Long/Short/Flat from the position. |
| H6 | High | 4 | `useApp.ts:191,199` | `?stage=app` or `?stage=broker` sets `signedIn: true` without a session and skips the route guard. Combined with C1, that exposes the stored strategies. | Open `/?stage=app` signed out → straight into the app. | Honour `?stage=` only in dev builds, or still run it through `guardRoute`. |
| H7 | High | 5 | `useApp.ts:989-991`, the `allPaused`/`connLost` defaults in `INITIAL` | "Deactivate all" and "Disconnect broker" only live in memory. | Deactivate all, refresh → live strategies trade again. Disconnect, refresh → broker shows connected (the session's broker is unchanged). | Persist both flags, or apply them as real per-strategy `pause` transitions and update the session. |
| M1 | Medium | 5 | `useApp.ts:685-686,1148-1152` | Under "Deactivate all", `running` is false, so the button says "Resume Strategy", but clicking it pauses the strategy (its status is still `live`). | Deactivate all → Monitor → click "Resume" → the strategy becomes paused. | Base the label and the action on the same state. |
| M2 | Medium | 1 | `usePaperRunner.ts:39-56`, `paper.ts:239` | Reopening the tab catches up the whole offline period. Paper runs count days nobody watched, and can complete instantly. Live runs book "fills" timestamped while nothing was running. The catch-up is synchronous inside a state update. | Close the tab Monday 10:00, reopen Thursday → the paper run is already complete. Audit shows live fills for Tuesday. | Decide the policy: either pause runs while the app is closed, or label caught-up events as replayed. |
| M3 | Medium | 3 | `strategyStore.ts:63-65` | Loaded strategies get no shape validation (the `as Partial<Stored>` cast hides this). | `{"version":1,"strategies":[{}]}` → `displayName` reads `s.spec.action` → TypeError on first render (white screen). Reasoned from the code, not run. | Validate each strategy on load and drop invalid ones. |
| M4 | Medium | 3 | `strategyStore.ts:60-66,97-101`, `useApp.ts:252-262` | Corrupt or other-version data reads as `[]`, but `hasStoredStrategies` returns true, so nothing is seeded. The next save then overwrites the stored data with `[]`. | Data written by a future version (`version: 2`) is silently destroyed after 3 s. | Don't write over data you couldn't read; back it up first. |
| M5 | Medium | 7 | `useApp.ts:252-270`, `usePaperRunner.ts` | Two open tabs both run the runner and both write the store; the last write wins. | Edit a strategy in tab A while tab B is open → B overwrites A's edit within 3 s. | Use a `storage` event or a lock so only one tab runs. |
| M6 | Medium | 2 | `paper.ts:40,78` | History is only warm-up + 30 bars, so the engine seeds EMA, RSI, ATR and MACD from a truncated window. The values differ from standard full-history charts, yet the explanations quote exact numbers. | EMA(200) is seeded from the average of a 231-bar window, so the "EMA(200) was ₹X" in the feed won't match a broker chart. | Fetch about 3–5× the period, or say the values are approximate. |
| M7 | Medium | 2 | `feed.ts:115-117`, `paper.ts:36,90` | The engine evaluates daily conditions at 14:30 on the *partial* daily candle, and force-closes any position by 15:15. A "daily" strategy really holds for at most 45 minutes. | A daily cross can appear at 14:30 and vanish by the close; the trade lasts 45 minutes. | Warn about this in validation, or document it in the builder. |
| M8 | Medium | 3 | `strategyValidate.ts:75-83` | The window isn't checked against market hours or the 14:30 daily evaluation, and window day numbers aren't range-checked. | Window 16:00–17:00, or a daily strategy with window 09:20–12:00 → validates, then never trades. | Add errors or warnings for windows that can never trade. |
| M9 | Medium | 3 | `useApp.ts:1085-1088` | The risk input strips the decimal point. | Typing `2500.5` becomes a ₹25,005 risk ceiling, and it passes validation. | Parse decimals, or reject them. |
| M10 | Medium | 2 | `paper.ts:34,179` | Evaluations are always at least 60 s apart, so the 30 s duplicate guard can never fire, despite being advertised in the notifications. | — | Remove it or make it meaningful, and fix the copy. |
| M11 | Medium | 5 | `useApp.ts:1175-1181,621,631,672` | Audit has no Mode column or mode filter; paper and live rows are mixed. The "Broker order ID" column shows `PAPER-`/`SIM-` ids. Exit rows are tagged "Checks OK" although no checks run on exits. The day filter has no year. Quantity is parsed out of the title text with a regex. | You can't filter to live-only rows. "07 Dec" from two different years merge into one filter value. | Add a Mode column and filter, a proper qty field on events, and the year in dates. |
| M12 | Medium | 5 | `mock.ts:73-77` | The notifications are fixtures describing things that don't exist: a daily loss limit, a duplicate rejected after 29 s, "TCS +₹412 executed", a broker-session expiry. | — | Generate notifications from engine events, or label them as samples. |
| M13 | Medium | 5 | `BrokerFlow.tsx:116,389`, `Settings.tsx:410` | False copy: "Orders are placed through your own broker account", "checks… live on every order this platform sends", "fresh 2FA session each trading day". | — | Reword these as simulated or planned. |
| M14 | Medium | 5 | `Monitor.tsx:566`, `useApp.ts:685-686` | There's no market-closed state: the status dot keeps pulsing "Running" and the feed is silent overnight. "Today · 1-minute" actually shows the *last* session. | On a Saturday the monitor says Running, with Friday's chart labelled Today. | Add a "Market closed · opens …" state and date the chart. |
| M15 | Medium | 5 | `useApp.ts:811,813,830,1096-1098`, `Builder.tsx:860`, `mock.ts:31` | Hard-coded values: `XXXX-4471`, `ZR••••4471`, the static IP, the 2FA status, "17 Sep · 09:04 IST". The connection summary uses `brokerPick` (null after the flow), so an Upstox user sees "ZR". The ₹5,00,000 copy is fixed while the % comes from `paperCapital`. Both samples share the Algo-ID `NCT-4471-XG`. | Connect Upstox → Settings shows ZR••••4471. | Derive these from the session or broker state and `spec.paperCapital`. |
| M16 | Medium | 5 | `useApp.ts:736-740,694`, `Monitor.tsx:129` | A draft that kept its paper run shows the paper P&L labelled "Not run yet". The Monitor dropdown labels `paper_complete` as "Draft". | Edit a completed strategy → its card says "Not run yet · +₹1,200". | Make the labels follow the run. |
| M17 | Medium | 2/5 | `usePaperRunner.ts:36` | Disconnecting the broker makes paper runs reject every signal in the compliance check. | The paper report says "every signal was rejected" because of broker state, not the strategy. | Skip the broker check in paper mode, or label these rejections clearly. |
| M18 | Medium | 1 | `useApp.ts:92-99` | `selectedId` and `monitorId` aren't persisted or in the URL. | Viewing a live strategy in the builder, refresh → a different (draft) strategy opens. | Put the id in the hash (for example `#/builder/<id>`). |
| M19 | Medium | 5 | `useApp.ts:539` | The autocomplete's "LTP" is a static reference price. | It shows RELIANCE 2,850 regardless of the feed. | Use `lastPrice()`, or relabel it. |
| M20 | Medium | 5 | `strategy.ts:116` | SELL opens an intraday **short**, but the sentence reads "sell N shares of X", which implies selling shares you hold. | — | Say "short-sell" in the copy. |
| L1 | Low | 6 | `ui.tsx:293`, `src/assets/*`, `public/icons.svg`, `index.css:2`, `package.json` | Dead code and assets: `StatTile`, `hero.png`/`react.svg`/`vite.svg`/`icons.svg`, and Tailwind imported with 0 `className` uses. `removeStrategy`/`duplicateStrategy`/`canRemove`/`tradingDaysBetween` are only used in tests, and the app never calls the repo's `get/create/update/remove`. `DEFAULT_PROPS.startStage` is unused (`useApp.ts:133`). | Removing Tailwind also removes its base-style reset, so check the visuals. | Remove, or wire into a UI. |
| L2 | Low | 6 | `indicators.ts:18-19` vs `market.ts`; `feed.ts:24` vs `paper.ts:42`; `paper.ts:44`, `sizing.ts:33`, `Builder.tsx:932`; `types.ts` vs `strategy.ts` | Duplicated logic: IST and timeframe constants defined twice; three money formatters with different precision; two different types both named `Sizing`. | ₹ amounts display inconsistently. | Share one definition of each. |
| L3 | Low | 2 | `costs.ts:51-55` | Cost components are rounded separately from the total. | The breakdown can differ from the total by paise. | Total the rounded components. |
| L4 | Low | 1 | `conditions.ts:482` | `specHash` is 31-bit. | A collision (about 1 in 2³¹) would let a different spec activate. | Use a longer hash, or compare canonical JSON. |
| L5 | Low | 2 | `paper.ts:147` | Immediate entry only fires on the first evaluation; if rejected, it never retries. Only the model uses this mode; the UI has no way to pick it. | — | Retry until it fills, or document it. |
| L6 | Low | 2 | `sizing.ts:48`, `useApp.ts:1094` | With a hand-edited `stopLossPct: 0` or `paperCapital: 0`, the messages show "Infinity shares" / "Infinity%". | Only reachable by editing the store. | Validate on load (see M3). |
| L7 | Low | 2 | `paper.ts:135-145` | Exits only look at each minute's opening price; a stop breached within a minute and then recovered is missed. | — | Use the bar's high/low, or document it. |
| L8 | Low | 2 | `paper.ts:301` | Max drawdown only counts closed trades. | — | Document it. |
| L9 | Low | 2 | `sizing.ts:86-88` | Losses never reduce paper capital. | — | Track equity. |
| L10 | Low | 2 | `evaluate.ts:23`, `paper.ts:44` | Event text uses `toLocaleString`, so it depends on the environment's locale data. | — | Use a fixed formatter. |
| L11 | Low | 7 | `useApp.ts:551,614-642,718`, `feed.ts:54,89` | The whole app re-renders every second. `auditAll` recomputes every tick (its input changes every tick), as do the sparklines and the intraday `getBars(375)`. The `spec` memo depends on all of `S`, so it never caches. The feed cache is never evicted. | — | Narrow the memo dependencies and add a small LRU cache. |
| L12 | Low | 6 | `PROJECT.md:47,342`, `README.md:6,86` | Stale docs: 157 tests / 432 kB (now 156 / 404 kB), a "(phase 5)" placeholder in the history table, and "Tailwind for new work" although it's unused. The landing-page removal is uncommitted. | — | Update the docs and commit. |
| L13 | Low | 1 | `usePaperRunner.ts:24-28` | Algo-IDs come from `Math.random` with no uniqueness check. | — | Check for existing IDs. |
| L14 | Low | 2 | `market.ts:23-27` | The holiday list is a stub, and its dates are unverified. | — | Use the official NSE calendar. |

### Areas explicitly clean

- **Hash coverage:** `specHash` covers the whole spec (entry mode, conditions, join, window, action, sizing, exits, risk, paper capital) and excludes only the name.
- **Lock enforcement:** No setter writes a locked strategy. Every form edit goes through `editForm` → `formLocked` → `updateSpec`.
- **Rename:** works in every status.
- **Deleting running strategies:** not possible. There's no delete UI, and the model refuses it.
- **Engine purity:** no `Date.now`, `Math.random` or `localStorage` in `src/engine`; `market.ts` only calls `new Date(t)` with an explicit time.
- **Trade math:** slippage direction, short-side P&L sign and stop/target direction, net P&L, win rate, and division-by-zero guards in the report are all correct.
- **Timers:** the runner interval is cleaned up, and StrictMode doesn't advance runs twice.
- **No leftover backtest code:** `stale` is just a reused name for the new "changed since paper run" flag.
- **No sensitive values in storage:** passwords, TOTP codes and client IDs never reach storage, and there are no `console` calls.

## C. Claims vs reality

The landing page is deleted in the working tree. Its claims ("5-year hash-chained audit log", the numbers band) still exist at HEAD in `Landing.tsx` and would be NOT IMPLEMENTED if restored.

| Claim | Where | Status |
|---|---|---|
| "Append-only ledger · hash-chained" | `Audit.tsx:464` | NOT IMPLEMENTED |
| "Every signal… executed or rejected — lands here permanently" | `Audit.tsx:74-75` | NOT IMPLEMENTED (only fills, exits and rejections are logged, and they get deleted, see C4) |
| "100% of signals… written to the permanent audit log before any order leaves this device" | `Builder.tsx:1014-1017` | PARTIAL (events are recorded, but not permanently, scans aren't logged, and no orders exist) |
| "Audit log… can never be deleted" / "retained as required by regulation" | `Settings.tsx:289,497` | NOT IMPLEMENTED |
| "Hard ceiling · cannot be bypassed" | `Builder.tsx:785` | PARTIAL (rejections happen at entry, but realised loss can exceed the ceiling, see C2) |
| "Rejected and logged — not resized silently" | `Builder.tsx:817` | IMPLEMENTED |
| Auto-size explanation | `Builder.tsx:643-646` | IMPLEMENTED |
| Four pre-trade checks (broker, IP, 2FA, Algo-ID) | engine | PARTIAL (the logic is real, but IP and 2FA are always true from a fixture) |
| Algo-ID per live strategy | lifecycle | PARTIAL (the samples share one ID) |
| Square-off: 15:00 entry block, 15:15 forced exit | engine | PARTIAL (skipped for paused or deactivated strategies, see H3) |
| 30 s duplicate guard | engine and notifications | PARTIAL (coded, but can never fire) |
| One open position per strategy, no pyramiding | engine | IMPLEMENTED |
| Paper run of ≥ 3 trading days before activation | lifecycle | PARTIAL (samples bypass it, see C5) |
| "Orders are placed through your own broker account" | `BrokerFlow.tsx:116` | NOT IMPLEMENTED |
| "Compliance checks… live on every order this platform sends" | `BrokerFlow.tsx:389` | PARTIAL (no orders are sent) |
| "Simulated broker page… no real credentials sent" | `BrokerFlow.tsx:352` | IMPLEMENTED |
| "Fresh 2FA session each trading day" | `Settings.tsx:410` | NOT IMPLEMENTED |
| Disconnect: "all active strategies stop immediately" | `Settings.tsx:288` | PARTIAL (in memory only, see H7) |
| Deactivate all: "everything stops… positions left untouched" | `Settings.tsx:474` | PARTIAL (not persisted; paper runs continue; positions aren't squared off) |
| "Unrealised profit / loss" | `Monitor.tsx:535` | NOT ACCURATE (see H5) |
| "Paper run: simulated fills, no orders sent" | `Monitor.tsx:359` | IMPLEMENTED |
| Notifications: daily loss limit, session expiry, executed trades | `mock.ts:73-77` | NOT IMPLEMENTED (fixtures) |

## D. Untested logic

- **`useApp.ts` has no tests at all.** That includes `withSpec`, `ensureSelected`, `openStrategy`, `newDraft`, `seedSamples`, `loadStrategies`, `signOut`, throttled save and pagehide flush, building audit rows and exporting CSV, monitor P&L and position, the strategy cards and the aggregate stats.
- **Auth and routing flags:** `propsFromUrl.ts` and the `?stage=` path through `initialRoute` are untested; this is where the H6 bypass lives.
- **The runner hook itself:** the interval, the clock choice and the broker-down handling inside `usePaperRunner`. `advanceRuns` itself is tested.
- **Engine paths:**
  - Mixed-timeframe evaluation, which is where H2 lives.
  - Compare conditions and converges-with inside the paper engine (they're only tested in the evaluator).
  - VWAP across sessions inside a run.
  - SuperTrend beyond a single flip.
  - Stochastic on a flat range.
- **Fixture feed aggregation:** the partial last 1-hour bar, the partial daily bar, and whether `getQuote` lines up with bar opens.
- **Market calendar:** `nextTradingDay`/`previousTradingDay` across holidays, and `isEvaluationMinute` for 5m/1h.
- **Sizing:** SELL-side sizing and the ATR ratio on daily bars.
- **Store edge cases:** malformed strategy shapes on load (M3) and version-mismatch overwrite (M4).
- **Lifecycle edge cases:** pause, deactivate or edit with an open position (H3); deactivate-all and disconnect flows.
- **Validation:** windows with out-of-range day numbers or outside market hours.
- **Tests that are fragile rather than wrong:** the multi-day fixture test asserts `trades > 0`, which depends on the seed. The replay tests compare the engine to itself, which only proves determinism.

## E. Not verified

- **Runtime magnitudes** for H4 (storage growth and the quota point), M2 (how long catch-up freezes the UI) and L11 (render cost). Running scripts or a browser was outside the allowed commands, so these are reasoned from the code.
- **The C2 loss figure and the M3 crash** are reasoned by hand from the code, not executed.
- **Holiday dates** in `market.ts` and the **cost rates** in `costs.ts` (STT, exchange fees, stamp duty, GST) against current NSE/SEBI schedules.
- **Regulatory claims**, such as whether audit retention or a daily 2FA session is legally required. I only checked whether the code does what the copy says.
- **Behaviour across browsers**, for example `pagehide` reliability, private-mode storage and `structuredClone` support.
- **Visual impact of removing Tailwind's base styles** (L1).
