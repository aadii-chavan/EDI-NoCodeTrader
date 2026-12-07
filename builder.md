# The Strategy Builder

Everything about the Strategy Builder in NoCodeTrader: what the user sees, how each control
behaves, the data model underneath, validation, the plain-English sentence, the simulated
backtest, the draft → live lifecycle, and the current limitations.

*Written 7 Dec 2026 from the code at commit `f477f14` plus the Live Monitor dropdown.*

---

## 1. What it is

The Strategy Builder is the core screen of the app. A user describes one trading rule using
dropdowns and number boxes, without writing code:

> **When** *something happens on a stock* → **do** *buy or sell* → **exit** *at a profit or
> loss* → **never risk more than** *₹X per trade*.

The builder shows the rule back as a sentence, runs a simulated backtest, and lets the user
**activate** it. Activating sends it to the Live Monitor and locks it against edits.

Everything is front-end only: the backtest is a seeded simulation, and nothing is saved to a
server. The entry conditions, however, are stored as **engine-ready JSON** (see §5), designed
to be sent unchanged to a future backend.

**URL:** `#/builder` · **Nav label:** "Strategy Builder" · **Page title:** "Strategy Builder · NoCodeTrader"

---

## 2. Where the code lives

| File | What it holds |
| --- | --- |
| `src/screens/Builder.tsx` | The whole builder UI (presentational only): header, condition cards, steps 2–3, risk ceiling, preview, actions, backtest panel, compliance rail |
| `src/state/useApp.ts` | Builder state (`AppState`) and the view-model: per-condition fields, options, errors and handlers; the preview sentence; backtest view; lifecycle actions |
| `src/state/conditions.ts` | **The condition model**: types, indicator and comparator registries, defaults, compatibility rules, validation, canonical JSON + hash, sentence generator |
| `src/state/condEdit.ts` | Pure editing helpers on a condition *draft*: numeric text handling, picking indicators, comparators, right operand, lines, timeframe, symbols; remembered values |
| `src/state/backtest.ts` | `makeBacktest()`: deterministic simulated backtest |
| `src/state/types.ts` | `CondDraft`, `Backtest`, `BtStat`, `BtTrade`, builder fields of `AppState` |
| `src/data/mock.ts` | Stock list (`SYMS`), weekdays (`DAYS`), sample strategies written in the same condition shape |
| `src/components/ui.tsx` | Shared controls: `TextField`, `SelectField`, `Segmented`, `Toggle`, `Sentence`, `PrimaryBtn`, `LinkBtn`, `StatTile`, `BackLink` |
| `src/state/conditions.test.ts`, `condEdit.test.ts` | Unit tests for the model and editing helpers |

**Pattern:** `Builder.tsx` contains no logic. It renders what `useApp` hands it (`app.conds`,
`app.previewParts`, `app.canActivate`, …) and calls the handlers it's given.

---

## 3. Screen layout (top to bottom)

Two columns on wide screens: the form on the left, a 320 px **compliance rail** on the right
(sticky). Below **1000 px** wide the rail moves underneath the form.

1. **"← All strategies"** back link
2. **Header**: big "Strategy / Builder" title, a status chip (**Draft** grey, or **Activated**
   green) and a state note:
   - Draft: *"Not saved. Nothing runs until you activate it."*
   - Live: *"Live. Fields are locked while the strategy is running."*
3. **Strategy name** field (optional)
4. **Stale-backtest banner** (amber) when the strategy changed after a backtest:
   *"Strategy changed — backtest results may be outdated. Re-run the backtest before activating."*
5. **Step 01 · When this happens** (entry conditions + time window)
6. **Step 02 · Do this** (action)
7. **Step 03 · optional · Exit rules**
8. **Maximum risk per trade** (dark panel)
9. **Plain-language preview · updates live**
10. **Actions**: Run Backtest / Activate Strategy / Edit Strategy / Open Live Monitor →
11. **Backtest results** (once a backtest has run)
12. **Compliance rail** (right column)

---

## 4. Every control, in detail

### 4.1 Strategy name
- Free text, optional. Stored in `names['builder']`.
- Placeholder and fallback: **`<action symbol> strategy`** (e.g. "RELIANCE strategy"), or
  "Untitled strategy" if the action symbol is empty.
- Helper text: blank → *"Leave blank and it will be called "RELIANCE strategy"."*;
  filled → *"Used on the Live Monitor tab and anywhere this strategy is listed."*
- **Renaming does not mark the backtest stale** (it's metadata), and it stays editable even
  while the strategy is live.

### 4.2 Step 01: When this happens

Every strategy enters on its conditions. (An "Enter immediately on activation" mode existed
until 7 Dec 2026 and was removed.) A counter **`n/3`** at the top right shows how many
conditions exist.

#### Condition cards (up to 3)
Each card is labelled **CONDITION 1/2/3**. Cards 2 and 3 have a **Remove** button. Between
cards there's an **AND / OR** switch (default **AND**). **"+ Add another condition"** appears
while there are fewer than 3.

A normal ("rule") card has:

| Field | What it does |
| --- | --- |
| **Stock symbol** | Text box with autocomplete (see below) |
| **Indicator** | The *left operand*: one of 12 indicators (§5.2). Condition 1 also offers **"Compare two stocks"** |
| Indicator params | Small boxes under the indicator (e.g. Period 20; MACD Fast/Slow/Signal), prefilled with defaults |
| **Line** | For multi-line indicators only (MACD, Bollinger Bands, Stochastic) |
| **Comparator** | crosses above/below, is above/below, rises/falls by %, converges with (§5.3). Under it, a hint: *"Event: fires once, on the candle it happens"* or *"State: true for as long as it holds"* |
| **Over … bars** | Look-back, shown only for rises/falls by % |
| **Within … % of price** | Tolerance, shown only for converges with |
| **Compared with** | The *right operand*: **Fixed value**, or any indicator on the same scale as the left one. Percent comparators only allow Fixed value |
| Value box | Shown for Fixed value. Label and unit depend on the left indicator (see below) |
| Right params / Line / **Multiplier ×** | Same as the left side, for an indicator on the right. Multiplier appears for volume-type right operands |
| **Timeframe** | 1 min, 5 min, 15 min, 1 hour, Daily (default) |

**Value box labels** for a Fixed value:

| Left indicator's scale | Label | Prefix / hint | Example |
| --- | --- | --- | --- |
| price (Price) | Price level | ₹ | ₹2,850 |
| price (other, e.g. ATR, SMA) | Level | ₹ | ₹57 |
| percent (RSI, Stochastic) | "RSI level" / "Stochastic level" | hint 0–100 | 30 |
| volume | Volume | hint "shares" | 1,00,000 |
| ratio (MACD) | Value | — | 0 |
| any, with rises/falls by % | Percent move | hint % | 2 |

Price and volume values are shown with Indian digit grouping (`1,00,000`).

**"Compare two stocks"** card (condition 1 only):
- **Stock A** *vs* **Stock B** symbol boxes (both with autocomplete)
- **Relative move over**: *rises by %* (reads "outperforms") or *falls by %* (reads "underperforms")
- **Percent move** (%), **Timeframe**
- Switching into it defaults Stock B to **TCS**, 2%, rises.

**Stock-symbol autocomplete**
- Focusing or typing in a symbol box opens **"Matching instruments · NSE"**.
- Matches if the ticker *starts with* the text or the company name *contains* it
  (case-insensitive). Each row shows ticker, company name and last price (LTP).
- Clicking a row fills the box. Clicking away closes the list (150 ms delay so a click on a
  row still lands). No match shows *"No instrument matches that search."*
- Available stocks (from `mock.ts`): RELIANCE ₹2,850 · TCS ₹4,120 · INFY ₹1,585 ·
  HDFC BANK ₹1,690 · ICICI BANK ₹1,245 · WIPRO ₹498.
- Any non-empty text is accepted. A symbol that isn't in the list gets a reference price of ₹1,000.
- Changing **condition 1's** symbol also overwrites the **action symbol** in Step 02.

**Adding a condition** creates *RSI(14) is below 32 on the daily chart* for condition 1's
stock, joined with AND.

#### Time window (under the conditions)
- Toggle **"Only run during specific times"** (off by default): *"Outside this window the
  strategy stays dormant."*
- When on: **Start** (default 09:20) and **End** (15:10) time pickers, and **Days** buttons
  Mon–Fri (all on by default).

### 4.3 Step 02: Do this
- **Order side**: BUY (default) / SELL.
- **Stock symbol · auto-filled from condition**: free text, follows condition 1's symbol
  until edited directly (and is overwritten again if condition 1's symbol changes).
- **Position size**:
  - **Auto-size** (default) explains: quantity is computed at signal time from the stock's
    14-day realised volatility, capped so one trade can never risk more than the maximum.
  - **Fixed quantity** shows a **Quantity (shares)** box (default 25).

### 4.4 Step 03 · optional: Exit rules
- **"+ Add exit rule"** / **"– Hide exit rules"** shows or hides the panel (hidden by default).
- Two cards, each with an on/off toggle (both on by default):
  - **Take profit at** `4` %. Off: *"No profit target — the position runs until your exit
    condition or square-off."*
  - **Stop loss at** `2` %. Off: *"No stop order. Your per-trade maximum still applies at entry."*
- Exit rules only count (and only appear in the sentence) while the panel is **shown**.

### 4.5 Maximum risk per trade
- Dark panel tagged **"Hard ceiling · cannot be bypassed"**.
- A big **₹ amount** input (default **₹5,000**). Non-digits are stripped; empty means 0.
- *"Every order is pre-checked against this number. If a computed position would exceed it,
  the signal is rejected and logged — not resized silently, not queued for later."*
- **Quick select**: ₹1,000 · ₹2,500 · ₹5,000 · ₹10,000 · ₹25,000.
- Note: *"At ₹5,000 per trade, a full stop-out costs roughly 1.0% of a ₹5,00,000 account."*
  (The ₹5,00,000 account size is fixed in code.)

### 4.6 Plain-language preview
The whole strategy as one sentence, updated on every keystroke. User-chosen values appear as
**pills** (turn off with `?pills=0`). Examples:

> When `RELIANCE` `price` crosses above `₹2,850` on the daily chart, `buy` `a volatility-adjusted
> quantity` of `RELIANCE`, risking no more than `₹5,000` on the trade.

> When `RELIANCE` `RSI(14)` is below `30` and `EMA(20)` crosses above its `EMA(50)` on the daily
> chart between `09:20–15:10` on Mon, Tue, Wed, Thu, Fri, `sell` `25 shares` of `RELIANCE`,
> risking no more than `₹10,000` on the trade. Exit at `+4% profit` or `−2% loss`.

Full rules in §7.

### 4.7 Actions
| Button | Shown when | Does |
| --- | --- | --- |
| **Run Backtest** | Draft | Runs `makeBacktest`. Disabled while any condition has an error, with *"Fix the highlighted condition fields to run a backtest."* |
| **Activate Strategy** | Draft, a backtest exists, and it isn't stale | Goes live (§9) |
| **Edit Strategy** | Live | Back to draft so fields unlock |
| **Open Live Monitor →** | Live | Opens `#/monitor` on this strategy |

### 4.8 Backtest results
- Eyebrow **"Simulated"**, title **"Backtest results"**, and a range switch:
  **1 month · 3 months (default) · 6 months · 1 year**. Switching range re-runs immediately.
- **5 stat tiles**: Total trades · Win rate · Net P&L (green/red) · Avg profit / trade ·
  Max drawdown. Each has a large faint "ghost" digit behind it (`?ghost=0` hides it).
- **Simulated equity curve** (SVG) with the **largest losing trade** marked by a red dot.
- **Recent simulated trades**: 5 rows, e.g. *"12 Sep · Bought RELIANCE on trigger · closed for +₹1,500"*.
- Disclaimer: results are simulated, not real trades, no guarantee of future performance.

### 4.9 Compliance rail (right column)
- **"Compliance · read only"**, *"Managed by your broker. Not editable here."*
  - Broker account **ZR••••4471** · Static IP whitelist **49.36.•••.112 · verified** ·
    Two-factor authentication **Active · TOTP** · Algo-ID **"issued on activation"**
    (grey dot), or **NCT-4471-XG** (green) once live.
- A **"100%"** card: *"of signals — executed or rejected — are written to the permanent audit
  log before any order leaves this device."* with a **View audit log** link (`#/audit`).

---

## 5. The condition model (`conditions.ts`)

### 5.1 Types (all plain JSON)

```ts
type Operand =
  | { kind: 'indicator'; indicator: IndicatorId; params: Record<string, number>;
      line?: string; multiplier?: number }
  | { kind: 'value'; value: number }

type Condition = {            // a "rule": left  comparator  right
  kind: 'rule'; symbol: string; timeframe: Timeframe
  left: Operand; comparator: Comparator; right: Operand
  lookback?: number           // rises_by_pct / falls_by_pct only
  tolerancePct?: number       // converges_with only
}

type CompareCondition = {     // "Compare two stocks"
  kind: 'compare'; symbol: string; symbol2: string
  comparator: 'rises_by_pct' | 'falls_by_pct'; pct: number; timeframe: Timeframe
}

type StrategyCondition = Condition | CompareCondition
type Join = 'AND' | 'OR'      // joins[k] sits between condition k and k+1
type Timeframe = '1m' | '5m' | '15m' | '1h' | '1D'
```

No Dates, functions or NaN, so a strategy's conditions can be sent to a backend as-is.
`normalizeExtras()` makes sure the JSON only carries `lookback` / `tolerancePct` when the
comparator actually uses them.

Example (the WIPRO sample strategy):

```json
[
  { "kind": "rule", "symbol": "WIPRO", "timeframe": "1m",
    "left":  { "kind": "indicator", "indicator": "volume", "params": {} },
    "comparator": "crosses_above",
    "right": { "kind": "indicator", "indicator": "avg_volume", "params": { "period": 20 }, "multiplier": 2 } },
  { "kind": "rule", "symbol": "WIPRO", "timeframe": "1m",
    "left":  { "kind": "indicator", "indicator": "price", "params": {} },
    "comparator": "is_above",
    "right": { "kind": "indicator", "indicator": "vwap", "params": {} } }
]
```
with `joins: ["AND"]`.

### 5.2 Indicator registry (`INDICATORS`)

Each indicator has a **value kind** (its unit). Only indicators of the same kind can be compared.

| Id | Picker label | Params (default, range) | Lines | Value kind | Timeframes |
| --- | --- | --- | --- | --- | --- |
| `price` | Price | — | — | price | all |
| `volume` | Volume | — | — | volume | all |
| `avg_volume` | Average volume | Period (20, 2–200) | — | volume | all |
| `sma` | SMA | Period (20, 2–500) | — | price | all |
| `ema` | EMA | Period (20, 2–500) | — | price | all |
| `rsi` | RSI | Period (14, 2–100) | — | percent | all |
| `macd` | MACD | Fast (12, 2–100), Slow (26, 3–200), Signal (9, 2–100) | MACD line, signal line, histogram | ratio | all |
| `bbands` | Bollinger Bands | Period (20, 2–200), Std dev (2, 0.5–5, decimals) | upper, middle, lower | price | all |
| `supertrend` | SuperTrend | Period (10, 2–100), Multiplier (3, 0.5–10, decimals) | — | price | all |
| `vwap` | VWAP | — | — | price | **intraday only** (1m–1h) |
| `atr` | ATR | Period (14, 2–100) | — | price | all |
| `stoch` | Stochastic | %K (14, 2–100), %D (3, 1–50), Smooth (3, 1–50) | %K, %D | percent | all |

All params are whole numbers except Bollinger *Std dev* and SuperTrend *Multiplier*.
VWAP explains itself on Daily: *"VWAP resets every session, so it only works on intraday
charts (1 min to 1 hour)."*

Adding an indicator is one entry in this table. The picker, param boxes, validation and
sentence all read from the registry.

### 5.3 Comparator registry (`COMPARATORS`)

| Id | Label | Type | Extra field | Right side must be |
| --- | --- | --- | --- | --- |
| `crosses_above` | crosses above | **event** (fires once, on the flip candle) | — | value or same-scale indicator |
| `crosses_below` | crosses below | event | — | value or same-scale indicator |
| `is_above` | is above | **state** (true while it holds) | — | value or same-scale indicator |
| `is_below` | is below | state | — | value or same-scale indicator |
| `rises_by_pct` | rises by % | state | `lookback` bars (default 1, 1–500) | a fixed % (0.01–100) |
| `falls_by_pct` | falls by % | state | `lookback` bars | a fixed % |
| `converges_with` | converges with | state | `tolerancePct` (default 0.5, 0.01–10) | an indicator; **price-scale left side only** |

### 5.4 Smart defaults (`defaultRule`)
Picking a left indicator gives a working rule straight away:

| Left indicator | Default rule |
| --- | --- |
| Price | crosses above **EMA(20)** |
| Volume | crosses above **2× average volume(20)** |
| Average volume | is above **1,00,000** |
| SMA(20) | crosses above **SMA(50)** |
| EMA(20) | crosses above **EMA(50)** |
| RSI(14) | is below **30** |
| MACD line | crosses above **MACD signal line** |
| lower Bollinger Band | crosses above **price** |
| SuperTrend / VWAP | crosses below **price** |
| ATR(14) | is above **2% of the stock's price** |
| Stochastic %K | crosses above **20** |

The builder starts with **RELIANCE price crosses above ₹2,850 on the daily chart**.

---

## 6. Editing behaviour (`condEdit.ts`)

Each card is a **draft**:

```ts
type CondDraft = {
  cond: StrategyCondition          // the engine-ready JSON
  text: Record<string, string>     // raw text of number boxes, keyed by path ('left.period', 'right.value', 'lookback', …)
  saved: Record<string, Rule>      // last rule per left indicator
  savedCompare?: CompareCondition  // last "Compare two stocks" setup
}
```

- **Half-typed numbers never reach the model.** Typing stores the raw text. `cond` only
  updates once the text parses as a number (`parseNum` ignores `,` spaces `₹` `%` `×`).
  Blank shows *"Required."*; junk shows *"Enter a number."*
- **Remembered values.** Switching the left indicator saves the current rule under the old
  indicator. Switching back restores it instead of the default. The same goes for Compare
  two stocks.
- **Changing comparator** adapts the right side:
  - to rises/falls by % → right becomes a fixed **2%** (kept if it already was a %)
  - from a % comparator back → the indicator's default right side
  - to converges with → right becomes an indicator (the default partner, else EMA(50))
- **Picking the same indicator on both sides** uses a distinct partner (EMA(20) vs EMA(50)),
  not an identical copy.
- **Volume on the right** gets a multiplier box (2× for Average volume, 1× for Volume).
- **Fixed value** fills a sensible level: the default rule's value, else the stock price
  (price scale), 50 (percent), 1,00,000 (volume) or 0.
- Raw text for inputs that no longer exist is dropped when the structure changes.
- **Removing** condition *i* removes the join before it, so the remaining AND/OR stay
  correct. Condition 1 can't be removed.
- **Any edit to conditions, side, size, exits, risk or time window marks an
  existing backtest stale.** Renaming does not.

---

## 7. Validation (`validateCondition` + `draftIssues`)

Errors appear in red under the field they belong to, and **Run Backtest** is disabled until
every condition is clean.

| Rule | Message |
| --- | --- |
| Symbol empty | Pick a stock symbol. |
| Param missing / not whole / out of range | "Period is required." / "… must be a whole number." / "… must be between 2 and 500." |
| MACD slow ≤ fast | Slow period must be longer than fast. |
| Multi-line indicator without a line | Pick a line. |
| Multiplier outside 0.1–100 | Multiplier must be between 0.1 and 100. |
| Indicator not allowed on timeframe | VWAP's hint, or "X is not available on this timeframe." |
| Comparator not allowed for left side | "converges with" only works on price-scale indicators. |
| % comparator with an indicator on the right | A percent move needs a fixed percentage. |
| % outside 0.01–100 / lookback outside 1–500 | Range messages |
| converges with + fixed value | Converges with needs an indicator to converge with. |
| Tolerance outside 0.01–10 | Range message |
| Right indicator on a different scale | "RSI is on a different scale from Price." |
| Both sides identical | Both sides are identical, so this never changes. |
| Percent-scale level outside 0–100 | Level must be between 0 and 100. |
| Negative price/volume level | Level cannot be negative. |
| Compare: second stock empty / same as first | Pick a second stock. / Pick two different stocks. |
| Compare: % outside 0.01–100 | Range message |

**Not validated** (see §11): action symbol, fixed quantity, take-profit / stop-loss %, risk
amount (0 allowed), and the time window (start after end, or no days selected).

---

## 8. The sentence generator

Built from the model in `conditions.ts` (`conditionsSentence`, `conditionParts`,
`indicatorLabel`) plus the rest of the strategy in `useApp.ts` (`previewParts`).

- **Indicator labels:** `EMA(20)`, `RSI(14)`, `MACD(12, 26, 9) signal line`,
  `lower Bollinger Band(20, 2)` (Bollinger puts the line first), `price`.
- **Values** use the left side's unit: `₹2,850` for price scale, plain numbers otherwise.
- **Right-side indicators** read "crosses above its EMA(50)". Multipliers read "2× its average volume(20)".
- **Percent moves:** "rises by 2% over 1 bar" / "over 5 bars".
- **Converges with:** "… converges with its EMA(50) (within 0.5%)".
- **Compare two stocks:** "RELIANCE outperforms TCS by 2%" / "underperforms".
- **Joins** are lower-case: "… and …", "… or …".
- A **symbol repeated** from the previous condition isn't said again.
- **Timeframe:** if every condition uses the same one, it's said once at the end ("on the daily
  chart"); otherwise each condition names its own.
- Then: time window (if on) → action (buy/sell, "a volatility-adjusted quantity" or "N
  shares", symbol) → "risking no more than ₹X on the trade" → exits (if the panel is open and
  at least one is on).

The same generator writes the sample strategies' sentences on the Strategies page, and the
Live Monitor shows the builder's sentence.

---

## 9. Lifecycle: draft → backtest → live

```
 Draft ──Run Backtest──▶ Draft + results ──Activate──▶ Live (locked)
   ▲          ▲                │ any edit                 │
   │          └── re-run ◀── stale ◀──┘                   │
   └────────────────────── Edit Strategy ◀────────────────┘
```

- **Run Backtest** stores `bt` and clears `stale`.
- **Any edit** sets `stale` (only if a backtest exists). The amber banner appears and
  **Activate is hidden** until you re-run.
- **Activate Strategy** sets `status: 'live'`, assigns Algo-ID **NCT-4471-XG**, and selects
  this strategy in the Live Monitor.
- **While live**, every input, select, toggle, segmented control, day button, AND/OR switch
  and risk preset is **disabled**, and edit handlers ignore changes. (The name field and the
  show/hide exit-rules button stay usable.)
- **Edit Strategy** returns to draft (Algo-ID and results are kept). Changing anything
  then makes the backtest stale again.

**In the rest of the app**
- **Live Monitor**: the builder's strategy is always the first entry in the strategy dropdown.
  It's shown as *Draft* until activated, with the builder's sentence, the trigger from
  condition 1, and a sample position (18 shares @ ₹2,851.40). "Edit strategy" there returns
  to the builder.
- **Strategies page**: "New strategy" opens the builder. A *draft* sample card also opens the
  builder, but it shows the builder's own strategy (see §11).
- **Settings → Deactivate all** pauses the builder's strategy in the monitor too.

---

## 10. The simulated backtest (`backtest.ts`)

No market data is evaluated. `makeBacktest(range, state)` produces a **deterministic** fake
history:

- **Seed** = `months × 977 + risk + hash(conditions, joins)`. The hash is a 31-bit FNV-1a of the **canonical** (key-sorted) JSON, so the same
  rule always gives the same picture and any condition change gives a different one.
- **Number of trades** = `max(8, round(months × 7 + random × 5))`.
- **Win probability** per trade = 52–67 % (so the reported win rate varies around that, e.g. 43 %).
- **Each trade**: a win earns `risk × (0.28–0.83)`, a loss costs `risk × (0.22–0.72)`.
- From that: equity curve (640×190 SVG), net P&L, average per trade, max drawdown (peak to
  trough), and the index of the worst single trade (red dot).
- **Recent trades**: 5 fixed dates (12 Sep, 10 Sep, 06 Sep, 03 Sep, 29 Aug); the 2nd and 5th
  are losses. Amounts scale with risk, the verb follows side ("Bought" / "Sold"), and the
  symbol follows the action symbol.
- A risk of 0 is treated as ₹5,000.

---

## 11. Known limitations and quirks

**By design (prototype scope)**
- Only **one** builder strategy exists. It's kept in memory and **lost on refresh**. Nothing
  is saved to `localStorage` or a server.
- **"New strategy" doesn't create a new strategy.** It opens the same single builder
  strategy without resetting it.
- **Sample strategies can't be edited.** Clicking the *ICICI Band Reversion* draft opens the
  builder with the builder's own rule, not ICICI's conditions.
- **The backtest is a simulation**, not an evaluation of the rule against price history.
- Only 6 stocks in the autocomplete. Free-typed symbols are accepted, priced at ₹1,000.
- How AND / OR combine when mixed (e.g. A and B or C) isn't defined; the sentence just
  reads left to right.

**Quirks worth fixing**
- The backtest seed ignores **side, sizing, exit rules and the time window**. Changing them
  marks the backtest stale, but re-running gives identical numbers.
- **Switching the backtest range** while the backtest is stale refreshes the results but
  keeps the stale flag, so Activate stays hidden until *Run Backtest* is pressed.
- The range switch also re-runs without checking whether the conditions are valid.
- **Exit rules only apply while their panel is shown.** Hiding the panel silently removes
  take-profit / stop-loss from the strategy.
- **No validation** on fixed quantity, take-profit / stop-loss %, action symbol, risk amount
  (₹0 allowed) or the time window (start after end, no days).
- The compliance rail always shows **ZR••••4471** (Zerodha), even if another broker was
  connected. Settings shows the right prefix.
- A new condition always starts on the **Daily** timeframe rather than copying condition 1's.
- The risk-percentage note assumes a fixed ₹5,00,000 account.
- Algo-ID is always NCT-4471-XG, and the Live Monitor position for the builder's strategy is fixed.

---

## 12. Tests

`npm test` (Vitest), 80 tests across the app. The builder-related ones:

- **`conditions.test.ts`**: documented defaults per indicator; smart default rules;
  validation (ranges, whole numbers, missing params/lines, MACD slow > fast, VWAP on Daily,
  symbol required, percent moves, converges with, scale mismatch, identical sides, 0–100
  levels, compare conditions, number parsing); sentences (value formatting, lines and
  multipliers, per-condition timeframes, repeated symbols, compare wording); sample
  strategies are valid, survive a JSON round trip, and generate their sentences.
- **`condEdit.test.ts`**: smart defaults when the left side changes, remembered rules,
  blank input kept out of the model, out-of-range params, right side adapting for percent
  and converge comparators, distinct partner when both sides use the same indicator,
  stale text dropped, VWAP flagged until an intraday timeframe is picked, compare-mode round trip.

There are no UI/component tests for `Builder.tsx` itself.

---

## 13. Suggested next steps for the builder

1. **Persist strategies** (localStorage first, then a backend) and support many strategies:
   real "New strategy", and opening sample/draft strategies in the builder.
2. **Real backtest**: run the `StrategyCondition` JSON against historical OHLC data, and
   include side, sizing, exits and the time window.
3. **Validate the rest of the form**: quantity, TP/SL %, risk > 0, time window, action symbol.
4. Keep exit rules when the panel is collapsed (or make collapse = "no exit rules" explicit).
5. Define AND/OR precedence (or group conditions) and show it in the sentence.
6. Fix the range-switch / stale interaction and the hard-coded broker prefix in the rail.
7. Component tests for the builder (React Testing Library) and an e2e flow (Playwright).
