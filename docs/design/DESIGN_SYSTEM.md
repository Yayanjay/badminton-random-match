# CourtMatch (Badminton Random Match): Design System & Screen Specs (v2.1)

**Ticket:** `ZAY-27` · **Stack:** `shadcn-svelte` (Svelte 5 + Tailwind CSS + Bits UI + Lucide Icons) · **License:** MIT, free forever
**Architecture Spec:** [`../ARCHITECTURE.md`](../ARCHITECTURE.md) · **Theme CSS:** [`shadcn-theme.css`](./shadcn-theme.css) · **Visual Preview:** [`preview.html`](./preview.html)

> Free open-source MIT software. Zero monetization, zero paywalls, zero telemetry, zero user accounts. Never render HTTP status codes (`401`, `429`, `503`), internal pipeline jargon, fake HUD chrome, or emoji icons in production UI.

---

## 1. UI/UX Foundations & Anti-Slop Discipline

Every screen is built around **courtside ergonomics** (360–430px one-handed use under bright indoor GOR lighting) using five non-negotiable principles:

1. **Color Hierarchy & Committed World (Daylight Tournament Court):**
   - **60% Neutral Surfaces:** Airy feather-white canvas (`--background` `#F5F7FB`), crisp pure-white court cards (`--card` `#FFFFFF` with `1px` `--border`), and cool-tinted recessed wells (`--muted` `#EAEFF7` for segmented tracks, table headers, and waiting benches).
   - **30% Ink & Typographic Contrast:** Hierarchy is driven by sporty deep-navy ink weight and lightness (`--foreground` `#0F172A` vs glare-safe `--muted-foreground` `#475569`, `7.58:1`) rather than loud rainbow blocks.
   - **10% Playful Tournament Accents:** Vibrant **Court Cobalt** (`--primary` `#2563EB`) anchors primary CTAs, active navigation, winning match scores, and the Host-mode top bar (paired with a `#B8E635` **Shuttle Volt** live indicator dot). Semantic alerts use full `1px` borders and soft desaturated tints (Mint Emerald, Warm Tangerine, Crisp Coral)—never one-sided bars on rounded boxes.
2. **Signature Move — Court-Line Match Card:**
   - Each match card mirrors a badminton court from above: Team A (left service box) and Team B (right service box) separated by a `54px` center **Net** column showing `vs` or vertical flip-scoreboard digits (`21` / `17`). Winning players and scores highlight in Court Cobalt (`--primary`).
3. **Visual & Typographic Hierarchy:**
   - **Font Family:** Self-hosted `Plus Jakarta Sans` (`@fontsource-variable/plus-jakarta-sans`) with `tabular-nums` globally—never unexamined system defaults.
   - **No Uppercase Kickers:** Use natural sentence-case section headings (`Rincian`, `Pembayaran`), never eyebrow kickers above display numbers.
   - **Single Elevation:** Cards use `1px solid var(--border)` with zero shadow; floating bottom sheets use soft shadow with zero border.
3. **Gestalt Principles & Spatial Rhythm:**
   - **Proximity:** Tight internal spacing (`4–8px`) within a team or row, `12px` between cards, `24px` between distinct sections.
   - **Law of Common Region:** Group related rows inside a single `Card` with `1px` `divide-y` hairlines. Never nest bordered cards inside cards.
   - **Figure-Ground:** Modals and bottom drawers isolate focus with a `rgba(15, 23, 42, 0.42)` scrim.
4. **Fitts's Law & Hick's Law:**
   - **One screen = one job.** Split setup into 3 sequential steps; keep mid-session roster changes and score entry in focused `Drawer`/`Dialog` overlays.
   - **Thumb-zone priority:** Place primary session controls and `BottomNav` at the bottom. Override compact desktop shadcn defaults (`Button` 36px, `Switch` 24px) to enforce **≥44×44px** tap targets with **≥8px** gaps.
5. **Zero AI Slop:**
   - All icons use **`lucide-svelte`** (`20px`, `stroke-width: 1.75`, with `aria-label` on icon-only buttons). Never use Unicode emojis (`🔒`, `🏆`, `👥`, `🏸`, `⚠`) as UI chrome.
   - Maximum 1–2 meaningful status badges per card. No decorative gradients, rainbow borders, or fake sync/match pills.

---

## 2. Tokens & Tailwind Configuration

All CSS variables live in [`shadcn-theme.css`](./shadcn-theme.css) (Zinc base, Light Mode v1 for bright GOR visibility).

### 2.1 Color Hierarchy Tokens

| Layer / Role | Token | Hex / Value | Contrast & Usage Rule |
| :--- | :--- | :--- | :--- |
| **Canvas (60%)** | `--background` | `#F5F7FB` | Feather-white daylight app shell background |
| **Elevated Card** | `--card` | `#FFFFFF` | `1px solid hsl(var(--border))` (border-only elevation) |
| **Recessed Well** | `--muted` | `#EAEFF7` | Segmented tracks, table headers, bench area |
| **Hairline / Border** | `--border` / `--input` | `#DCE3EE` / `#C5D0E0` | Court-line hairlines, `divide-y` rows, glare-safe inputs |
| **Primary Ink** | `--foreground` | `#0F172A` | 17.85:1 on white; titles, names, scores |
| **Secondary Ink** | `--muted-foreground` | `#475569` | 7.58:1 on white (glare-safe for indoor GOR) |
| **Court Cobalt (10%)** | `--primary` | `#2563EB` | Primary CTA, Host header, active nav, winning score (`5.17:1` with white) |
| **Selection Tint** | `--primary-soft` / `--primary-border` | `#EFF6FF` / `#BFDBFE` | Swap selection highlight (`8.01:1` ink `#1E40AF`) |
| **Success Tint** | `--success-soft` / `--success-border` | `#ECFDF5` / `#A7F3D0` | Paid check, positive diff (`7.29:1` ink `#065F46`) |
| **Warning Tint** | `--warning-soft` / `--warning-border` | `#FFF7ED` / `#FED7AA` | Gender-fallback notice (`6.88:1` ink `#9A3412`, full `1px` border) |
| **Destructive** | `--destructive` / `--danger-soft` | `#DC2626` / `#FEF2F2` | Unpaid text, errors, delete confirms (`7.60:1` ink `#991B1B`) |

### 2.2 Read-Only vs. Host-Unlocked Mode Signal

| Surface / Element | Read-Only (Public Visitor) | Host Unlocked |
| :--- | :--- | :--- |
| **Top Bar** | `bg-card` + `border-b border-border` (calm feather white) | `bg-primary text-primary-foreground` (committed Court Cobalt) |
| **Lock Pill (`Button`)** | `variant="outline"` · `Lock` icon + `Read only` | Translucent pill + `#B8E635` Shuttle Volt dot + `Host` |
| **Edit Controls** | **Not rendered** in DOM (never shown disabled) | Rendered in bottom action bar & card footers |

### 2.3 Typography, Spacing, Radii & Touch Targets

- **Font Stack:** Self-hosted `"Plus Jakarta Sans"` (`@fontsource-variable/plus-jakarta-sans`) with `-apple-system, BlinkMacSystemFont, sans-serif` fallback.
- **Tabular Numerals:** `font-variant-numeric: tabular-nums` globally on `body` for scores, ranks, and IDR currency.

| Role | Size / Line / Weight | Usage |
| :--- | :--- | :--- |
| `score-display` | `40px / 42px / 800` | Court score digits (readable from sidelines) |
| `h1` | `24px / 30px / 700` | Screen title (`tracking-tight`) |
| `h2` | `18px / 24px / 600` | Top bar title, `CardTitle`, `Drawer` title |
| `player-name` | `18px / 24px / 600` | Court card player names |
| `body` | `16px / 24px / 400` | Default text & **all inputs** (`≥16px` prevents iOS auto-zoom) |
| `label` | `14px / 20px / 500` | Field labels, secondary buttons, table cells |
| `caption` | `12px / 16px / 500` | Badges, helper hints (never for primary data) |

- **Spacing (4px grid):** Page horizontal padding `16px` (`360px`) / `20px` (`≥400px`). Card padding `16px`. Inter-card gap `12px`. Section gap `24px`.
- **Radii (`--radius: 0.5rem`):** `6px` buttons/inputs/segmented items · `12px` cards/drawers · `9999px` badges/status pills.
- **Touch Targets (Hard Floor):** Every interactive target **≥44×44px** (`min-h-11 min-w-11`), primary CTAs `h-12` (`48px`), score steppers `56×56px`, swap player rows `min-h-14` (`56px`), minimum `8px` gap between adjacent targets.
- **Responsive Breakpoints:** Designed at `360px`, verified `390px / 430px`. At `≥768px`, container `max-w-2xl mx-auto` and Live Courts switches to a 2-column grid.

---

## 3. Navigation & shadcn-svelte Component Architecture

### 3.1 Top Bar (Single, Sticky `h-14` / `56px`)
```text
+--------------------------------------------------+
| [<-] Screen Title        [ID | EN]  [Lock Pill]  |
+--------------------------------------------------+
```
- **Left:** App/session title (`h2`) or back button (`ArrowLeft`, `44×44px`) on drill-down routes.
- **Locale Toggle:** `ToggleGroup` (`ID` | `EN`, each `min-w-[44px] h-11`), persisted in `localStorage` (`brm_locale`), defaults from `navigator.language`.
- **Lock Pill:** `44px` height button. Read-only tap opens Host PIN modal; Host tap opens `AlertDialog` ("Lock host mode?") → `POST /api/auth/lock`.

### 3.2 Custom `BottomNav` Component (5 Top-Level Tabs)
Because `shadcn-svelte` has no built-in bottom navigation bar, implement `src/web/lib/components/BottomNav.svelte` styled identically to shadcn (`fixed bottom-0 inset-x-0 z-30 bg-background/95 backdrop-blur border-t border-border pb-[env(safe-area-inset-bottom)]`):
- **5 Equal Tabs (`h-16` / `64px`):**
  1. **Live** (`LayoutGrid`) — `/`
  2. **Ranking** (`Trophy`) — `/ranking`
  3. **Players** (`Users`) — `/players` (Roster & Session Setup)
  4. **History** (`Clock`) — `/history`
  5. **More** (`MoreHorizontal`) — `/more`
- **Active State:** `2px` top cobalt bar (`border-t-2 border-primary`), `text-primary font-semibold`, icon `stroke-width: 2.25`. Inactive: `text-muted-foreground`.
- **Visibility Rule:** Shown **only** on the 5 top-level tab routes. Hidden inside `Dialog`, `Drawer`, `AlertDialog`, score entry, and drill-down routes (`/history/:id`, `/cost/:sessionId`, `/backup`).

### 3.3 shadcn-svelte Component Mapping

Install only required primitives (`npx shadcn-svelte@latest add button card badge alert dialog alert-dialog drawer switch input label textarea select toggle-group tabs radio-group table sonner skeleton separator`):

| UI Element | shadcn-svelte Component | Courtside Override / Rule |
| :--- | :--- | :--- |
| **Buttons** | `Button` (`default`, `outline`, `destructive`, `ghost`) | `h-12` (`48px`) standard/primary; `size-11` (`44px`) icon buttons |
| **Segmented Controls** | `ToggleGroup` (`type="single"`) or `Tabs` | Recessed `bg-muted p-1 rounded-lg`, active item `bg-card shadow-xs`, `min-h-[44px]` |
| **Cards & Lists** | `Card` + `divide-y divide-border` | Zero nested cards; rows `min-h-14` (`56px`) |
| **Badges** | `Badge` (add `success`, `warning`, `destructive`, `secondary` variants) | Pill `h-7 px-2.5 text-xs font-medium` + Lucide icon `12px` |
| **Banners / Errors** | `Alert` (`default` + warning classes, `destructive`) | `border-l-4` directional bar, `role="status"` |
| **Overlays** | `Drawer` (mobile `<480px`), `Dialog` (`≥480px`), `AlertDialog` (confirms) | Score entry, Manage players, Add player always use `Drawer` on mobile |
| **Toggles** | `Switch` + `Label` | Full `min-h-12` tappable row (`48px`), `Switch` hit target padded to `44px` |
| **Inputs & Pickers** | `Input`, `Textarea`, `Select`, `RadioGroup` | `h-12 text-base` (`16px`), `border-input` |
| **Overflow Menus** | `ActionMenu` (`MoreVertical`, `position: fixed`, `z-[70]`) | Use whenever ≥2 secondary/row actions exist; `min-h-[44px]` items, `shadow-lg`, `1px` divider before destructive items, auto-flip upward |
| **Leaderboards** | `Table` | `tabular-nums` right-aligned numbers; hide `GP` `<380px` (tap row to expand) |
| **Toasts & Loading** | `Sonner` (`svelte-sonner`), `Skeleton` | Bottom-center above `BottomNav`; `aria-live="polite"` |

### 3.4 Status Badges (Vector Icon + Label, Never Color Alone)

| State | EN / ID | Variant | Lucide Icon (`12px`) |
| :--- | :--- | :--- | :--- |
| Active | Active / Aktif | `success` | `CircleDot` |
| Resting | Resting / Istirahat | `warning` | `Pause` |
| Left | Left / Keluar | `secondary` (+ `line-through` name) | `X` |
| Paid | Paid / Lunas | `success` | `Check` |
| Unpaid | Unpaid / Belum bayar | `destructive` | `Circle` |
| Exempt | Exempt / Bebas biaya | `secondary` | `Minus` |
| Match Pending / Done | Not played / Final | `secondary` / `success` | `Clock` / `Check` |

---

## 4. Screen Specifications

Legend: **[P]** Public Read-Only · **[H]** Host-Only.

### 4.1 Public Read-Only Live View & Host PIN Modal

- **Live View [P]:**
  - **Tier 1:** Court cards with player names (`18px/600`) and live score digits (`40px/800`).
  - **Tier 2:** Session title (`h1`), metadata line (`Doubles · Mixed · 2 courts · Round 3`), and `Bench` recessed well (`bg-muted rounded-lg p-3`).
  - **Tier 3:** Footer caption `"Updates every 5 seconds"`.
  - **Client-side Player Highlight:** Tapping any player name highlights all instances of that player across courts/bench with `--select-soft` (read-only convenience, no accounts).
- **Host PIN Modal (`Dialog` ≥480px / `Drawer` <480px):**
  - Clean PIN dot display + 3×4 phone numpad (`1–9`, `Cancel`, `0`, `Confirm`) with optional `"Use letters"` keyboard toggle. Primary `"Unlock"` disabled until `≥4` chars.
  - **States:**
    - `Idle` → empty PIN.
    - `Checking` → button disabled with spinner + `"Checking…"`.
    - `Invalid PIN` → inline `Alert destructive` `"Wrong PIN. Try again."`, clears input, retains focus.
    - `Rate Limited` → replaces input with `Alert destructive`: `"Too many tries. Try again in {minutes} min."`.
    - `Host PIN Not Set` → warning `Alert`, no input: `"Host mode is not set up on this server yet."` + `"Close"`.
    - `Network Error` → `Alert` + `"Try again"`.

### 4.2 Club Roster Manager & 3-Step Session Setup

Sub-navigation under **Players** tab via `Tabs` (`Roster` | `New session`). Public visitors see Roster read-only and an empty state on `New session`.

- **A. Club Roster Manager [P read / H edit]:**
  - **Club Selector Bar (`flex items-center gap-2`):** Full-width `Select` (`min-w-0 flex-1`, never truncated by 3 inline buttons) paired with a single `48×48px` button on the right:
    - **[H] with ≥1 club:** `ActionMenu` (`MoreVertical`, `variant="outline"`) containing: `Share leaderboard` (`Share2`), `Edit club` (`Pencil`), `1px` divider, and `New club` (`Plus`).
    - **[P] Read-only with club:** Direct `48×48px` `Share2` icon button (never wrap a single action in a 3-dot menu).
    - **[H] Empty (0 clubs):** Direct `+ New club` button for 1-tap onboarding.
  - **Search & Archive Row:** `Input` (`h-12 flex-1`) + single `Archive` filter toggle (`44×44px`).
  - **Roster List (`Card` + `divide-y`):** `64px` rows showing Name (`16px/600`), Gender + 5-dot skill meter, and **[H]** a single `44×44px` ghost `MoreVertical` (`ActionMenu`) trigger on the right containing: `Edit` (`Pencil`), `Archive` / `Unarchive` (`Archive`), `1px` divider, and `Delete` (`Trash2`, `text-destructive hover:bg-danger-soft`, opens `AlertDialog`). Never render 3 inline icons per row.
  - **[H]** Sticky bottom `"Add player"` `Button` → opens `Drawer`: Name (`1–60`), Gender `ToggleGroup` (`Man` | `Woman` | `Not set`), Skill 1–5 chips (`1–2 Beginner`, `3 Intermediate`, `4–5 Advanced`), plus `"Paste many names"` bulk textarea.
- **B. Session Setup [H] (3-Step Progressive Disclosure, Hick's Law):**
  - Progress indicator: plain text `"Step {n} of 3"` (no decorative progress bars).
  - **Step 1 — Who plays?** Selectable `Card` list (`56px` rows with `44px` checkbox), `"Select all"` / `"Clear"`, sticky counter (`12 selected · 3 courts possible`), `"Add guest"` button. Inline validation: Doubles ≥4, Singles ≥2.
  - **Step 2 — Rules:**
    - Format `ToggleGroup` (`Doubles` | `Singles`).
    - Gender Rule `ToggleGroup` (`Any` | `Mixed` | `Men's` | `Women's`) + helper `"Not enough of one gender? We'll still make a court and warn you."`.
    - Courts stepper (`1–6`, `56×56px` `−` / `+` buttons) + usable courts helper.
    - `Card` (`divide-y`) with `Switch` rows: `Balance skill levels`, `Avoid repeat partners & opponents`, `Fair bench rotation`.
    - Schedule Mode `RadioGroup` (`64px` cards, 4 options):
      1. `Round by round` (`round_by_round`, `perCourtQueue: false`) — `"Make each round when ready."`
      2. `Court queue` (`round_by_round`, `perCourtQueue: true`) — `"Each court advances on its own as soon as it finishes."` **2+ courts guard:** When `courtCount === 1`, disable this card (`opacity-50 pointer-events-none aria-disabled="true"`) with muted inline helper `"Available for 2+ courts"` / `"Khusus 2+ lapangan"`. If selected at `2+` courts and the Host steps `courtCount` down to `1`, auto-revert cleanly to `Round by round`.
      3. `Full schedule` (`full_schedule`, shows `Rounds` stepper `1–20`)
      4. `Americano` (`americano`, locks `Avoid repeats` + `Fair bench` ON with `Lock` icon + `"Required for Americano"`).
    - Target Points `ToggleGroup` (`21` | `30` | `Custom`; relabels to `"Total points per match"` in Americano).
  - **Step 3 — Review & Start:** Read-only summary `Card` (tap row to jump back; shows `Court queue` when enabled), editable `Session title` (`Club + Date`), primary `"Generate first round"` `Button` (or `"Start session"` when `Court queue` is selected).

### 4.3 Live Courts Screen

Top-to-bottom order: Top Bar → Session Header → `GENDER_FALLBACK` Alert (when active) → Court Cards (`1` col mobile, `2` col `≥768px`) → Bench Well → Host Action Bar (`pending` / `in_progress`) → `BottomNav`.

- **Court Card (`Card` — Compact Horizontal Court Split):**
  - `CardHeader` (`h-10 px-3.5 border-b`): `Court {n}` left, quiet status text (`Not started` / `Final` / `Open court`) right — no pill spam.
  - **3-Column Court Grid (`grid-template-columns: 1fr 44px 1fr`):**
    - **Left (`Team A`):** 2 player cells (`min-h-[44px]`, `15px/600`) separated by `1px` hairline.
    - **Center Net (`44px`):** Recessed `bg-background` vertical divider showing `"vs"` (or `21:17` when scored).
    - **Right (`Team B`):** 2 right-aligned player cells (`min-h-[44px]`, `15px/600`).
  - **Host Footer (`pending` or `in_progress`):** `"Enter score"` / `"Edit score"` `Button variant="outline"`.
- **Gender-Fallback Banner (`Alert`):** Non-dismissible while active, `border-l-[3px] border-warning bg-warning-soft text-warning-foreground`. Lists affected courts concisely.
- **2-Tap Player Swap [H, `pending` round only]:**
  - **Tap 1:** Selected cell gets `bg-muted ring-2 ring-foreground inset` + `Check` icon. Top banner appears: `"Swapping {name} — tap another player"` + `"Cancel"`. No dashed wireframe borders on other players.
  - **Tap 2:** Calls swap endpoint, shows `Sonner` toast `"Swapped {a} ⇄ {b}"`, and updates any fallback notice live.
- **Pre-Start Reshuffle [H]:** `"Reshuffle"` (`Shuffle` icon, `outline`). If manual swaps exist, confirms via `AlertDialog` first.
- **Host Action Bar (sticky above `BottomNav`):**
  - `pending`: `[ Reshuffle (outline) ]` + `[ Start round (primary) ]`.
  - `in_progress`: `[ Manage players (outline) ]` + `[ Next round (primary) ]` (warns if unscored courts remain).
- **Mid-Session Manage Players (`Drawer` [H]):** Search + `Tabs` (`All` | `Active` | `Resting` | `Left`), `64px` rows with `ToggleGroup` (`Active` | `Rest` | `Leave`; `Leave` triggers inline `AlertDialog` confirm). Footer `"Add late player"` switches drawer view to club picker or `"New guest"`. Note: `"Applies from the next round"` (plus `"Rebuild this round now"` if current round is `pending`).
- **Fast Score Entry (`Drawer` [H], `≤3` taps):**
  - Side-by-side Team A & Team B score panels (`44px` `score-display` digits) with `56×52px` `−` / `+` steppers and quick-set preset pills (`11, 15, 19, 21, 30`).
  - Americano auto-calculates `Team B = targetScore - Team A` (editable, with `"Allow different total"` toggle).
  - Inline validation: Standard blocks ties (`"Scores can't be tied."`). Sticky `"Save score"` primary button + `"Clear score"` ghost button with confirm when editing.

#### 4.3.1 Per-Court Queue Mode (`perCourtQueue === true`)

When a session uses **Court queue** (`2+` courts), each court runs an independent lifecycle (`Not started` → `Playing` → `Final` → `Next match`) so finishing Court 1 never blocks or collides with Court 2.

- **Screen Structure (375px mobile, top-to-bottom):**
  1. **Top Bar** (`bg-primary` Host / `bg-card` Read-Only)
  2. **Session Header:** Title + compact subtitle (`Court queue · Doubles · 2 courts`). **Omit** the global round-strip and global `"Next round"` bar.
  3. **`GENDER_FALLBACK` Alert** (rendered only when active on a court).
  4. **Independent Court Cards** (`1` col mobile, `2` col `≥768px`, `12px` gap).
  5. **Real-Time Waiting (Bench) Recessed Well** (`bg-muted rounded-xl p-3.5`).
  6. **Collapsible Completed Matches Accordion** (collapsed by default so live courts stay uncluttered).
  7. **Sticky Host Session Bar** (above `BottomNav`, Host-only): `[ Manage players ]` (`outline`, `h-12`) + `[ End session ]` (`outline` destructive tint, `h-12`, opens `AlertDialog` confirm).
  8. **`BottomNav`** (`5` tabs).

- **Independent Court Card Anatomy (`Card`, `1px solid border-border`, border-only elevation):**
  ```text
  +--------------------------------------------------+
  | Court 1 · Match #3                  ● Playing    |  <- h-11, border-b
  +------------------------+------+------------------+
  | Raka                   |      |            Budi  |
  |------------------------|  vs  |------------------|  <- 3-col Court-Line Grid
  | Andi                   |      |            Dery  |
  +------------------------+------+------------------+
  | [               Enter score                  ]   |  <- Host footer (>=44px)
  +--------------------------------------------------+
  ```
  - **Card Header (`h-11 px-3.5 border-b`):** Left: `Court {n} · Match #{m}` (`14px/600 tabular-nums`). Right: single quiet status indicator (no pill spam):
    - `Not started` (`pending`): `text-muted-foreground`
    - `Playing` (`in_progress`): `6px` `bg-primary` dot + `text-primary font-semibold`
    - `Final` (`completed`): `Check` (`12px`) + `text-success-foreground font-semibold`
  - **3 Independent Host Footer States (`px-3.5 py-2.5 border-t border-border`):**
    1. **`Not started` (`pending`):**
       - 2-tap player swap is active **only** for players on this `pending` court and the **Waiting** bench. While swap mode is active, players on other `in_progress` courts appear visually locked (`opacity-60 pointer-events-none` with a quiet `Lock` `12px` icon in that court's header) so Host cannot tap a busy court by mistake.
       - 2-col footer (`grid-cols-2 gap-2`): `[ Reshuffle ]` (`variant="outline"`, `h-11`, `Shuffle` icon) + `[ Start ]` (`variant="default"`, `h-11`, `Play` icon).
    2. **`Playing` (`in_progress`):**
       - Swap disabled for this court; tapping a player does not enter swap mode.
       - Full-width footer: `[ Enter score ]` (`variant="default"`, `h-11`) → opens the Fast Score Entry `Drawer`.
    3. **`Final` (`completed`):**
       - Center Net column shows saved score (`21 / 17`) with winning team names and score highlighted in Court Cobalt (`--primary`).
       - **Zero-bench subtle hint (`freeBench.length === 0`):** Render a non-blocking `12px` muted caption directly above the footer buttons: `"0 waiting · will remix these 4 players"` (or `2` for Singles). `[ Next match ]` remains **enabled**.
       - **Insufficient free players (`freePool < required`):** Render a quiet warning caption (`text-xs text-warning-foreground`): `"Wait for another court to finish"` (and surface a clear toast if tapped).
       - 2-col footer (`grid-cols-2 gap-2`): `[ Edit score ]` (`variant="outline"`, `h-11`) + `[ Next match ]` (`variant="default"`, `h-11`, trailing `ArrowRight` `16px`) — 1-tap manual trigger so Host can catch score typos before advancing.
  - **Read-Only Player View (`!app.isHost`):** Renders all independent Court Cards (`Court {n} · Match #{m}`, live status, scores, winner highlight), the live **Waiting** bench, and the **Completed matches** accordion — with zero Host footer buttons or sticky Host session bar in the DOM.

- **Real-Time Waiting (Bench) Well:**
  - Lists every `active` session player not currently assigned to an uncompleted (`pending` or `in_progress`) court, including late joiners added via **Manage players** immediately.
  - Header: `Waiting ({n})`. Empty state: `"Everyone is playing"`.
  - When Host is swapping a player from a `pending` court, each waiting chip (`min-h-[44px] bg-card border border-border rounded-lg`) is a direct tap-2 swap target.
  - Inside **Manage players** (`Drawer`), the helper note adapts to `"Applies on each court's next match."`.

- **Collapsible Completed Matches Accordion (`Card` below Waiting bench):**
  - Collapsed by default (`min-h-[48px]` trigger: `"Completed matches ({n})"` + `ChevronDown`) to keep live courts scannable.
  - Expanded rows (`divide-y`, `min-h-[56px]`) show `Court {n} · Match #{m}`, `Team A  21–17  Team B` (`tabular-nums`, winner in `text-primary`), newest first. Host can tap a row to edit a past score if needed.

### 4.4 Live Session Leaderboard **[P]**

- `Tabs` switch: `This session` | `All-time`.
- `Card` wrapping `Table` (`52px` rows, `tabular-nums`, right-aligned numbers):
  - **Standard:** `#`, `Player`, `W`, `L`, `GP` (hidden `<380px`, tap row to expand), `+/-` (`+` emerald / `−` red with explicit sign).
  - **Americano:** `#`, `Player`, `Pts`, `+/-`, `W` + info caption `"Americano: every point counts."`.
- Plain tabular rank numerals (`1`, `2`, `3` — no circle badges or emoji medals).

### 4.5 Past Session Archive & All-Time Leaderboard **[P]**

- `Tabs`: `Sessions` | `All-time ranking`.
- Sticky filter row (`44px` chips): Club `Select` (`All clubs`) + Format `ToggleGroup` (`All` | `Doubles` | `Singles`) + `"Reset"` link.
- **Sessions `Card`:** `72px` rows with title, metadata (`14 Dec 2026 · Doubles · Mixed · 12 players`), mode `Badge`, optional `Paid 9/12` `Badge` (only if expense exists), and `ChevronRight`. `"Load more"` button (`20/page`).
- **Session Detail (drill-down, no `BottomNav`):** Summary `Card`, Leaderboard `Table`, Rounds accordion (for `perCourtQueue` sessions, renders a **Matches** list labeled `Court {n} · Match #{m}` with an optional compact `All courts | Court 1 | Court 2…` filter strip so players can scan chronologically or by court), `"Cost split"` link, and **[H]** `"Delete session"` (`destructive` + `AlertDialog`).
- **All-Time Ranking:** Same `Table` + `Sessions` column. Footnotes: `"Americano sessions count wins and point diff."` and `"Only players linked to the club roster are counted."`.

### 4.6 Court & Shuttlecock Cost Splitter (Drill-Down, No `BottomNav`)

- **Summary `Card` (sticky top):** `40px` Total (`Rp 330.000`), `"11 paying · Each Rp 30.000"`, `"Collected Rp 120.000 · Remaining Rp 210.000"`, rounding note `"Rounded up to the nearest Rp 500."`.
- **Costs `Card` ([H] editable / [P] read-only):** Currency `Select` (default `IDR`), Court fee (`inputmode="numeric"`), Shuttlecock mode `ToggleGroup` (`By piece` | `By tube`), Quantity stepper, Unit price, Extras, Notes (`200` chars).
- **Participants `Card` (`64px` rows):** Player name, calculated share (`tabular-nums`), **[H]** `Exempt` `Switch` (`44px` hit row), and tappable `Paid` / `Unpaid` `Badge` button (`44px` hit area).
- **Sticky Bottom CTA:** `"Copy summary"` (`Copy` icon, `48px` primary `Button`) → `Sonner` toast `"Copied"` (with selectable `<textarea readonly>` `Drawer` fallback if clipboard fails).

### 4.7 More, Data Backup & About

- **More Tab:** Single `Card` (`divide-y`, `56px` rows): Language (`ID | EN`), Cost splitter, Backup & restore (`Lock` icon if locked), About & license.
- **Backup & Restore [H] (drill-down):**
  - **Export `Card`:** `"Download backup"` → `brm-backup-YYYY-MM-DD.json`. Privacy helper: `"Keep this file private. It has your players' names."`.
  - **Import `Card`:** File picker (`max 5 MB`, `.json`). States: `Validating` → `Valid preview` (shows counts + warning `Alert` `"This replaces everything on this server."`) → `AlertDialog` confirm → `Importing` → `Success` (`"Backup restored. {n} sessions loaded."`). Errors (`invalid`, `413` size, `400` broken refs) explicitly reassure: `"Nothing was changed."`.
- **About `Card` [P]:** MIT License statement (`"Free and open source under the MIT License. No ads, no accounts, no tracking."`), Source code, MIT License, and Report an issue links.

---

## 5. Bilingual UI Copy Glossary (`id.json` / `en.json`)

Keep keys flat and dotted. Use `{placeholders}` and `Intl.DateTimeFormat` / `Intl.NumberFormat` (never concatenate translated fragments).

### 5.1 Global & Navigation
| Key | EN | ID |
| :--- | :--- | :--- |
| `app.name` | Badminton Random Match | Badminton Random Match |
| `nav.live` | Live | Live |
| `nav.ranking` | Ranking | Peringkat |
| `nav.players` | Players | Pemain |
| `nav.history` | History | Riwayat |
| `nav.more` | More | Lainnya |
| `lang.toggle` | Language | Bahasa |
| `lock.readonly` | Read only | Lihat saja |
| `lock.host` | Host | Host |
| `lock.lock_confirm` | Lock host mode? | Kunci mode host? |
| `common.cancel` | Cancel | Batal |
| `common.save` | Save | Simpan |
| `common.close` | Close | Tutup |
| `common.back` | Back | Kembali |
| `common.confirm` | Confirm | Konfirmasi |
| `common.delete` | Delete | Hapus |
| `common.edit` | Edit | Ubah |
| `common.retry` | Try again | Coba lagi |
| `common.load_more` | Load more | Muat lagi |
| `common.reset` | Reset | Atur ulang |
| `common.search` | Search | Cari |
| `common.copied` | Copied | Tersalin |
| `common.saved` | Saved | Tersimpan |
| `common.optional` | optional | opsional |
| `common.updates_every` | Updates every 5 seconds | Diperbarui setiap 5 detik |
| `net.stale` | Connection lost. Showing last update {time}. | Koneksi terputus. Menampilkan data terakhir {time}. |

### 5.2 Host Unlock & Auth
| Key | EN | ID |
| :--- | :--- | :--- |
| `auth.title` | Host mode | Mode host |
| `auth.body` | Enter the host PIN to edit this session. Players can always watch without a PIN. | Masukkan PIN host untuk mengubah sesi. Pemain tetap bisa melihat tanpa PIN. |
| `auth.pin_label` | Host PIN | PIN host |
| `auth.unlock` | Unlock | Buka kunci |
| `auth.checking` | Checking… | Memeriksa… |
| `auth.on` | Host mode on | Mode host aktif |
| `auth.invalid` | Wrong PIN. Try again. | PIN salah. Coba lagi. |
| `auth.rate_limited` | Too many tries. Try again in {minutes} min. | Terlalu banyak percobaan. Coba lagi dalam {minutes} menit. |
| `auth.not_configured` | Host mode is not set up. Ask the admin to set HOST_PIN on the server (4+ characters). | Mode host belum diatur. Minta admin mengisi HOST_PIN di server (minimal 4 karakter). |
| `auth.expired` | Session expired, enter PIN again. | Sesi habis, masukkan PIN lagi. |
| `auth.network` | Can't reach the server. Check your connection. | Tidak bisa terhubung ke server. Periksa koneksi. |
| `auth.show` / `auth.hide` | Show / Hide | Tampilkan / Sembunyikan |

### 5.3 Roster & Session Setup
| Key | EN | ID |
| :--- | :--- | :--- |
| `roster.title` | Roster | Daftar pemain |
| `roster.add` | Add player | Tambah pemain |
| `roster.bulk` | Paste many names | Tempel banyak nama |
| `roster.name` | Name | Nama |
| `roster.gender` | Gender | Gender |
| `gender.M` | Man | Pria |
| `gender.F` | Woman | Wanita |
| `gender.none` | Not set | Tidak diisi |
| `roster.skill` | Skill level | Level kemampuan |
| `skill.1_2` | Beginner | Pemula |
| `skill.3` | Intermediate | Menengah |
| `skill.4_5` | Advanced | Mahir |
| `roster.archive` | Archive | Arsipkan |
| `roster.archived` | Archived | Diarsipkan |
| `roster.empty` | No players yet. Add your first player. | Belum ada pemain. Tambahkan pemain pertama. |
| `setup.new` | New session | Sesi baru |
| `setup.step` | Step {n} of {total} | Langkah {n} dari {total} |
| `setup.who` | Who plays? | Siapa yang main? |
| `setup.rules` | Rules | Aturan |
| `setup.review` | Review & start | Tinjau & mulai |
| `setup.select_all` | Select all | Pilih semua |
| `setup.clear` | Clear | Kosongkan |
| `setup.guest` | Add guest | Tambah tamu |
| `setup.selected` | {n} selected | {n} dipilih |
| `setup.format` | Format | Format |
| `format.doubles` | Doubles | Ganda |
| `format.singles` | Singles | Tunggal |
| `rule.any` | Any | Bebas |
| `rule.mixed` | Mixed | Campuran |
| `rule.mens` | Men's | Putra |
| `rule.womens` | Women's | Putri |
| `setup.gender_rule` | Gender rule | Aturan gender |
| `setup.gender_help` | Not enough of one gender? We'll still make a court and warn you. | Kurang salah satu gender? Lapangan tetap dibuat dan kamu diberi peringatan. |
| `setup.courts` | Courts | Lapangan |
| `setup.courts_used` | With {n} players, {c} courts will be used. | Dengan {n} pemain, {c} lapangan dipakai. |
| `setup.skill_balance` | Balance skill levels | Seimbangkan level |
| `setup.avoid_repeats` | Avoid repeat partners & opponents | Hindari partner & lawan yang sama |
| `setup.fair_bench` | Fair bench rotation | Giliran istirahat adil |
| `setup.required_americano` | Required for Americano | Wajib untuk Americano |
| `mode.round` | Round by round | Ronde bertahap |
| `mode.round_desc` | Make each round when ready. | Buat tiap ronde saat siap. |
| `mode.court_queue` | Court queue | Antrean lapangan |
| `mode.court_queue_desc` | Each court advances on its own when finished. | Tiap lapangan lanjut sendiri begitu selesai. |
| `mode.court_queue_disabled` | Available for 2+ courts | Khusus 2+ lapangan |
| `mode.full` | Full schedule | Jadwal penuh |
| `mode.full_desc` | Make all rounds now. | Buat semua ronde sekarang. |
| `mode.americano` | Americano | Americano |
| `mode.americano_desc` | Rotating partners, points add up. | Partner bergantian, poin dijumlahkan. |
| `setup.rounds` | Rounds | Jumlah ronde |
| `setup.target` | Target points | Target poin |
| `setup.target_custom` | Custom | Kustom |
| `setup.target_americano` | Total points per match | Total poin per pertandingan |
| `setup.session_title` | Session name | Nama sesi |
| `setup.generate` | Generate first round | Buat ronde pertama |
| `err.insufficient` | Not enough active players: need {required}, have {active}. | Pemain aktif kurang: butuh {required}, tersedia {active}. |

### 5.4 Live Courts, Manage Players & Scoring
| Key | EN | ID |
| :--- | :--- | :--- |
| `live.round` | Round {n} | Ronde {n} |
| `live.round_of` | Round {n} of {total} | Ronde {n} dari {total} |
| `live.court` | Court {n} | Lapangan {n} |
| `live.team_a` / `live.team_b` | Team A / Team B | Tim A / Tim B |
| `live.vs` | vs | vs |
| `live.bench` | Waiting | Menunggu |
| `live.bench_empty` | Everyone is playing | Semua pemain sedang main |
| `live.no_session` | No session in progress | Belum ada sesi berlangsung |
| `live.status_pending` | Not started | Belum mulai |
| `live.status_playing` | Playing | Berlangsung |
| `live.status_done` | Done | Selesai |
| `live.reshuffle` | Reshuffle | Acak ulang |
| `live.reshuffle_confirm` | Reshuffling will undo your manual swaps. Continue? | Acak ulang akan membatalkan tukar manual. Lanjutkan? |
| `live.reshuffled` | Shuffled | Diacak ulang |
| `live.start` | Start round | Mulai ronde |
| `live.start_match` | Start | Mulai |
| `live.next` | Next round | Ronde berikutnya |
| `live.next_match` | Next match | Match berikutnya |
| `live.match_num` | Match #{n} | Match #{n} |
| `live.zero_bench_hint` | 0 waiting · will remix these {n} players | 0 menunggu · acak ulang {n} pemain ini |
| `live.wait_court_hint` | Wait for another court to finish | Tunggu lapangan lain selesai |
| `live.swap_locked_court` | Playing — locked | Sedang main — terkunci |
| `live.completed_matches` | Completed matches ({n}) | Match selesai ({n}) |
| `live.end_session` | End session | Akhiri sesi |
| `live.end_session_confirm` | End this session? Completed scores are kept in History. | Akhiri sesi ini? Skor yang sudah selesai tetap tersimpan di Riwayat. |
| `live.need_scores` | Enter all scores first | Isi semua skor dulu |
| `live.swap_hint` | Tap a player, then another to swap. | Ketuk satu pemain, lalu pemain lain untuk menukar. |
| `live.swapping` | Swapping {name}… | Menukar {name}… |
| `live.swapped` | Swapped {a} ⇄ {b} | Ditukar {a} ⇄ {b} |
| `live.round_started` | Round already started. Swap is closed. | Ronde sudah dimulai. Tukar pemain ditutup. |
| `live.enter_score` | Enter score | Isi skor |
| `live.edit_score` | Edit score | Ubah skor |
| `live.manage` | Manage players | Kelola pemain |
| `live.cost` | Cost | Biaya |
| `warnings.gender_fallback_title` | Gender rule relaxed | Aturan gender dilonggarkan |
| `warnings.gender_fallback_mixed` | Not enough men/women to fill {courts} as Mixed. It uses an open pairing. | Pemain putra/putri tidak cukup untuk {courts} sebagai Campuran. Memakai pasangan bebas. |
| `warnings.gender_fallback_mens` | Not enough men to fill {courts} as Men's. It uses an open pairing. | Pemain putra tidak cukup untuk {courts} sebagai Putra. Memakai pasangan bebas. |
| `warnings.gender_fallback_womens` | Not enough women to fill {courts} as Women's. It uses an open pairing. | Pemain putri tidak cukup untuk {courts} sebagai Putri. Memakai pasangan bebas. |
| `warnings.open_court` | Open court | Lapangan bebas gender |
| `players.title` | Players | Pemain |
| `status.active` | Active | Aktif |
| `status.resting` | Resting | Istirahat |
| `status.left` | Left | Keluar |
| `players.all` | All | Semua |
| `players.rest` | Rest | Istirahat |
| `players.leave` | Leave | Keluar |
| `players.leave_confirm` | Mark {name} as left? Past scores stay. | Tandai {name} keluar? Skor lama tetap tersimpan. |
| `players.mark_left` | Mark left | Tandai keluar |
| `players.add_late` | Add late player | Tambah pemain telat |
| `players.late_info` | Joins the next round, plays soon. | Ikut di ronde berikutnya, langsung main. |
| `players.applies_next` | Applies from the next round. | Berlaku mulai ronde berikutnya. |
| `players.applies_next_match` | Applies on each court's next match. | Berlaku di match berikutnya tiap lapangan. |
| `players.rebuild` | Rebuild this round now | Susun ulang ronde ini sekarang |
| `players.new_guest` | New guest | Tamu baru |
| `score.title` | Score | Skor |
| `score.save` | Save score | Simpan skor |
| `score.saved` | Score saved | Skor tersimpan |
| `score.clear` | Clear score | Hapus skor |
| `score.no_tie` | Scores can't be tied. | Skor tidak boleh seri. |
| `score.must_sum` | Scores must add up to {total}. | Skor harus berjumlah {total}. |
| `score.allow_override` | Allow different total | Izinkan total berbeda |

### 5.5 Leaderboards, History, Cost Splitter & Backup
| Key | EN | ID |
| :--- | :--- | :--- |
| `lb.this_session` | This session | Sesi ini |
| `lb.all_time` | All-time | Sepanjang masa |
| `lb.rank` | # | # |
| `lb.player` | Player | Pemain |
| `lb.wins` / `lb.losses` | Wins / Losses | Menang / Kalah |
| `lb.played` / `lb.diff` | Played / Diff | Main / Selisih |
| `lb.points` / `lb.sessions` | Total points / Sessions | Total poin / Sesi |
| `lb.americano_note` | Americano: every point counts. | Americano: setiap poin dihitung. |
| `lb.empty` | No finished matches yet. | Belum ada pertandingan selesai. |
| `lb.alltime_note` | Americano sessions count wins and point diff. | Sesi Americano dihitung dari menang dan selisih poin. |
| `lb.alltime_linked` | Only players linked to the club roster are counted. | Hanya pemain yang terhubung ke daftar klub yang dihitung. |
| `hist.sessions` / `hist.ranking` | Sessions / All-time ranking | Sesi / Peringkat total |
| `hist.all_clubs` / `hist.all` | All clubs / All | Semua klub / Semua |
| `hist.empty` | No past sessions yet. | Belum ada riwayat sesi. |
| `hist.rounds` | Rounds | Ronde |
| `hist.matches` | Matches | Pertandingan |
| `hist.all_courts` | All courts | Semua lapangan |
| `hist.delete` | Delete session | Hapus sesi |
| `hist.delete_confirm` | Delete this session and all its scores? This can't be undone. | Hapus sesi ini beserta semua skornya? Tidak bisa dibatalkan. |
| `cost.title` | Cost split | Patungan biaya |
| `cost.currency` | Currency | Mata uang |
| `cost.court_fee` | Court fee | Sewa lapangan |
| `cost.shuttle` | Shuttlecocks | Shuttlecock |
| `cost.by_piece` / `cost.by_tube` | By piece / By tube | Per biji / Per tabung |
| `cost.qty_piece` / `cost.qty_tube` | Shuttlecocks used / Tubes used | Shuttlecock terpakai / Tabung terpakai |
| `cost.price_piece` / `cost.price_tube` | Price per shuttlecock / Price per tube | Harga per biji / Harga per tabung |
| `cost.extras` | Extras (drinks, parking…) | Lainnya (minum, parkir…) |
| `cost.notes` | Notes | Catatan |
| `cost.total` / `cost.each` | Total / Each | Total / Per orang |
| `cost.paying` | {n} paying | {n} orang membayar |
| `cost.collected` / `cost.remaining` | Collected / Remaining | Terkumpul / Sisa |
| `cost.round_note` | Rounded up to the nearest {unit}. | Dibulatkan ke atas per {unit}. |
| `cost.exempt` | Exempt | Bebas biaya |
| `cost.paid` / `cost.unpaid` | Paid / Unpaid | Lunas / Belum bayar |
| `cost.copy` | Copy summary | Salin ringkasan |
| `cost.copy_fallback` | Select and copy the text below. | Pilih dan salin teks di bawah. |
| `cost.empty` | No costs added yet. | Belum ada biaya. |
| `cost.add` | Add costs | Tambah biaya |
| `more.backup` / `more.about` | Backup & restore / About & license | Cadangan & pulihkan / Tentang & lisensi |
| `backup.intro` | Save all clubs, sessions, scores and costs in one JSON file. Use it to move between Cloudflare and your own server. | Simpan semua klub, sesi, skor, dan biaya dalam satu file JSON. Dipakai untuk pindah antara Cloudflare dan server sendiri. |
| `backup.export` / `backup.exported` | Download backup / Backup downloaded | Unduh cadangan / Cadangan diunduh |
| `backup.private` | Keep this file private. It has your players' names. | Simpan file ini baik-baik. Isinya nama pemain. |
| `backup.import` | Choose backup file | Pilih file cadangan |
| `backup.limit` | Max 5 MB. Replaces all current data. | Maks 5 MB. Menggantikan semua data saat ini. |
| `backup.checking` | Checking file… | Memeriksa file… |
| `backup.replace_warn` | This replaces everything on this server. | Ini menggantikan semua data di server ini. |
| `backup.replace` | Replace all data | Ganti semua data |
| `backup.replace_confirm` | Replace all data? This can't be undone. | Ganti semua data? Tidak bisa dibatalkan. |
| `backup.importing` | Importing… | Mengimpor… |
| `backup.done` | Backup restored. {n} sessions loaded. | Cadangan dipulihkan. {n} sesi dimuat. |
| `backup.err_invalid` | This file isn't a valid backup (version 1). | File ini bukan cadangan yang valid (versi 1). |
| `backup.err_size` | File is larger than 5 MB. | Ukuran file lebih dari 5 MB. |
| `backup.err_refs` | The file has broken references. Nothing was changed. | File berisi referensi rusak. Tidak ada data yang diubah. |
| `about.license` | Free and open source under the MIT License. No ads, no accounts, no tracking. | Gratis dan open source dengan Lisensi MIT. Tanpa iklan, tanpa akun, tanpa pelacakan. |
| `about.source` / `about.mit` / `about.report` | Source code / MIT License / Report an issue | Kode sumber / Lisensi MIT / Laporkan masalah |

### 5.6 Server Error Codes → User Copy
| API Error Code | EN | ID |
| :--- | :--- | :--- |
| `INVALID_PIN` | Wrong PIN. Try again. | PIN salah. Coba lagi. |
| `UNAUTHORIZED` | Session expired, enter PIN again. | Sesi habis, masukkan PIN lagi. |
| Rate limited | Too many tries. Try again in {minutes} min. | Terlalu banyak percobaan. Coba lagi dalam {minutes} menit. |
| `HOST_PIN_NOT_CONFIGURED` | Host mode is not set up on this server. | Mode host belum diatur di server ini. |
| `INSUFFICIENT_PLAYERS` | Not enough active players: need {required}, have {active}. | Pemain aktif kurang: butuh {required}, tersedia {active}. |
| `ROUND_ALREADY_STARTED` | Round already started. Swap is closed. | Ronde sudah dimulai. Tukar pemain ditutup. |
| Payload too large | File is larger than 5 MB. | Ukuran file lebih dari 5 MB. |
| Generic / unknown | Something went wrong. Try again. | Terjadi kesalahan. Coba lagi. |


---

## 6. Per-Session Player Social Share Card (`ZAY-51` — Strava-Style 9:16 Story & WA Status Recap)

A **100% client-side, zero-PIN** personal session recap card generator accessible to all players (Read-Only & Host) from `RankingPage.svelte` ("This session" tab) and `HistoryDetailPage.svelte`. Aligned 1:1 with `docs/ARCHITECTURE.md` Section 12 (`src/shared/recap/types.ts`) and the approved explorations in `docs/design/share-card-explorations.html`.

### 6.1 Design Direction & Locked Scope
- **Strictly `9:16` Full-Screen (`1080 × 1920`):** Built exclusively for Instagram Stories and WhatsApp Status (no `4:5` Feed mode). Safe zones (`0–210px` top, `1700–1920px` bottom) keep OS bars, IG profile headers, and reply inputs clear of content.
- **2 Background Modes (`RecapBackgroundMode`):**
  - **`poster`:** Full-bleed styled `1080 × 1920` poster ready to post directly.
  - **`overlay`:** True alpha-transparent `1080 × 1920` PNG (`rgba(0,0,0,0)` via `ctx.clearRect`) designed to drop cleanly onto a player's court selfie or GOR photo in IG Story / WA Status, keeping the central photo area open.
- **4 Distinct Editorial/Sports Styles (`RecapStyleId`):**
  1. **`noir_volt` (Noir Volt — Hitam Hijau Neon):** Carbon `#06080B` + acid volt `#CCFF00` + corner reticles + giant asymmetric Win Rate / Americano Pts + real **match momentum score bars** (`21–15`, `18–21`, `22–20`).
  2. **`blaze_heat` (Blaze Heat — Merah Oranye Gradient):** Strava-classic `#D91600 → #FF4500 → #FF8C00` gradient in Poster mode, and open vertical telemetry stack anchored by a crisp `#FF5500` left accent bar + glowing form dots in Overlay mode.
  3. **`aqua_glass` (Aqua Glass — Transparent Water Glass):** Deep refractive ocean mesh + light orbs (Poster) and floating translucent frosted water-glass top pill + bottom dock with specular white top-edge highlight leaving ~65% of the photo open (Overlay).
  4. **`broadcast_card` (Broadcast Card — Modern Score Card):** Swiss editorial off-white `#F6F5F0` + `#0B0F17` + `#2563EB` match-by-match score sheet in Poster mode, and crisp broadcast lower-third score strip (`M1..M6`) + top-right session chip in Overlay mode.
- **Single-Player Per-Session Only:** Always focused on 1 chosen player (`PlayerSessionRecap`), with 7 warm bilingual `vibeKey` titles so even a `0–4` night is hilarious and shareable.

### 6.2 Mobile Entry Points & `ShareRecapSheet.svelte` Ergonomics (`375px`)

#### Entry Points (Zero PIN, Zero Horizontal Overflow at `360–375px`)
1. **`RankingPage.svelte` ("This session" tab):**
   - Header `"Share recap"` (`Bagikan recap`) CTA button (`Button variant="outline" size="sm" h-11`) above the table whenever `≥1` player has `gamesPlayed > 0`.
   - Compact `44×44px` trailing `Share2` icon trigger on each player row (`stopPropagation()`).
2. **`HistoryDetailPage.svelte`:**
   - `"Share recap"` (`Button variant="default" size="sm" h-11`) beside `"Cost split"` in the Summary card whenever `≥1` player has `gamesPlayed > 0`.
   - Same `44×44px` trailing `Share2` icon trigger on each leaderboard row.

#### `ShareRecapSheet.svelte` Layout (`Sheet.svelte` bottom drawer on `<640px`, modal on `≥640px`)
- **Player Selector:** `Select.svelte` listing players with `≥1` completed match (pre-selects clicked player or `#1`).
- **Live `9:16` `<canvas>` Preview Stage:** Centered `aspect-[9/16]` canvas capped at `max-h-[42dvh]` with subtle CSS checkerboard (`repeating-conic-gradient`) behind `<canvas>` when `background === 'overlay'` + 1-line helper hint.
- **Background Toggle:** 2-way `SegmentedControl` (`Poster` | `Overlay Transparan`).
- **4 Style Buttons (`grid-cols-2 sm:grid-cols-4`, `min-h-[44px]`):** Swatch preview + crisp label for `Noir Volt`, `Blaze Heat`, `Aqua Glass`, `Broadcast`.
- **Sticky Bottom Action Bar:** `[ Save PNG (outline) ]` + `[ Share (primary) ]` when `navigator.canShare({ files })` is available, or single full-width primary `[ Save PNG ]` on desktop.

### 6.3 Bilingual Share Card Copy Dictionary (`en.json` & `id.json`)

| Key | EN | ID |
| :--- | :--- | :--- |
| `recap.title` | Share recap | Bagikan recap |
| `recap.player` | Player | Pemain |
| `recap.empty` | Play at least 1 scored match to unlock recap. | Mainkan minimal 1 match berskor untuk membuka recap. |
| `recap.bg_poster` | Poster | Poster |
| `recap.bg_overlay` | Transparent Overlay | Overlay Transparan |
| `recap.overlay_hint` | 9:16 transparent PNG — drop directly onto your Story/Status photo. | PNG transparan 9:16 — tempel langsung ke foto Story/Status. |
| `recap.style.noir_volt` | Noir Volt | Noir Volt |
| `recap.style.blaze_heat` | Blaze Heat | Blaze Heat |
| `recap.style.aqua_glass` | Aqua Glass | Aqua Glass |
| `recap.style.broadcast_card` | Score Card | Score Card |
| `recap.action.share` | Share | Bagikan |
| `recap.action.save` | Save PNG | Simpan PNG |
| `recap.toast.saved` | Recap PNG saved | PNG recap tersimpan |
| `recap.toast.error` | Could not create image. Try again. | Gagal membuat gambar. Coba lagi. |
| `recap.stat.win_rate` | Win rate | Rasio menang |
| `recap.stat.matches` | Matches | Match |
| `recap.stat.record` | Record | Rekor |
| `recap.stat.points` | Points | Poin |
| `recap.stat.americano_pts` | Total pts | Total poin |
| `recap.stat.diff` | Point diff | Selisih poin |
| `recap.stat.avg` | Avg / match | Rata-rata |
| `recap.stat.streak` | {n}W streak | {n}W beruntun |
| `recap.stat.best_duo` | Best duo | Partner terbaik |
| `recap.stat.clutch_win` | Clutch | Menang tipis |
| `recap.stat.biggest_win` | Biggest win | Menang telak |
| `recap.stat.of_players` | OF {n} | DARI {n} |
| `recap.vibe.mvp` | Session MVP | MVP Sesi |
| `recap.vibe.mvp_sub` | Top of the court tonight. | Penguasa lapangan malam ini. |
| `recap.vibe.hot_streak` | On Fire | Lagi Gacor |
| `recap.vibe.hot_streak_sub` | Unstoppable win streak. | Menang beruntun tanpa rem. |
| `recap.vibe.clutch` | Clutch Finisher | Raja Deuce |
| `recap.vibe.clutch_sub` | Ice cold on match point. | Mental baja di poin kritis. |
| `recap.vibe.smash_machine` | Smash Machine | Mesin Smash |
| `recap.vibe.smash_machine_sub` | Dominant points all session. | Poin dominan sepanjang sesi. |
| `recap.vibe.iron_lung` | Iron Lung | Napas Kuda |
| `recap.vibe.iron_lung_sub` | Non-stop rallies, zero quit. | Paling rajin main, anti capek. |
| `recap.vibe.point_hunter` | Point Hunter | Pemburu Poin |
| `recap.vibe.point_hunter_sub` | Every rally racked up points. | Tiap reli selalu panen poin. |
| `recap.vibe.cardio_enjoyer` | Cardio Enjoyer | Cari Keringat |
| `recap.vibe.cardio_enjoyer_sub` | Score is temporary, sweat is forever. | Skor cuma angka, keringat yang utama. |


---

## 7. Host-Only Multiple Payment Accounts for Cost Splitter (`ZAY-55`)

Mobile-first (`360–375px`) reusable **Bank & E-Wallet** account manager and per-session selector inside `CostSplitterPage.svelte`, aligned 1:1 with `docs/ARCHITECTURE.md` Section 13 (`PaymentAccountDto`, `SessionPaymentAccountsResponse`, `paymentAccountsCustomized`, max `20` accounts).

### 7.1 Strict Host-Only Privacy & Placement Rules
- **Fail-Closed UI Boundary (`app.isHost === false`):**
  - When the viewer is Read-Only (`!app.isHost`), the entire **Transfer accounts** section is **not rendered at all** (zero DOM nodes, zero locked teaser banner, zero account numbers or holder names fetched or stored).
  - On Host lock (`POST /api/auth/lock`), immediately clear `allAccounts`, `selectedAccountIds`, and `selectedAccounts` from client state.
  - `buildSummaryText()` appends transfer details **only** when `app.isHost && selectedAccounts.length > 0`; Read-Only Copy Summary omits transfer details completely with no trailing blank lines.
- **Page Placement (`CostSplitterPage.svelte`):**
  - Render directly **between** the Participants Payment List (`cost.payments`) and the full-width **`Copy Summary`** CTA (`cost.copy`).
  - Natural courtside flow: `Total` → `Breakdown` → `Participants` → `Transfer accounts (Host only)` → `Copy Summary`.
- **Anti-Slop Discipline:** Use a single `Card` with `divide-y divide-border` (matching the Participants list above it), zero nested cards, zero Unicode emoji chrome (use Lucide icons: `Landmark`, `Wallet`, `Plus`, `Check`, `MoreVertical`, `Pencil`, `Trash2`), and `>=44×44px` touch targets on every interactive control.

### 7.2 Per-Session Checklist & Account Row Layout (`375px` Mobile-First)

```text
+----------------------------------------------------+
| Transfer accounts                      [ + Add ]   |  <- h-11 outline button (disabled at 20/20)
| 2 of 3 included in Copy Summary                    |  <- text-xs text-muted-foreground
+----------------------------------------------------+
| [✓]  BCA  [Bank] [Default]                   [⋮]   |  <- 44x44 checkbox left | 44x44 ActionMenu right
|      1234567890                                    |     tabular-nums break-all
|      a.n. Budi Santoso · Bebas admin BI-FAST       |     text-xs text-muted-foreground truncate
|----------------------------------------------------|
| [✓]  GoPay  [E-Wallet] [Default]             [⋮]   |
|      0812-3456-7890                                |
|      a.n. Budi Santoso                             |
|----------------------------------------------------|
| [ ]  Mandiri  [Bank]                         [⋮]   |
|      1370009876543                                 |
|      a.n. Hendro Wijaya                            |
+----------------------------------------------------+
| [  Copy Summary (full-width primary button)      ] |
+----------------------------------------------------+
```

- **Header Row (`flex items-center justify-between gap-2`):**
  - Left: `h2` (`text-base font-semibold text-foreground`) + live count subtitle (`"{selected} of {total} included"`).
  - Right: `Button variant="outline" size="sm" class="min-h-[44px]"` (`Plus` `16px` + `Add`). When `allAccounts.length >= 20`, set `disabled` and display muted helper `"Account limit reached (20/20)."` below the header.
- **Empty State (`allAccounts.length === 0`):**
  - Single `Card` (`p-5 text-center space-y-3`): subtle `Landmark` icon (`20px`, `text-muted-foreground`), 1-line copy (`"Save bank or e-wallet accounts to include them in Copy Summary."`), and `Button variant="outline" class="min-h-[44px]"` (`+ Add account`).
- **Account Row Anatomy (`min-h-[68px] flex items-center gap-3 px-4 py-3`):**
  - **Checkbox Trigger (Left):** `button[role="checkbox"]` (`h-11 w-11 -ml-2 flex items-center justify-center shrink-0`, `aria-checked={isSelected}`, `aria-label` naming provider & number). Visual box inside: `22×22px rounded-md` (`bg-primary border-primary text-white` with `Check` `14px` when checked; `border-2 border-input bg-card` when unchecked).
  - **1-Tap Auto-Save:** Tapping a checkbox immediately persists the updated ordered `accountIds` via `PUT /api/sessions/:id/expense/payment-accounts` (busy-guarded; zero separate Save button needed).
  - **Account Details (Center, `min-w-0 flex-1`):**
    1. `providerName` (`text-sm font-bold text-foreground`) + `Badge variant="secondary"` (`Bank` / `E-Wallet`, `text-[11px]`) + optional `Badge variant="outline"` (`Default`, shown only when `isDefault === true`).
    2. `accountNumber` (`mt-0.5 text-sm font-semibold text-foreground tabular-nums tracking-tight break-all`).
    3. Holder + optional note (`text-xs text-muted-foreground truncate`): `a.n. {accountHolder}` (ID) / `{accountHolder}` (EN), suffixed with ` · {notes}` when `notes.trim()` is non-empty.
  - **Row Actions (Right, `shrink-0`):** Existing `ActionMenu` (`44×44px` `MoreVertical` trigger, `aria-label`) with 2 actions:
    - `Edit` (`Pencil` `15px`) → opens Add/Edit `Sheet` prefilled with the account.
    - `Delete` (`Trash2` `15px`, `destructive`) → opens Delete confirmation `Sheet`.
- **Zero-Selected & Default-Fallback States (Footer Strip inside `Card`, `px-4 py-2.5 bg-muted/60 border-t border-border text-xs text-muted-foreground`):**
  - When `allAccounts.length > 0 && selectedAccountIds.length === 0`: `"0 selected for this session — Copy Summary will omit transfer details."`
  - When `usesDefaultFallback === true && selectedAccountIds.length > 0`: `"Using default accounts. Toggle any checkbox to customize this session."`

### 7.3 Add / Edit Account Sheet (`Sheet.svelte`) & Delete Confirmation

```text
+----------------------------------------------------+
| [handle]                                           |
| Add transfer account                          [X]  |
|                                                    |
| Type                                               |
| [        Bank         |        E-Wallet         ]  |  <- SegmentedControl (h-11)
|                                                    |
| Quick pick                                         |
| [BCA] [Mandiri] [BNI] [BRI] [SeaBank] [Jago]       |  <- min-h-[44px] wrap chips
|                                                    |
| Bank / Provider name *                             |
| [ BCA                                           ]  |  <- Input (text-base, max 40)
|                                                    |
| Account number *                                   |
| [ 1234567890                                    ]  |  <- inputmode="tel", tabular-nums, max 40
|                                                    |
| Account holder *                                   |
| [ Budi Santoso                                  ]  |  <- Input (max 80)
|                                                    |
| Note (optional)                                    |
| [ e.g. Free BI-FAST                             ]  |  <- Input (max 120)
|                                                    |
| Default for new sessions                    [ O ]  |  <- Switch (default true on create)
| Auto-checked when a new session starts             |
|                                                    |
| [    Cancel (outline)    ] [   Save (primary)   ]  |  <- Sticky h-12 dual buttons
+----------------------------------------------------+
```

- **Quick-Pick Provider Chips (`flex flex-wrap gap-2`):** Every chip uses `min-h-[44px] px-3.5 rounded-full border text-xs font-semibold transition-colors`. Active chip (matching trimmed `providerName` case-insensitively) uses `border-primary bg-primary/10 text-primary`; inactive uses `border-border bg-card text-foreground hover:bg-muted`.
  - `accountType === 'bank'`: `BCA`, `Mandiri`, `BNI`, `BRI`, `SeaBank`, `Jago`.
  - `accountType === 'ewallet'`: `GoPay`, `OVO`, `DANA`, `ShopeePay`, `LinkAja`.
  - Tapping a chip fills `providerName`, while manual typing still supports any custom provider (`1..40` chars).
- **Dynamic Number Field:**
  - `accountType === 'bank'`: label `"Account number"` / `"Nomor rekening"`, placeholder `"e.g. 1234567890"`.
  - `accountType === 'ewallet'`: label `"Phone / E-Wallet number"` / `"Nomor HP / E-Wallet"`, placeholder `"e.g. 0812-3456-7890"`.
  - Always `type="text"`, `inputmode="tel"`, `class="text-base tabular-nums"`, validated client-side against `/^[A-Za-z0-9\s\-+().]+$/` with no control characters (`\r`, `\n`), matching `src/shared/validation.ts`.
- **Delete Confirmation (`Sheet.svelte`):**
  - Title: `"Delete transfer account?"` / `"Hapus rekening transfer?"`
  - Body: Displays `{providerName} · {accountNumber}` (`font-semibold tabular-nums`) + warning copy (`"This removes the account from your saved list and future session summaries."`).
  - Footer: `Cancel` (`variant="outline"`, `h-12`) + `Delete` (`variant="destructive"`, `h-12`).

### 7.4 WhatsApp-Ready Bilingual Copy Summary Format

Appended to `buildSummaryText()` **only** when `app.isHost === true && selectedAccounts.length > 0`, separated from the preceding lines (participant list or session notes) by one blank line. Uses clean plain text safe for WhatsApp and Telegram (no Markdown formatting around numbers so mobile users can tap/select numbers cleanly):

- **Indonesian (`locale === 'id'`):**
  ```text
  Transfer ke:
  - BCA (Bank): 1234567890 a.n. Budi Santoso (Bebas admin BI-FAST)
  - GoPay (E-Wallet): 0812-3456-7890 a.n. Budi Santoso
  ```
- **English (`locale === 'en'`):**
  ```text
  Transfer to:
  - BCA (Bank): 1234567890 — Budi Santoso (Free BI-FAST)
  - GoPay (E-Wallet): 0812-3456-7890 — Budi Santoso
  ```
- **Formatting Rules:**
  - Omit ` ({notes})` completely when `account.notes.trim()` is empty.
  - Preserve the exact order of `selectedAccounts` returned by `SessionPaymentAccountsResponse`.
  - When `!app.isHost` or `selectedAccounts.length === 0`, append nothing.

### 7.5 Bilingual Payment Accounts Copy Dictionary (`en.json` & `id.json`)

| Key | EN | ID |
| :--- | :--- | :--- |
| `cost.transfer_title` | Transfer accounts | Rekening transfer |
| `cost.transfer_summary_header` | Transfer to: | Transfer ke: |
| `cost.transfer_selected_count` | {selected} of {total} included in Copy Summary | {selected} dari {total} masuk ke Salin Ringkasan |
| `cost.transfer_none_selected` | 0 selected for this session — Copy Summary will omit transfer details. | 0 dipilih untuk sesi ini — Salin Ringkasan tanpa rekening transfer. |
| `cost.transfer_using_defaults` | Using default accounts. Toggle any checkbox to customize this session. | Memakai rekening default. Centang/hapus centang untuk ubah sesi ini. |
| `cost.transfer_empty` | Save bank or e-wallet accounts to include them in Copy Summary. | Simpan rekening bank atau e-wallet agar ikut tersalin di ringkasan. |
| `cost.transfer_limit` | Account limit reached ({max}/{max}). | Batas maksimal rekening tercapai ({max}/{max}). |
| `payment_accounts.add` | Add account | Tambah rekening |
| `payment_accounts.add_short` | Add | Tambah |
| `payment_accounts.edit` | Edit transfer account | Edit rekening transfer |
| `payment_accounts.delete` | Delete | Hapus |
| `payment_accounts.actions_aria` | Account actions | Aksi rekening |
| `payment_accounts.type` | Type | Jenis |
| `payment_accounts.type_bank` | Bank | Bank |
| `payment_accounts.type_ewallet` | E-Wallet | E-Wallet |
| `payment_accounts.quick_pick` | Quick pick | Pilihan cepat |
| `payment_accounts.provider` | Bank / Provider name | Nama bank / e-wallet |
| `payment_accounts.provider_placeholder_bank` | e.g. BCA, Mandiri | cth. BCA, Mandiri |
| `payment_accounts.provider_placeholder_ewallet` | e.g. GoPay, DANA | cth. GoPay, DANA |
| `payment_accounts.number_bank` | Account number | Nomor rekening |
| `payment_accounts.number_ewallet` | Phone / E-Wallet number | Nomor HP / E-Wallet |
| `payment_accounts.number_placeholder_bank` | e.g. 1234567890 | cth. 1234567890 |
| `payment_accounts.number_placeholder_ewallet` | e.g. 0812-3456-7890 | cth. 0812-3456-7890 |
| `payment_accounts.holder` | Account holder | Atas nama (a.n.) |
| `payment_accounts.holder_placeholder` | e.g. Budi Santoso | cth. Budi Santoso |
| `payment_accounts.holder_prefix` | {name} | a.n. {name} |
| `payment_accounts.notes` | Note | Catatan |
| `payment_accounts.notes_placeholder` | e.g. Free BI-FAST | cth. Bebas admin BI-FAST |
| `payment_accounts.default_badge` | Default | Default |
| `payment_accounts.default_label` | Default for new sessions | Jadikan default sesi baru |
| `payment_accounts.default_hint` | Auto-checked when a new session starts. | Otomatis terpilih saat sesi baru dibuat. |
| `payment_accounts.invalid_number` | Use letters, numbers, spaces, or - + ( ) . only. | Hanya boleh huruf, angka, spasi, atau - + ( ) . |
| `payment_accounts.delete_title` | Delete transfer account? | Hapus rekening transfer? |
| `payment_accounts.delete_desc` | This removes the account from your saved list and future session summaries. | Rekening ini akan dihapus dari daftar tersimpan dan ringkasan sesi berikutnya. |
| `payment_accounts.saved` | Transfer account saved | Rekening transfer tersimpan |
| `payment_accounts.deleted` | Transfer account deleted | Rekening transfer dihapus |


---

## 8. Public Club Leaderboard (`/leaderboard/:clubId`) — Share Activity Recap & Recent Sessions (`ZAY-61`)

Mobile-first (`360–375px`) specification for **Option B** on `ClubLeaderboardPage.svelte`: a single public, zero-PIN shareable URL (`/leaderboard/:clubId`) where club members view **All-Time** standings, inspect the club's **active live session or up to 5 recent completed sessions**, and launch `ShareRecapSheet.svelte` (`9:16` Poster & Transparent Overlay) with **zero backend/DB changes**.

### 8.1 Standalone 1-Screen Header & Tab Bar (`360–375px`)
- **Minimal Sticky Header (Unchanged):** Single `h-14` sticky bar with `club.name` (truncated) + green `Live` pill (shown **only** when `app.activeSnapshot?.session.clubId === clubId`) on the left, and the `h-11` `ID | EN` toggle on the right. Zero bottom navigation, zero Host lock/PIN chrome, zero payment/cost UI.
- **2-Tab `SegmentedControl`:**
  - Tab 1 (`alltime`): `lb.all_time` (`All-time` / `Sepanjang masa`) — unchanged.
  - Tab 2 (`session`): **`lb.tab_session`** (`Session` / `Sesi`) — replaces `lb.this_session` on `ClubLeaderboardPage.svelte` only so the tab accurately covers both an active live session and recent ended sessions (`RankingPage.svelte` keeps `lb.this_session`).

### 8.2 Recent Club Session Picker & Auto-Select Rules (Strict `clubId` Isolation)
- **Data Sources (Zero Backend Changes):**
  - Active session: `app.activeSnapshot?.session.clubId === clubId ? app.activeSnapshot : null`.
  - Recent club sessions: `api.listSessions({ clubId, limit: 5 })`, strictly filtered client-side to `s.clubId === clubId`, deduplicated against the active session ID, and capped at **5 sessions** total.
- **Auto-Select Priority:**
  1. Active live session of `clubId` (if running) — always placed first in the list.
  2. Otherwise, the most recent completed session of `clubId` (index `0` from `listSessions`).
  3. On session change from `Select.svelte`, load `api.getSession(id)` (skip network fetch when selecting the already-in-memory active session) using a monotonic `sessionLoadSeq` guard to prevent stale races, and reset `expandedId = null`.
- **Picker vs. Single-Session Header:**
  - **≥ 2 sessions available:** Render `Select.svelte` (`size="sm"`, `class="w-full"`, `>=44px` trigger, `ariaLabel={t('lb.select_session')}`):
    - Active session option: `label: session.title`, `meta: "${t('nav.live')} · ${formatDate(startedAt, i18n.locale)}"`.
    - Completed session option: `label: session.title`, `meta: formatDate(startedAt, i18n.locale)`.
  - **Exactly 1 session available:** Omit `Select.svelte`; show a compact metadata line (`session.title` truncated + `Live` pill if active, or `formatDate`) directly beside/above the Share Recap CTA.

### 8.3 Session Tab Wireframe & Share Recap Entry Points (`375px`)

```text
+----------------------------------------------------+
| Dpro Badminton  [● Live]                 [ID | EN] |  <- h-14 sticky header (standalone)
+----------------------------------------------------+
| [        All-time         |       Session        ] |  <- SegmentedControl (h-11)
|                                                    |
| [ Tuesday Night Mabar      Live · 16 Dec      v ]  |  <- Select.svelte (only when >=2 sessions)
|                                                    |
| Doubles · 16 Dec           [ (share) Share recap ] |  <- Meta left | Primary h-11 CTA right
|                                                    |
| +------------------------------------------------+ |
| | #  Player               W   L    +/-           | |  <- Matches RankingPage.svelte widths
| |------------------------------------------------| |     (zero overflow at 360px)
| | 1  Raka Pratama         4   1    +24    [ (s) ]| |  <- Tap row: expand GP & PF–PA
| | 2  Budi Santoso         3   2     +8    [ (s) ]| |     Tap [ (s) ]: 44x44px ShareRecapSheet
| | 3  Hendro Wijaya        2   3     -6    [ (s) ]| |     (pre-selected to that player)
| +------------------------------------------------+ |
+----------------------------------------------------+
```

- **Top-Level Share Recap CTA:**
  - Shown whenever `selectedSnapshot` has at least 1 player with `gamesPlayed > 0` (`hasShareableRecap`).
  - Uses `<Button variant="default" size="sm" class="h-11 shrink-0">` (`Share2` `16px` `strokeWidth={1.75}` + `t('recap.title')`) — primary Cobalt fill matching `HistoryDetailPage.svelte` so **Share recap** is the single clear primary action on this public page.
  - Opens `ShareRecapSheet.svelte` with `snapshot={selectedSnapshot}` and `initialPlayerId` defaulting to the first player with `gamesPlayed > 0` (Rank `#1`; user can switch players inside the sheet).
- **Per-Player Quick Share (Zero Overflow at `360–375px`):**
  - Reuse the exact `RankingPage.svelte` column budget (`table` inside a single `Card`, `border-collapse text-sm`):
    - **Standard:** `#` (`w-8 pl-3`), `Player` (`max-w-0 pr-2` with `truncate`), `W` (`w-9`), `L` (`w-9`), `GP` (`hidden w-11 min-[420px]:table-cell`), `+/-` (`w-12`), `Share` (`w-11 pr-1`). Fixed width `196px` → `≥132px` for `Player` at `360px`.
    - **Americano:** `#` (`w-8 pl-3`), `Player` (`max-w-0 pr-2`), `Pts` (`w-12`), `+/-` (`w-12`), `W` (`w-10`), `Share` (`w-11 pr-1`). Fixed width `212px` → `≥116px` for `Player` at `360px`. Show `t('lb.americano_note')` in the meta row above the card.
  - **Row Tap vs. Share Button:** Tapping the row toggles the existing inline detail (`GP: {gamesPlayed} · {pointsFor}–{pointsAgainst}`). Tapping the trailing `44×44px` icon button (`inline-flex h-11 w-11 items-center justify-center rounded-sm text-muted-foreground hover:bg-muted hover:text-primary`, `aria-label="{t('recap.title')} {row.displayName}"`, rendered only when `row.gamesPlayed > 0`) calls `e.stopPropagation()` and launches `ShareRecapSheet` pre-selected to `row.sessionPlayerId`.
- **Share Sheet Integration:** Mount `<ShareRecapSheet open={shareSheetOpen} snapshot={selectedSnapshot} initialPlayerId={sharePlayerId} onClose={() => (shareSheetOpen = false)} />` directly inside `ClubLeaderboardPage.svelte`. All 4 styles (`Noir Volt`, `Blaze Heat`, `Aqua Glass`, `Score Card`), Poster & Transparent Overlay modes, and Web Share / PNG download work identically with zero PIN.

### 8.4 Edge States & Strict Privacy Checklist
| State | UI Behavior |
| :--- | :--- |
| **Loading club / session list** | Pulse skeleton (`h-11` picker bar + `h-44` table card) inside `<main>`. |
| **Switching selected session** | Keep `Select.svelte` mounted & enabled; show `h-44` pulse skeleton in the table slot until `api.getSession` resolves. |
| **Club not found (`!club`)** | Single `Card` (`p-6 text-center`) with `lb.club_not_found_title` + `lb.club_not_found_desc` (unchanged). |
| **Club has 0 sessions (active & past)** | Single `Card` (`p-6 text-center`) with `lb.no_club_sessions` (`"No sessions yet for this club."`). Hide picker and Share CTA. |
| **Selected session has 0 scored matches** | Keep session picker visible (so user can switch to a prior scored session); hide Share CTA and per-row share buttons; render single `Card` (`p-6 text-center space-y-1`) with `lb.empty` + muted `recap.empty`. |
| **Strict Read-Only privacy** | Zero Host PIN controls, zero Cost Splitter / payment account links or fetches, zero cross-club session leakage (`session.clubId === clubId` enforced everywhere). |

### 8.5 Bilingual Copy Dictionary (`en.json` & `id.json`)

**Reused keys (no changes needed):** `lb.all_time`, `lb.rank`, `lb.player`, `lb.wins`, `lb.losses`, `lb.played`, `lb.diff`, `lb.points`, `lb.americano_note`, `lb.empty`, `lb.club_not_found_title`, `lb.club_not_found_desc`, `nav.live`, `format.doubles`, `format.singles`, `recap.title`, `recap.empty`, and all existing `recap.*` keys used inside `ShareRecapSheet.svelte`.

**New keys to add (100% EN/ID parity, plain text, zero `{@html}`, zero emoji):**

| Key | EN | ID |
| :--- | :--- | :--- |
| `lb.tab_session` | Session | Sesi |
| `lb.select_session` | Select session | Pilih sesi |
| `lb.no_club_sessions` | No sessions yet for this club. | Belum ada sesi untuk klub ini. |

---

## 9. CourtMatch Rebrand + Multi-Sport (Badminton & Padel) — Mobile-First UX & Design Spec (`ZAY-66`)

Aligned 1:1 with `docs/ARCHITECTURE.md` Section 14 (`ZAY-65`): display rebrand to **CourtMatch**, per-club `defaultSport`, `sport: 'badminton' | 'padel'`, `scoringMode: 'badminton_rally' | 'padel_social' | 'padel_tournament'`, `scheduleMode` including `'mexicano'`, `PadelDeuceRule`, `PadelMatchFormat`, `TournamentScoreDetail`, draws, sport-filtered leaderboards, and adaptive Cost Splitter + Share Recap.

**Non-negotiable design constraints (unchanged from Sections 1–8):**
- **Daylight Tournament Court** palette only (`Airy Feather White` canvas, `Court Cobalt #2563EB` primary, `Shuttle Volt #B8E635` live dot). No per-sport colour theme, no gradients as decoration, no new art styles.
- **5-tab `BottomNav`**, single sticky Top Bar, `≥44×44px` touch targets with `≥8px` gaps, `tabular-nums` globally, Lucide icons only (`stroke-width 1.75`), **zero emoji chrome**, zero `{@html}`.
- **No global sport switcher in the Top Bar.** Sport belongs to the club/session; a global toggle would overflow `360px` next to `ID | EN` + Lock Pill and can show the wrong data.
- **Read-Only visitors** never see Host controls, PIN prompts, Cost Splitter, payment-account UI, or `/api/payment-accounts` requests. All new controls below are **[H] Host-only** unless explicitly marked **[P]**.

### 9.1 CourtMatch Rebrand Guidelines

| Surface | Before | After (CourtMatch) | Layout impact |
| :--- | :--- | :--- | :--- |
| `app.name` (i18n EN/ID) | `Badminton Random Match` | `CourtMatch` | Text-only, same element |
| HTML `<title>` | `Badminton Random Match` | `CourtMatch — Badminton & Padel` (static, not locale-switched) | None |
| PWA manifest `name` / `short_name` | old brand | `CourtMatch` / `CourtMatch` | None; existing icon files reused |
| Root Top Bar wordmark | old brand on root tabs with no session context | `CourtMatch` (`h2`, `18px/600`, `tracking-tight`, single line) | Same `h-14` bar; session/drill-down routes keep their own title + back button |
| `More` tab → About card | old brand name | `CourtMatch` + existing `about.license` sentence unchanged | None |
| `ShareRecapSheet` watermark (all 4 styles × Poster & Overlay) | old brand text | `CourtMatch` | Same safe-zone position; wordmark stays inside top/bottom safe zones (`0–210px` / `1700–1920px`) |
| Share/recap export filename | old slug | `courtmatch-recap-<player-slug>-<style>-<background>.png` | None |

- **Do not change** the repo slug, GitHub URL, Worker URL, or `/leaderboard/:clubId` share links (existing shared links must keep working).
- **README & marketing copy:** the project README heading/title and any About or install copy use **CourtMatch** (Badminton & Padel), noting that the repository and live URL keep their historical `badminton-random-match` names. No emoji, no "rebrand" banners or announcement modals inside the app.
- **Do not add** a logo image, monogram badge, tagline strip, or emoji to the Top Bar. The wordmark is plain Plus Jakarta Sans text, exactly like current titles.
- **`app.tagline`** (`Badminton & Padel matchmaker` / `Pembuat match badminton & padel`) is used only for the PWA manifest `description` and the About card subtitle (muted `text-sm`), never as a Top Bar subtitle.

### 9.2 Club Default Sport (`defaultSport`) — New Club & Edit Club

**Placement:** inside the existing Club create/edit bottom sheet (`PlayersPage` → `New club` / `ActionMenu` → `Edit club`), directly below the `Club name` field and above the footer buttons. Host-only (existing Club CRUD is already Host-gated). Null changes to the Club selector bar, roster list, or Read-Only Roster view.

```text
+----------------------------------------------------+
| New club / Edit club                          [X]  |
|                                                    |
| Club name *                                        |
| [ Dpro Padel Club                              ]   |
|                                                    |
| Main sport *                                       |
| [      Badminton      |        Padel         ]     |  <- ToggleGroup, min-h-[44px], equal halves
|                                                    |
| Default for new sessions. Existing sessions keep   |  <- text-xs text-muted-foreground
| their sport.                                       |
|                                                    |
| [   Cancel (outline)  ] [    Save (primary)   ]    |  <- sticky h-12 dual buttons
+----------------------------------------------------+
```

- **Component:** `ToggleGroup type="single"` (same recessed track style as `ID | EN` / `Format` controls: `bg-muted p-1 rounded-lg`, active `bg-card shadow-xs`), `min-h-[44px]` per segment, `aria-label={t('roster.club_sport')}`. Options: `sport.badminton` (`Badminton`), `sport.padel` (`Padel`).
- **Default value:** `badminton` on `New club`; prefilled from `club.defaultSport` on `Edit club` (legacy clubs without the column are treated as `badminton`).
- **Helper (always visible):** `roster.club_sport_help` = `"Default for new sessions. Existing sessions keep their sport."` / `"Default untuk sesi baru. Sesi lama tidak berubah."`
- **Effect:** changing a club's main sport never mutates existing sessions, all-time records, or share links. It only changes the pre-selected sport in the New Session wizard for that club.

### 9.3 New Session Wizard — Sport Switcher, Scoring Style & Presets (`360–375px`)

**Scope:** `Players` → `New session`, Step 2 (`Rules`) and Step 3 (`Review & start`). Step 1 (`Who plays?`) is unchanged. All new controls are Host-only.

#### 9.3.1 Top-of-Card Sport Switcher
- **Position:** first control inside the Step 2 Rules card, above `Format`. Not in the Top Bar, not sticky.
- **Component:** `ToggleGroup type="single"` with 2 equal segments `sport.badminton` | `sport.padel`, label `setup.sport` (`Sport` / `Olahraga`), `min-h-[44px]`, full width (`w-full`). Fits `360px` easily (2 × ~148px).
- **Pre-selection:** initialised from the selected club's `defaultSport` (fallback `badminton` when no club). If the Host explicitly picks a different sport in the wizard, that choice is kept for the rest of this wizard run even when returning to Step 1.
- **On switch (zero confirmation):** reset every sport-dependent field to that sport's defaults (table below), keep Step 1 players, courts, gender rule, `Balance skill`, `Avoid repeats`, `Fair bench`, and the session title. Show `Sonner` toast `setup.rules_updated` with `{sport}` = localized sport name (e.g., `"Rules updated for Padel."`).

| Field | Badminton (`badminton_rally`) | Social Padel (`padel_social`, default for Padel) | Tournament Padel (`padel_tournament`) |
| :--- | :--- | :--- | :--- |
| Scoring style | Hidden (only `badminton_rally` exists) | `Social Padel` | `Tournament Padel` |
| Format | `Doubles` (default) \| `Singles` | `Doubles` (default) \| `Singles` | `Doubles` (default) \| `Singles` |
| Schedule modes (5 cards) | All 5; default `Round by round` | All 5; default `Americano`; `Court queue` still requires `2+` courts | All 5; default `Americano`; `Court queue` requires `2+` courts; `Americano` description uses `mode.americano_desc_tourney` |
| Mexicano guard | `Doubles` only | `Doubles` only | `Doubles` only |
| Target / format | `Target points`: `15 \| 21 \| 30` (default `21`) + existing `Custom` | `Total points per match`: `16 \| 21 \| 24 \| 32` (default `24`) + existing `Custom` (`1–99`) | `Match format`: `Short Set` \| `1 Set` (default) \| `Best of 3` |
| Deuce rule | n/a | n/a | Only when `Tournament Padel`: `Golden Point` (default) \| `Advantage` |
| Super Tiebreak switch | n/a | n/a | Only when `Best of 3`: `10-point Super Tiebreak in Set 3` switch, default **ON** |
| Helper under target/format | none | `setup.social_auto_hint` when Americano/Mexicano; `setup.social_draw_hint` when total is even | Hint for selected format (`setup.format_one_hint` etc.); live record line e.g. `16 Dec · 3 courts` unchanged |
| Switches | `Balance skill`, `Avoid repeats`, `Fair bench` | Same 3 switches | Same 3 switches |

- **Singles + Mexicano guard:** when `Format = Singles` and `scheduleMode === 'mexicano'`, render the Mexicano card `opacity-50 pointer-events-none aria-disabled="true"` with helper `mode.mexicano_disabled` (`Doubles only` / `Khusus doubles`), identical to the existing `Court queue` guard. If the Host switches Format from Doubles to Singles while Mexicano is selected, auto-revert `scheduleMode` to `americano` and toast `mode.mexicano_reverted` (no modal).
- **Social Padel auto-complement:** no extra switch in Step 2. When `scheduleMode` is `americano` or `mexicano`, the Score Drawer auto-fills Team B (`score.auto_fill_hint`); in Round-by-round / Full schedule / Court queue both teams are entered freely. `allowDraws` defaults ON for Social Padel and is never surfaced as a setup switch.
- **American/Mexicano and Tournament:** allowed. For `padel_tournament`, replace the Americano card description with `mode.americano_desc_tourney` (`Rotating partners, tournament scoring.` / `Partner bergilir, skor turnamen.`). Mexicano description is `mode.mexicano_desc`.

#### 9.3.2 Step 2 Wireframes (`360px`)

```text
Step 2 of 3 · Rules
+--------------------------------------------------+
| Sport                                            |
| [     Badminton      |         Padel         ]    |  <- ToggleGroup, min-h-[44px]
+--------------------------------------------------+
| Scoring style                                    |
| [     Social Padel   |   Tournament Padel     ]   |  <- Padel only
+--------------------------------------------------+
| Format                                           |
| [      Doubles       |        Singles         ]   |
+--------------------------------------------------+
| Schedule mode                                    |
| +----------------------------------------------+ |
| | ( ) Round by round                           | |  <- RadioGroup cards, 64px rows
| |     Make each round when ready.              | |
| | (o) Americano                                | |  <- default for Padel
| |     Rotating partners, points add up.        | |
| | ( ) Mexicano                                | |  <- disabled when Singles
| |     Round 2+ pairings follow live standings. | |
| | ( ) Full schedule                            | |
| | ( ) Court queue            (2+ courts only)  | |
| +----------------------------------------------+ |
+--------------------------------------------------+
| Total points per match                           |
| [ 16 ] [ 21 ] [ 24 ] [ 32 ] [ Custom ]           |  <- 44px segments, default 24
| Team B fills in automatically when playing       |  <- setup.social_auto_hint
| Americano or Mexicano.                           |
| Draws are allowed for even totals.               |  <- setup.social_draw_hint (even totals)
+--------------------------------------------------+
```

```text
Step 2 of 3 · Rules  (Tournament Padel)
+--------------------------------------------------+
| Sport              [ Badminton | Padel ]         |
| Scoring style      [ Social Padel | Tournament Padel ]
| Format             [ Doubles | Singles ]         |
| Schedule mode      (5 cards, default Americano)  |
+--------------------------------------------------+
| Match format                                     |
| ( ) Short Set (4 games)                          |
|     First to 4 games. At 4-4, a 7-point tiebreak |
|     decides the set.                             |
| (o) 1 Set (6 games)                              |  <- default
|     First to 6 games. At 6-6, a 7-point tiebreak |
|     decides the set.                             |
| ( ) Best of 3                                    |
|     First to 2 sets. ...                         |
+--------------------------------------------------+
| At 40-40                                         |
| [     Golden Point     |      Advantage       ]  |  <- default Golden Point
| Next point wins the game.                        |
+--------------------------------------------------+
| 10-point Super Tiebreak in Set 3          [ O ]  |  <- only for Best of 3, default ON
+--------------------------------------------------+
```

- **Layout rules:** one control per row (no 2-column grids inside Step 2 at `<480px`); section labels `text-sm font-medium text-foreground`; helpers `text-xs text-muted-foreground` directly under their control; `8px` between label and control, `16px` between control groups. `ToggleGroup` for 4 number presets (`16 | 21 | 24 | 32`) spans full width, each segment `min-w-0 flex-1 min-h-[44px]` with `tabular-nums`; a 5th `Custom` segment only appears when the Host taps it (same as existing target custom flow). `Golden Point | Advantage` uses two equal `flex-1` segments. Switch rows are full `min-h-[48px]` tappable rows.
- **No nested cards:** the format options use the same `RadioGroup` card pattern already used for schedule modes (one bordered list with dividers), not cards inside a card.

#### 9.3.3 Step 3 Review Summary (`360px`, zero overflow)
- Review `Card` rows use a 2-column `flex items-start justify-between gap-3` layout: label `text-sm text-muted-foreground shrink-0`, value `text-sm font-semibold text-right break-words min-w-0` (long values wrap to a second line, never overflow). Tapping any row returns to Step 2.
- **Added/changed rows:**
  - `Sport` → `Padel` (or `Badminton`).
  - `Scoring` (`setup.review_scoring`) → `Social Padel` or `Tournament Padel`. (Badminton hides this row.)
  - Social Padel: existing total row label becomes `setup.target_americano` (`Total points per match`) → `24`.
  - Tournament Padel: `Match format` → formatted label (`Short Set (4 games)`, `1 Set (6 games)`, `Best of 3`) plus a compact rule line inside the same value: `At 40-40: Golden Point`; append ` · 10-pt Super Tiebreak (Set 3)` only when `Best of 3` and super tiebreak is ON.
  - Existing rows (`Schedule mode`, `Courts`, `Players`, `Session name`) keep their order below.
- **Booking summary unchanged at `360px`:** value strings wrap instead of truncating; the primary button label remains `setup.generate` / `setup.start_session`.

### 9.4 Live Court Cards, Score Drawers & Mexicano Hint (`360–375px`)

The 3-column **Court-Line card** (`1fr 44px 1fr`), card header (`Court n · Match #m` + quiet status), Read-Only player highlight, swap flow, and Host action bars from Section 4.3 stay intact. Only the center-net content, the sets strip, the Score Drawer, and one Mexicano caption are added.

#### 9.4.1 Court Card by Scoring Mode

**Session Header metadata line (`LivePage`, Host & Read-Only):**
- Badminton: `Badminton · Doubles · Round 3` (existing values plus sport first).
- Social Padel: `Padel · Americano · Round 2` / `Padel · Round by round · Round 1`.
- Tournament Padel: `Padel · Tournament · 1 Set · Round 2` (or `Best of 3`, `Short Set`).
- One line, `text-xs text-muted-foreground`, `truncate` allowed (sport is first so it never gets cut).

**Center Net + Sets Strip rules:**

| Match state | Center Net (`44px`, stacked) | Sets strip (below grid, full width) |
| :--- | :--- | :--- |
| `pending` / not started | `vs` | Hidden |
| Badminton rally / Social Padel scored | Team scores stacked (`12` / `12`), existing 40px digits; higher score Cobalt, lower ink; equal = both ink (draw) | Hidden |
| Tournament Padel live progress (`isComplete: false`, saved) | Current game points from `currentGame.displayA/B` (`0/15/30/40/AD`, or raw tiebreak integer). Use `text-2xl font-extrabold leading-7` for 2-character tokens (`15`, `30`, `40`, `AD`) so it fits `44px`; single-character tokens stay 40px. Both ink, no winner colour | Completed sets + live set games, e.g. `6-4 · 2-1`; `text-xs font-medium tabular-nums text-muted-foreground` |
| Tournament Padel final | Summary from `computeMatchOutcome`: `one_set` / `short_set` = Set 1 games (`6` / `4`); `best_of_3` = sets won (`2` / `1`). Winner Cobalt, loser ink | Full set line with winning side of each set in `text-foreground font-semibold`: `6-4`, `6-4 · 3-6 · 10-7`, or `7-6 (9-7)` when a 7-point tiebreak score exists |

**Tournament Padel card wireframes (`360px`):**

```text
LIVE PROGRESS (saved, not finished)              FINAL
+--------------------------------------+         +--------------------------------------+
| Court 1 · Match #3       ● Playing   |         | Court 1 · Match #3          Final    |
+------------------+----+--------------+         +------------------+----+--------------+
| Raka             | 30 |        Budi |         | Raka (Cobalt)    |  2 |        Budi  |
|------------------|----|--------------|         |------------------|----|--------------|
| Andi             | 15 |        Dery |         | Andi (Cobalt)    |  1 |        Dery  |
+------------------+----+--------------+         +------------------+----+--------------+
| 6-4 · 2-1                            |         | 6-4 · 3-6 · 10-7                     |
+--------------------------------------+         +--------------------------------------+
| [ Enter score ] / [ Edit score ]     |         | [ Edit score ] [ Next match ]        |
```

- The sets strip uses `border-t border-border px-3.5 py-2 text-xs font-medium tabular-nums text-muted-foreground flex flex-wrap gap-x-2`; it replaces the need for a wide scoreboard column.
- **Read-Only** sees the identical card and live game/set strip (refreshed by existing 5s polling), with zero Host footers.
- **Draw (`padel_social` with `allowDraws: true`):**
  - Center net shows equal scores (`12` / `12`) in neutral `text-foreground`; **no Cobalt winner highlight on either team**.
  - Card header right shows neutral `Badge variant="secondary"` with `Handshake` icon (`12px`) + `live.draw` (`Draw` / `Seri`).
  - Completed accordion row and History detail row render `12–12` (en dash, no winning bold) and the same neutral `Draw` badge.
  - Status remains `live.status_done`; nothing is marked `Playing`.
- **Status line during live tournament:** while a tournament match has saved live progress, the header right reads `● Playing` (`6px` Cobalt dot + `text-primary font-semibold`, same as Section 4.3.1). With no saved progress it stays `Not started`.
- **Pending round + tournament:** `Enter score` opens the drawer in `Live Point` mode with `0-0`; `Start round` still comes from the existing Host action bar.

#### 9.4.2 Score Entry Drawer — Tournament Padel (`Live Point` | `Final Score`)

Host-only `Drawer` (Sheet on mobile), sticky header and sticky footer inside the drawer. Header: `score.title` + session title, close `X` (`44×44px`). Subtitle: `Tournament Padel · 1 Set · Golden Point` (static club context).

**Mode segmented control:** `SegmentedControl` (`bg-muted p-1 rounded-lg`), 2 equal segments `score.mode_live` (`Live Point` / `Poin Langsung`) | `score.mode_final` (`Final Score` / `Skor Akhir`), each `min-h-[44px]`. Hidden for `badminton_rally` and `padel_social`.

- **Initial mode for an unscored match:** `Live Point`.
- **Editing a completed match:** `entryMode === 'quick'` opens `Final Score` prefilled; `entryMode === 'live'` opens `Live Point` in final/result state (see below).
- **Switching `Live Point` → `Final Score` when live progress exists and the match is not complete:** show `AlertDialog` `score.discard_live_title` (`Switch to final score?`) + `score.discard_live_desc`, actions `score.keep_live` (outline) and `score.switch_final` (destructive). Confirm resets the draft to blank Final Score inputs. If no points have been entered yet, switch immediately with no dialog.

**A. `Live Point` mode (`entryMode: 'live'`, point-by-point)**

```text
+--------------------------------------------------+
| Score · Court 1 · Match #3                  [X]  |
| Tournament Padel · 1 Set · Golden Point          |
| [      Live Point      |      Final Score     ]   <- SegmentedControl h-11
+--------------------------------------------------+
| Sets   [ 6-4 ]  [ 2-1 · live ]                   |  <- horizontal chip strip, 44px tall if tappable
+--------------------------------------------------+
|   Raka & Andi            |     Budi & Dery      |
|  (Team A names, 14px)    |  (Team B names)      |
|          30              |          15          |  <- 40px/800 display, 24px for 2-char or TB integers
|  [   +1 Team A      ]    |  [   +1 Team B    ]  |  <- h-14 (56px) buttons, 12px gap
+--------------------------------------------------+
| [ Undo ]   Golden Point: next point wins the game|  <- Undo outline h-11 (Undo2 16px) + contextual hint
+--------------------------------------------------+
| [  Save progress (outline)  ]  [ Save final (primary, disabled until complete) ]
+--------------------------------------------------+
```

- **Score panels:** side-by-side `grid-cols-2 gap-3`; player/team names `text-xs text-muted-foreground` (wrap to 2 lines max), score `score-display` 40px (`text-2xl` for `15/30/40/AD` to stay inside the panel at 360px), centered, `tabular-nums`.
- **`+1` buttons:** two equal `Button variant="default" class="h-14 w-full text-base font-semibold"`, labels `score.point_a` / `score.point_b` (`+1 Team A` / `+1 Tim A`). Both use the same Cobalt fill (no colour bias toward a side). Disabled when `isComplete`. Every tap calls `applyPoint` locally.
- **Contextual hint line (single line, updates from state):**
  - Regular game before deuce: `score.live_points` → hidden to stay calm; show only `score.tiebreak_hint` (`Tiebreak to 7, win by 2.`) during a 7-point tiebreak, `score.super_tiebreak_hint` (`Super Tiebreak to 10, win by 2.`) during Set 3 super tiebreak, `score.golden_point_hint` when `Golden Point` config and both sides reached 40 (`3-3`), `score.advantage_hint` when `Advantage` config and both reached 40 (`3-3`).
  - Advantage state: net panel shows `AD` for the leading side and `40` for the trailing side; trailing side scores → back to `40 / 40`; leading side scores → game won.
- **`Undo`:** `Button variant="outline" class="min-h-[44px]"` with `Undo2` `16px` + `score.undo`, `aria-label={t('score.undo_aria')}`. Disabled when `pointHistory.length === 0`. One tap calls `undoPoint` and rolls back across game / set / super-tiebreak boundaries. No confirmation.
- **Transitions (no modal):** when a game or set completes, show a brief `Sonner` toast: `score.game_a` / `score.game_b` (`Game — Team A`), or `score.set_a` / `score.set_b` with `{n}` (`Set 2 — Team A`). The Sets chip strip updates immediately.
- **Completion state (`isComplete: true`):** replace the two `+1` buttons with a neutral result banner (`Card`-like well `bg-muted rounded-lg p-3 text-center`): winner line using `score.result_win` (`{team} win {score}`, e.g. `Raka & Andi win 6-4` or `... win 2-1`), sets chips remain above. `Save final score` becomes enabled. `Undo` stays enabled so the Host can reopen a just-finished match; undoing flips `isComplete` back to false and the `+1` buttons return.
- **Save actions (sticky footer):**
  - `Save progress` (`outline`, `h-12`): enabled when `pointHistory.length > 0` and the draft differs from the saved `scoreDetail`; persists `scoreDetail` (may be `isComplete: false`). Drawer stays open, toast `score.progress_saved`. Disabled when the draft is complete (use `Save final score` instead) or when `pointHistory.length === 0`.
  - `Save final score` (`primary`, `h-12`): enabled only when `isComplete === true`; persists, closes drawer, toast `score.saved`.
  - Footer stacks on `<380px` (`grid-cols-1 gap-2`) or uses 2 columns from `≥380px`; both buttons are always `≥48px` tall.
- **Closing with unsaved live points:** tapping `X` / scrim when the draft has unsaved points opens `AlertDialog` `score.discard_progress_title` (`Discard unsaved points?`) + `score.discard_progress_desc`; actions `score.keep_editing` (outline) / `score.discard` (destructive).
- **Editing completed live match:** opens in Live Point result state (buttons hidden, result banner shown, `Undo` available, `Save final score` disabled because no draft changes). Host can either `Undo` to fix a point (reopens live mode, then save progress/final) or switch to `Final Score` (discard dialog) to overwrite with quick set scores.

**B. `Final Score` mode (`entryMode: 'quick'`, fast numeric set entry)**

```text
+--------------------------------------------------+
| Score · Court 1 · Match #3                  [X]  |
| Tournament Padel · Best of 3 · Golden Point      |
| [      Live Point      |      Final Score     ]   |
+--------------------------------------------------+
| Set 1          [  6 ]  -  [  4 ]                  |  <- Input h-12 w-14 text-center text-base
| Set 2          [  3 ]  -  [  6 ]                  |     inputmode="numeric" maxlength="2"
| Set 3          [ 10 ]  -  [  7 ]                  |  <- 10-pt Super Tiebreak (only if 1-1)
|   └ score.set_3_super                              |
|   Tiebreak points (optional)                     |  <- only when regular set hits 6-6 / 4-4
|   [  7 ] - [  5 ]                                 |     (or 5-4 for Short Set)
+--------------------------------------------------+
| Result: Raka & Andi win 2-1                      |  <- neutral well, score.result_win
+--------------------------------------------------+
| [  Save final score (primary, disabled until valid)  ]
+--------------------------------------------------+
```

- **Rows:** `Set 1` (`score.set_n`) always visible. Two numeric `Input`s (`h-12 w-[56px] text-center text-base tabular-nums`, `inputmode="numeric"`, `maxlength="2"`) with a `-` separator; one row per set, no steppers needed (fast number-pad entry). Label left `w-20`, inputs right-aligned as a group so 3 rows line up on `360px`.
- **Format rules (mirror `parseQuickSetScores` exactly):**
  - `one_set`: 1 set; valid `6-0..6-4`, `7-5`, `7-6`. When input equals `7-6`, reveal the optional tiebreak row (`score.tiebreak_optional`) with 2 numeric inputs (`0–99`); leaving blank is valid.
  - `short_set`: 1 set; valid `4-0..4-2`, `5-3`, `5-4`; reveal optional tiebreak row at `5-4`.
  - `best_of_3`: Set 1 and Set 2 rows always visible. Set 3 row appears **only** when Set 1 and Set 2 split 1-1; hidden when either side wins 2-0. If `superTiebreakSet3 === true`, Set 3 is labelled `score.set_3_super` (`Set 3 · 10-pt Super Tiebreak`) and its inputs are tiebreak points (`first to 10, win by 2`, e.g. `10-7`, `12-10`); if `superTiebreakSet3 === false`, Set 3 is a regular 6-game set with the same optional 7-point tiebreak rule at 6-6.
  - Validation messages appear inline under the offending row (`text-xs text-destructive`): `score.quick_invalid_set` (`That's not a finished set score.`) with the helper `score.quick_hint_one` / `score.quick_hint_short`; for a `2-0` Bo3 without Set 2 filled, `score.quick_need_set2` (`Enter Set 2 to decide the match.`). Never show HTTP codes.
- **Live result preview:** neutral `bg-muted rounded-lg px-3 py-2.5` well above the footer. Shows `score.result_win` (`Result: Raka & Andi win 2-1` or `... 6-4`) or `score.result_draw` (`Result: Draw 12–12` if a quick draw is ever permitted) as soon as inputs form a valid result; otherwise shows the validation hint.
- **Save:** single full-width primary `Save final score` (`h-12`), disabled until valid. Persists `quickSets` (server sets `entryMode: 'quick'`, `isComplete: true`), closes drawer, toast `score.saved`.
- **Switch `Final Score` → `Live Point`:** always instant, no dialog; it opens a fresh live draft at `0-0` (or the saved live detail if one exists).

#### 9.4.3 Social Padel Score Drawer (`padel_social`)

Reuses the existing side-by-side Team A / Team B panels, `56×52px` `−`/`+` steppers, and sticky `Save score` / `Clear score` from Section 4.3 with these changes:

- **Fixed-total auto-complement:** when `scoringConfig.autoComplement === true` and `scheduleMode` is `americano` or `mexicano`, the panel starts at `0` and editing Team A sets Team B to `targetScore - Team A` (and vice-versa for whichever field the Host edited last). Use the existing `score.allow_override` switch (`Allow different total`) to unlock manual entry; when it is OFF and the sum does not match, show `score.must_sum` and keep Save disabled. Helper under the toggle while auto-fill is active: `score.auto_fill_hint` (`Team B fills in automatically (24 total points).`).
- **Quick-set pills:** replace the fixed badminton pills with target-derived values (tap sets that team's score; Team B auto-complements if active): target `16` → `8, 10, 12, 14`; `21` → `11, 15, 18, 19`; `24` → `12, 15, 18, 21`; `32` → `16, 20, 24, 28`; other custom targets → 4 evenly spaced values near the midpoint (rounded down).
- **Draws:** when scores are equal and `allowDraws` is true, Save is enabled and the drawer shows a neutral well with `Handshake` `16px` badge `live.draw` + `score.result_draw` (`Draw 12–12` / `Seri 12–12`) and the caption `score.draw_hint` (`Draws are allowed. Both teams keep their points.`). Do **not** show `score.no_tie`. When `allowDraws` is false (or sport is badminton outside Mexicano), keep the existing `score.no_tie` inline block (`Scores can't be tied.`).
- **Odd totals (e.g., 21) and `allow_overrides`:** fixed-total matches cannot tie; if the Host overrides the total and enters equal scores while `allowDraws` is true, it is saved as a draw.
- **Round-by-round / Full / Court queue Social Padel:** both panels are free-entry; any equal score is saved as a draw. `Clear score` keeps its confirm behavior when editing an existing score.

#### 9.4.4 Mexicano Live-Ranking Hint (Round 2+)

- **LivePage caption:** when `session.scheduleMode === 'mexicano'` and the current round number is `≥2`, render one non-sticky caption line directly below the session metadata line and above the first Court Card (and above the gender-fallback Alert when present):
  - `Info` icon (`14px`, `text-muted-foreground`, `aria-hidden="true"`) + `live.mexicano_hint` with `{n}` = current round.
  - Style: `flex items-center gap-1.5 text-xs text-muted-foreground px-0.5`; one line, may wrap to 2 lines at 360px; **not** a card, not a pill, not dismissible.
- **Host transition toast:** when the Host advances to the next round in a mexicano session, show `Sonner` toast `live.mexicano_toast` with `{n}` (`Round 3 paired from the live standings.`).
- **Why:** players see the same partners change round to round; one sentence explains that pairings come from current standings (`#1 + #4 vs #2 + #3`), so it does not look like a bug.
- Round 1 shows no hint (balanced random draw). Badminton sessions using Mexicano show the identical caption and toasts.
- **Read-Only** visitors see the same caption (no Host toast). No new layout shift above the court cards beyond one caption line.

#### 9.4.5 Read-Only Court Card Checklist
- Badminton: unchanged from Section 4.3.
- Social Padel: net digits, winner Cobalt highlight, neutral `Draw` badge when equal. No sets strip.
- Tournament Padel: live game in the net, sets chips strip, `● Playing` while live progress exists, `Final` + summary score when complete.
- Zero `Enter score`, `Edit score`, `Next match`, or sticky Host bars in the Read-Only DOM.

### 9.5 Sport-Adaptive Cost Splitter (`CostSplitterPage.svelte`)

Labels are derived from `session.sport`; SQLite/D1 columns `session_expenses.shuttlecock_mode`, `shuttlecock_qty`, and `shuttlecock_unit_price` are **never renamed** and Backup v1 stays untouched. Badminton keeps all existing `cost.*` keys and copy. When `session.sport === 'padel'`, the Costs card and Summary/Breakdown/Copy text switch to:

| Cost Splitter element | Badminton (existing) | Padel (`session.sport === 'padel'`) |
| :--- | :--- | :--- |
| Consumable section label | `cost.shuttle` (`Shuttlecocks` / `Shuttlecock`) | `cost.padel.balls` (`Padel balls` / `Bola padel`) |
| Mode toggle | `cost.by_piece` (`By piece`) \| `cost.by_tube` (`By tube`) | `cost.padel.by_piece` (`By piece` / `Per biji`) \| `cost.padel.by_can` (`By can` / `Per kaleng`); **default mode `Per can`** |
| Quantity label | `cost.qty_piece` / `cost.qty_tube` | `cost.padel.qty_piece` (`Balls used` / `Bola terpakai`) / `cost.padel.qty_can` (`Cans used` / `Kaleng terpakai`) |
| Unit price label | `cost.price_piece` / `cost.price_tube` | `cost.padel.price_piece` (`Price per ball` / `Harga per bola`) / `cost.padel.price_can` (`Price per can` / `Harga per kaleng`) |
| Extras label | `cost.extras` (`Extras (drinks, parking…)`) | `cost.padel.extras` (`Extras (racket rental, drinks…)` / `Tambahan (sewa raket, minum…)`) |
| Extras input placeholder | existing | `cost.padel.extra_placeholder` (`e.g. Racket rental` / `mis. Sewa raket`) |
| Breakdown / Copy Summary item text | `Shuttlecocks · 2 tubes` (existing format) | `Padel balls · 2 cans` / `Bola padel · 2 kaleng`, built from the active mode label + quantity, same layout as badminton |
| Currency, Court fee, totals, rounding, participants, `Paid`/`Unpaid`, `Exempt` | Unchanged | Unchanged |

- **Layout:** zero structural changes to the Costs card; only label strings and the Padel default mode (`by can`) change. Same `ToggleGroup` / stepper / Input sizes (`h-12`, `56×56px` steppers).
- **Summary `Card`, Participants `Card` (including the `Paid` / `Unpaid` / `Exempt` controls), and sticky `Copy Summary` CTA** keep their exact positions and Section 4.6 behavior.
- **Host-Only Multiple Payment Accounts (Section 7) is byte-for-byte unchanged:** the entire Transfer accounts section is not rendered and no `/api/payment-accounts` call fires when `!app.isHost`; locking Host mode clears `allAccounts`, `selectedAccountIds`, and `selectedAccounts` immediately. Padel labels never appear on or near payment-account fields.
- **Copy Summary** uses the same adaptive labels, so a Padel summary reads `Bola padel: 2 kaleng` (ID) instead of `Shuttlecock`.

### 9.6 Rankings, History & Public `/leaderboard/:clubId` — Sport Filter, Draws & Tournament Diffs

#### 9.6.1 Sport Filter (`Badminton | Padel`)
- **Component:** `SegmentedControl` / `ToggleGroup type="single"` with 2 equal segments `sport.badminton` | `sport.padel`, each `min-h-[44px]`, label `lb.filter_sport` (`Sport` / `Olahraga`), recessed `bg-muted p-1 rounded-lg` track. Never a third "All" segment; the two sports are always ranked separately.
- **API wiring:** `GET /api/stats/leaderboard?sport=badminton|padel` (and `clubId` when present), `GET /api/sessions?sport=badminton|padel` for History sessions. Never request or merge `sport=all` data into a filtered table.
- **Default value:** the selected club's `defaultSport` (`club.defaultSport`); if no club is selected/in scope, the active session's `sport`; otherwise `badminton`.
- **Persistence:** the chosen sport lives in component state and is **never reset** by the 5-second active-session poll, tab switches inside the same page, or session-picker changes. It resets only when the user explicitly changes the filter or reloads the page.

**Placement per screen:**

| Screen / Tab | Sport filter? | Behavior |
| :--- | :--- | :--- |
| `RankingPage` → `This session` | No | Single session already has a fixed sport; show sport in the metadata line and `lb.americano_note` / padel note adaptively |
| `RankingPage` → `All-time` | **Yes**, full-width above the table card | Loads `?sport=...`; default from selected club / active session / badminton |
| `HistoryPage` → `Sessions` | **Yes**, in the sticky filter bar (row 1 right) | Filters the list via `?sport=...`; combines with Club + Format |
| `HistoryPage` → `All-time ranking` | **Yes**, full-width above the table | Same as Ranking all-time |
| `ClubLeaderboardPage` → `All-time` | **Yes**, full-width under the 2-tab bar | Public Read-Only; default `club.defaultSport`; loads `?sport=...&clubId=:clubId` |
| `ClubLeaderboardPage` → `Session` | No | The session picker already lists all club sessions; each option and the session metadata line show its sport |
| `HistoryDetailPage` / `ShareRecapSheet` | No | Single session; sport is shown as metadata/pill |

**HistoryPage sticky filter wireframe (`360px`, 2 compact rows):**

```text
+--------------------------------------------------+
| [ All clubs            v ]   [ Badminton | Padel ]|  <- Row 1: Select flex-1 min-w-0 + segmented shrink-0
| [ All ] [ Doubles ] [ Singles ]           Reset   |  <- Row 2: existing Format ToggleGroup + Reset
+--------------------------------------------------+
```

- Row 1: `Club Select` flexes/truncates club names; sport segments use `text-[13px] font-semibold px-3` and stay `min-h-[44px]`. Row 2 wraps naturally if a translation is longer; never horizontal-scroll the page.

#### 9.6.2 Leaderboard Columns by Sport & Mode (`360px` first)

All tables stay inside a single `Card` with `divide-y` hairlines; headers use `lb.wins` (`W`), `lb.draws` (`D` / `S`), `lb.losses` (`L`), `lb.played` (`GP`), `lb.diff` (`+/-`), `lb.points` (`Pts`). Numbers right-aligned, `tabular-nums`. Row height `52px`; row tap still expands inline detail.

| Table | Columns at `360px` (fixed widths in px) | Columns added at `≥420px` | Expanded row detail |
| :--- | :--- | :--- | :--- |
| Standard / Badminton (no draws in data) | `#` w-8, Player flex, `W` w-8, `L` w-8, `+/-` w-12, Share w-11 (session tables only) | `GP` w-11 | existing `GP: n · PF–PA` |
| Social Padel — Round / Full / Queue | `#` w-8, Player flex, `W` w-8, `D` w-8, `L` w-8, `+/-` w-12, Share w-11 | `GP` w-11 | `GP: n · PF–PA` + `lb.row_draws` when `draws > 0` |
| Social Padel — Americano / Mexicano | `#` w-8, Player flex, `Pts` w-10, `+/-` w-11, `W` w-7, `D` w-7, Share w-11 | — (`Pts` is primary at all widths) | `Pts: n · PF–PA` + `lb.row_draws` when `draws > 0` |
| Tournament Padel | `#` w-8, Player flex, `W` w-7, `D` w-7, `L` w-7, `Set` w-11, Share w-11 | `Gm` w-11 (signed `gameDiff`) | `lb.row_sets`: `Sets 12–8 · Games 64–55` |
| All-time tables (Ranking, History, Leaderboard) | No per-row Share button, so: `#`, Player flex, `W`, `D`, `L`, `+/-` for Social/Rally (with `GP` hidden `<420px`); `W`, `D`, `L`, `Set`, `Gm` for Tournament (`Set` hidden `<380px`, both visible `≥420px`) | `GP`, `Gm` as noted | Row expand not required on all-time; footnote below table |

- **`D` column rule:** always rendered for `sport === 'padel'` tables (even before any draw), and rendered for Badminton only when at least one row has `draws > 0` (for example Badminton Mexicano where ties are allowed). Header uses `lb.draws` (`D` EN / `S` ID); cell shows the integer count; `0` renders as `0` in muted ink (consistent numeric columns), never a dash.
- **Draw rows:** no winner highlight; `W` / `L` counts unaffected; `D` increments; `winPct` still `round(wins / gamesPlayed * 100)`.
- **Tournament footnotes:** below the table show `lb.alltime_padel_tourney_note` (all-time) or `lb.padel_note` (Padel tabs where relevant), `text-xs text-muted-foreground`. Existing `lb.alltime_note` stays for Badminton Americano; `lb.alltime_linked` unchanged. On `ClubLeaderboardPage`, keep `lb.americano_note` only when the selected session is Americano/Mexicano.
- **Width check at `360px`** (card content `326px`): Social Round fixed `32+32+32+32+48+44 = 220px` → Player `~106px`; Social Americano fixed `32+40+44+28+28+44 = 216px` → Player `~110px`; Tournament fixed `32+28+28+28+44+44 = 204px` → Player `~122px`. All fit with zero horizontal overflow; player names use `truncate`.

#### 9.6.3 Session Metadata & Detail Presentation
- **HistoryPage session cards / Live header:** metadata line, sport first:
  - Badminton: `Badminton · Doubles · Mixed · 12 players`
  - Social Padel: `Padel · Americano · Doubles · 8 players` (or `Round by round`, `Court queue`, `Full schedule`)
  - Mexicano: `Padel · Mexicano · Doubles · 8 players`
  - Tournament Padel: `Padel · Tournament · 1 Set · 8 players` (or `Short Set`, `Best of 3`)
  - `text-sm text-muted-foreground truncate` inside existing rows; sport first guarantees it survives truncation. Existing schedule-mode `Badge` on History cards stays (now also supports `Mexicano`).
- **`ClubLeaderboardPage` session picker options:** option meta becomes `{sport label} · {date}` for completed sessions and `Live · {sport label} · {date}` for the active session (e.g., `Padel · 16 Dec`, `Live · Padel · 16 Dec`). Option main label stays `session.title`. No change to the 5-session limit, `clubId` isolation, or active-first auto-selection.
- **`ClubLeaderboardPage` Session tab header:** add sport to the metadata line beside the title/date (`Padel · Doubles · 16 Dec` / `Badminton · Doubles · 16 Dec`) so a shared recap never hides which sport it belongs to. Top `Share recap` CTA and per-row `44×44px` Share button stay unchanged and work for both sports.
- **`ClubLeaderboardPage` All-time empty states:** if the club has 0 sessions at all → existing `lb.no_club_sessions` single card (filter still visible so the user can switch sport); if the selected sport has no scored sessions but another sport does → single `Card` (`p-6 text-center`) with `lb.empty_sport` (`No finished matches for this sport yet.`). Never show a broken empty table.
- **`HistoryDetailPage`:** Summary card metadata includes sport + scoring (`Padel · Tournament · Best of 3 · Golden Point` / `Padel · Social Padel · Americano · 24 pts`). Rounds/Match rows: Social Padel shows `12–12` neutral with `Draw` badge when equal; Tournament Padel shows compact set line `6-4 · 3-6 · 10-7` (winner side of each set semibold, overall winner Cobalt) instead of a single point score; `cost.split` button and `Share recap` CTA unchanged. The per-court filter strip (`All courts | Court 1 | Court 2…`) keeps working for `per_court_queue`.

### 9.7 CourtMatch `ShareRecapSheet` 9:16 — Sport & Mode Adaptive Card

All 4 styles (`Noir Volt`, `Blaze Heat`, `Aqua Glass`, `Score Card`), 2 backgrounds (`Poster`, `Transparent Overlay`), the `9:16` (`1080×1920`) canvas size, safe zones, player selector, and Web Share / Save PNG actions are unchanged. Only text/stat content adapts from `snapshot.session.sport`, `scoringMode`, and `scheduleMode`.

#### 9.7.1 Brand & Sport Pill
- **Watermark:** `CourtMatch` plain wordmark (replaces old brand) in every style/background, inside existing safe-zone placement.
- **Sport & mode pill (single pill, text only, no emoji):**

| Session | Pill key | Rendered text |
| :--- | :--- | :--- |
| `sport === 'badminton'` | `recap.pill.badminton` | `BADMINTON` |
| `padel_social` + `scheduleMode === 'americano'` | `recap.pill.padel_americano` | `PADEL · AMERICANO` |
| `padel_social` + `scheduleMode === 'mexicano'` | `recap.pill.padel_mexicano` | `PADEL · MEXICANO` |
| `padel_social` + `round_by_round` / `full_schedule` (incl. court queue) | `recap.pill.padel_social` | `PADEL · SOCIAL` |
| `scoringMode === 'padel_tournament'` (any schedule mode) | `recap.pill.padel_tourney` | `PADEL · TOURNEY` |

#### 9.7.2 Stats & Copy per Scoring Mode

| Card element | Badminton / Social Padel | Tournament Padel |
| :--- | :--- | :--- |
| Record string | `{wins}W–{draws}D–{losses}L`; omit the `D` segment when `draws === 0` (existing `4W–1L` form) | Same record rule |
| Headline stats | Win rate %, Total pts (`recap.stat.americano_pts`) or Points (`recap.stat.points`), Point diff (`recap.stat.diff`), Avg / match | Win rate %, `Sets won` (`recap.stat.sets_record`, value `14–8`), `Set diff` (`recap.stat.set_diff`, signed `+6`), `Games won` (`recap.stat.games_record`, value `86–70`), `Game diff` (`recap.stat.game_diff`, signed `+16`) |
| Match form chips | Existing per-match points (`21–15`) | `one_set` / `short_set`: compact set score e.g. `W 6-4`, `L 4-6`, `D 5-5`; `best_of_3`: sets won e.g. `W 2-1`, `L 0-2` |
| Clutch / biggest win | Existing definitions | `clutchestWin` counts tiebreak sets (`7-6`, `5-4` for Short Set) or 2-game margins (`7-5`, `6-4`); biggest win by game/set margin |
| Draw display | Existing `recap.word.draw` (`Draw` / `Seri`) chip in form list | Same |

- **Zero Badminton-only copy on Padel cards:** the word "shuttlecock"/"shuttle" must not appear; stats for Padel use the labels above; the 7 existing bilingual `vibeKey` titles/subs stay generic (e.g., `Smash Machine`, `Point Hunter`) and apply to both sports.
- **Tournament stat line order:** on narrow lower-third styles (`Blaze Heat` overlay, `Aqua Glass` dock) drop duplicate `Avg / match` and keep at most 4 stat cells per row: `Win rate`, `Sets won`, `Set diff`, `Games won` (with `Game diff` appended to the Games value as `86–70 (+16)`), so no text overlaps at `1080×1920` when rendered at preview scale.
- **Export filename:** `courtmatch-recap-<player-slug>-<style>-<background>.png` (e.g., `courtmatch-recap-raka-noir_volt-poster.png`).
- **Entry points unchanged:** `RankingPage` This session, `HistoryDetailPage`, and `/leaderboard/:clubId` Session tab top CTA + per-row `44×44px` Share button. Read-Only recap remains zero-PIN.

### 9.8 Bilingual i18n Keys — Exact EN / ID Values

**Updated existing key (1):**

| Key | EN | ID |
| :--- | :--- | :--- |
| `app.name` | CourtMatch | CourtMatch |

**New keys (plain text, zero `{@html}`, zero emoji, 100% EN/ID parity):**

| Key | EN | ID |
| :--- | :--- | :--- |
| `app.tagline` | Badminton & Padel matchmaker | Pembuat match badminton & padel |
| `sport.badminton` | Badminton | Badminton |
| `sport.padel` | Padel | Padel |
| `roster.club_sport` | Main sport | Olahraga utama |
| `roster.club_sport_help` | Default for new sessions. Existing sessions keep their sport. | Default untuk sesi baru. Sesi lama tidak berubah. |
| `setup.sport` | Sport | Olahraga |
| `setup.scoring_style` | Scoring style | Gaya skor |
| `setup.scoring_social` | Social Padel | Social Padel |
| `setup.scoring_tournament` | Tournament Padel | Tournament Padel |
| `setup.rules_updated` | Rules updated for {sport}. | Aturan {sport} diterapkan. |
| `setup.social_auto_hint` | Team B fills in automatically when playing Americano or Mexicano. | Tim B terisi otomatis di Americano atau Mexicano. |
| `setup.social_draw_hint` | Draws are allowed for even totals. | Seri diperbolehkan untuk total genap. |
| `setup.match_format` | Match format | Format pertandingan |
| `setup.format_short` | Short Set (4 games) | Short Set (4 game) |
| `setup.format_one` | 1 Set (6 games) | 1 Set (6 game) |
| `setup.format_bo3` | Best of 3 | Best of 3 |
| `setup.format_short_hint` | First to 4 games. At 4-4, a 7-point tiebreak decides the set. | Menang 4 game. Di 4-4, tiebreak 7 poin menentukan set. |
| `setup.format_one_hint` | First to 6 games. At 6-6, a 7-point tiebreak decides the set. | Menang 6 game. Di 6-6, tiebreak 7 poin menentukan set. |
| `setup.format_bo3_hint` | First to 2 sets. Every set uses 6-game rules with a 7-point tiebreak at 6-6. | Menang 2 set. Tiap set pakai aturan 6 game dengan tiebreak 7 poin di 6-6. |
| `setup.deuce_rule` | At 40-40 | Saat 40-40 |
| `setup.deuce_golden` | Golden Point | Golden Point |
| `setup.deuce_advantage` | Advantage | Advantage |
| `setup.deuce_golden_hint` | Next point wins the game. | Poin berikutnya memenangkan game. |
| `setup.deuce_advantage_hint` | Win the game by 2 points. | Menang game harus unggul 2 poin. |
| `setup.super_tiebreak` | 10-point Super Tiebreak in Set 3 | Super Tiebreak 10 poin di Set 3 |
| `setup.super_tiebreak_hint` | If tied 1-1, Set 3 becomes a 10-point tiebreak. | Jika imbang 1-1, Set 3 jadi tiebreak 10 poin. |
| `setup.review_scoring` | Scoring | Skor |
| `mode.mexicano` | Mexicano | Mexicano |
| `mode.mexicano_desc` | Round 2+ pairings follow the live standings. | Pasangan Ronde 2+ mengikuti klasemen sementara. |
| `mode.mexicano_disabled` | Doubles only | Khusus doubles |
| `mode.mexicano_reverted` | Singles selected. Switched to Americano. | Singles dipilih. Beralih ke Americano. |
| `mode.americano_desc_tourney` | Rotating partners, tournament scoring. | Partner bergilir, skor turnamen. |
| `live.draw` | Draw | Seri |
| `live.mexicano_hint` | Round {n} pairings: #1 + #4 vs #2 + #3 from the live standings. | Pasangan Ronde {n}: #1 + #4 vs #2 + #3 dari klasemen sementara. |
| `live.mexicano_toast` | Round {n} paired from the live standings. | Ronde {n} dipasangkan dari klasemen sementara. |
| `score.mode_live` | Live Point | Poin Langsung |
| `score.mode_final` | Final Score | Skor Akhir |
| `score.point_a` | +1 Team A | +1 Tim A |
| `score.point_b` | +1 Team B | +1 Tim B |
| `score.undo` | Undo | Urungkan |
| `score.undo_aria` | Undo last point | Urungkan poin terakhir |
| `score.save_progress` | Save progress | Simpan progres |
| `score.save_final` | Save final score | Simpan skor akhir |
| `score.progress_saved` | Progress saved | Progres tersimpan |
| `score.golden_point_hint` | Golden Point: next point wins the game. | Golden Point: poin berikutnya menang game. |
| `score.advantage_hint` | Advantage: win the game by 2 points. | Advantage: menang game harus unggul 2 poin. |
| `score.tiebreak_hint` | Tiebreak to {n}, win by 2. | Tiebreak ke {n}, harus unggul 2 poin. |
| `score.super_tiebreak_hint` | Super Tiebreak to {n}, win by 2. | Super Tiebreak ke {n}, harus unggul 2 poin. |
| `score.game_a` | Game — Team A | Game — Tim A |
| `score.game_b` | Game — Team B | Game — Tim B |
| `score.set_a` | Set {n} — Team A | Set {n} — Tim A |
| `score.set_b` | Set {n} — Team B | Set {n} — Tim B |
| `score.result_win` | {team} win {score} | {team} menang {score} |
| `score.result_draw` | Draw {score} | Seri {score} |
| `score.auto_fill_hint` | Team B fills in automatically ({total} total points). | Tim B terisi otomatis (total {total} poin). |
| `score.draw_hint` | Draws are allowed. Both teams keep their points. | Seri diperbolehkan. Poin kedua tim tetap dihitung. |
| `score.discard_live_title` | Switch to final score? | Beralih ke skor akhir? |
| `score.discard_live_desc` | Live point-by-point progress will be replaced. | Progres poin langsung akan diganti. |
| `score.keep_live` | Keep live points | Tetap poin langsung |
| `score.switch_final` | Switch to final score | Beralih ke skor akhir |
| `score.discard_progress_title` | Discard unsaved points? | Buang poin yang belum disimpan? |
| `score.discard_progress_desc` | Your live points haven't been saved yet. | Poin langsung belum disimpan. |
| `score.keep_editing` | Keep editing | Lanjut isi |
| `score.discard` | Discard | Buang |
| `score.set_n` | Set {n} | Set {n} |
| `score.set_3_super` | Set 3 · 10-pt Super Tiebreak | Set 3 · Super Tiebreak 10 poin |
| `score.tiebreak_optional` | Tiebreak points (optional) | Poin tiebreak (opsional) |
| `score.quick_hint_one` | Final set score. e.g. 6-4, 7-5, 7-6 | Skor akhir set. mis. 6-4, 7-5, 7-6 |
| `score.quick_hint_short` | Final set score. e.g. 4-2, 5-3, 5-4 | Skor akhir set. mis. 4-2, 5-3, 5-4 |
| `score.quick_invalid_set` | That's not a finished set score. | Itu belum skor set yang sah. |
| `score.quick_need_set2` | Enter Set 2 to decide the match. | Isi Set 2 untuk menentukan pemenang. |
| `cost.padel.balls` | Padel balls | Bola padel |
| `cost.padel.by_piece` | By piece | Per biji |
| `cost.padel.by_can` | By can | Per kaleng |
| `cost.padel.qty_piece` | Balls used | Bola terpakai |
| `cost.padel.qty_can` | Cans used | Kaleng terpakai |
| `cost.padel.price_piece` | Price per ball | Harga per bola |
| `cost.padel.price_can` | Price per can | Harga per kaleng |
| `cost.padel.extras` | Extras (racket rental, drinks…) | Tambahan (sewa raket, minum…) |
| `cost.padel.extra_placeholder` | e.g. Racket rental | mis. Sewa raket |
| `lb.filter_sport` | Sport | Olahraga |
| `lb.draws` | D | S |
| `lb.sets_diff` | Set +/- | Set +/- |
| `lb.games_diff` | Game +/- | Game +/- |
| `lb.row_sets` | Sets {won}–{lost} · Games {gw}–{gl} | Set {won}–{lost} · Game {gw}–{gl} |
| `lb.row_draws` | Draws: {n} | Seri: {n} |
| `lb.empty_sport` | No finished matches for this sport yet. | Belum ada match selesai untuk olahraga ini. |
| `lb.padel_note` | Padel is ranked separately from badminton. Draws count in D, not W or L. | Padel dihitung terpisah dari badminton. Seri masuk kolom S, bukan W atau L. |
| `lb.alltime_padel_tourney_note` | Tournament Padel counts wins, then set and game difference. | Tournament Padel dihitung dari menang, lalu selisih set dan game. |
| `recap.pill.badminton` | BADMINTON | BADMINTON |
| `recap.pill.padel_social` | PADEL · SOCIAL | PADEL · SOCIAL |
| `recap.pill.padel_americano` | PADEL · AMERICANO | PADEL · AMERICANO |
| `recap.pill.padel_mexicano` | PADEL · MEXICANO | PADEL · MEXICANO |
| `recap.pill.padel_tourney` | PADEL · TOURNEY | PADEL · TOURNEY |
| `recap.stat.sets_record` | Sets won | Set menang |
| `recap.stat.set_diff` | Set diff | Selisih set |
| `recap.stat.games_record` | Games won | Game menang |
| `recap.stat.game_diff` | Game diff | Selisih game |

**Existing keys reused as-is (no wording change needed):** `nav.*`, `lock.*`, `common.*`, `auth.*`, `format.doubles`, `format.singles`, `setup.format`, `setup.schedule_mode`, `setup.target_americano`, `setup.target_custom`, `setup.review`, `setup.generate`, `setup.start_session`, `mode.round`, `mode.round_desc`, `mode.court_queue`, `mode.court_queue_desc`, `mode.court_queue_disabled`, `mode.full`, `mode.full_desc`, `mode.americano`, `mode.americano_desc`, `live.status_pending`, `live.status_playing`, `live.status_done`, `live.enter_score`, `live.edit_score`, `live.court`, `live.round`, `score.title`, `score.save`, `score.saved`, `score.clear`, `score.no_tie`, `score.must_sum`, `score.allow_override`, `cost.title`, `cost.currency`, `cost.court_fee`, `cost.shuttle`, `cost.by_piece`, `cost.by_tube`, `cost.qty_piece`, `cost.qty_tube`, `cost.price_piece`, `cost.price_tube`, `cost.extras`, `cost.copy`, `cost.transfer_*`, `payment_accounts.*`, `lb.all_time`, `lb.tab_session`, `lb.select_session`, `lb.no_club_sessions`, `lb.americano_note`, `lb.alltime_note`, `lb.alltime_linked`, `lb.empty`, `recap.title`, `recap.empty`, `recap.word.draw`, `recap.stat.record`, `recap.stat.win_rate`, `recap.stat.points`, `recap.stat.americano_pts`, `recap.stat.diff`, `recap.stat.avg`, `recap.stat.matches`, `hist.*`, `backup.*`, `about.license`, `about.source`, `about.mit`, `about.report`.

### 9.9 Edge States, Privacy & QA Acceptance Checklist

| # | State / Edge Case | Expected UI Behavior |
| :--- | :--- | :--- |
| 1 | Legacy club / session without `sport` or `defaultSport` (pre-`0004`) | Treated as `badminton` everywhere: wizard preselects Badminton, session cards show `Badminton · …`, all-time filter defaults Badminton, Share Recap pill `BADMINTON`. No blank label or undefined text. |
| 2 | Import Backup v1 with `app: 'badminton-random-match'` or missing sport fields | Same as #1; import success toast unchanged; no sport error surfaced. |
| 3 | Switch Sport in Step 2 from Badminton to Padel (and back) | Instant reset of sport-dependent fields to that sport's defaults (table 9.3.1), no confirmation dialog, toast `setup.rules_updated`; players, courts, gender rule, skill/avoid/bench switches, and title preserved. |
| 4 | Padel + `Singles` + `Mexicano` | Mexicano card disabled with `mode.mexicano_disabled`; if Mexicano was selected before switching to Singles, auto-revert to `Americano` + toast `mode.mexicano_reverted`. Save payload never sends `scheduleMode: 'mexicano'` with `singles`. |
| 5 | Padel + `Mexicano` + `courtCount = 1` | Mexicano is a schedule card, not Court queue; it remains selectable with 1 court (no `2+ courts` guard). Court queue keeps its own `2+ courts` guard. |
| 6 | Club `defaultSport` changed in Edit Club while old sessions exist | Old sessions keep their sport and appear under that sport's filter; only future wizard defaults change. |
| 7 | Social Padel Americano/Mexicano, Host taps `+` on Team A | Team B auto-fills `target - Team A` while `Allow different total` is OFF; sum never exceeds target; turning override ON unlocks manual entry and sum validation. |
| 8 | Social Padel even total draws (e.g. `12–12` of `24`) | Allowed when `allowDraws: true`: Save enabled, drawer shows neutral Draw well (`score.result_draw` + `score.draw_hint`), Court Card shows stacked `12 / 12` neutral + `Draw` badge, no Cobalt winner highlight, standings `D`/`S` increments, recap shows `D` in record and Draw chip. |
| 9 | Social Padel with `allowDraws: false` (or badminton non-Mexicano) | Equal scores blocked with `score.no_tie`, Save disabled, no Draw badge ever rendered. |
| 10 | Badminton Mexicano draw | Allowed like Padel Social; `D` column appears dynamically once any player has `draws > 0`; otherwise Badminton tables keep the compact W/L layout. |
| 11 | Tournament Padel `Live Point` unscored (`0-0`) | `Save progress` disabled; closing drawer needs no confirm; card stays `Not started`. |
| 12 | Tournament Padel live progress saved mid-match | API keeps `isComplete: false`; Court Card shows net current game (`30 / 15`), sets strip (`6-4 · 2-1`), header `● Playing`; row does not yet count in standings; Read-Only viewers see it on the next 5s poll. |
| 13 | Tournament Padel live point completed | `+1` buttons replaced by result well; `Save final score` enabled; `Undo` still available to reopen the last point; toast for Game/Set transition only, no modal. |
| 14 | Tournament Padel `Final Score` invalid input (`5-3` in 1 Set, `6-5`, `8-6`, missing Set 2) | Inline `score.quick_invalid_set` / `score.quick_need_set2`, Save disabled, no API call; valid examples per format shown as helper. |
| 15 | Best of 3 with `superTiebreakSet3: false` | Set 3 row label is `Set 3` (regular 6-game rules + optional tiebreak at 6-6), never `Set 3 · 10-pt Super Tiebreak`. |
| 16 | Switch `Live Point` → `Final Score` with entered points | Confirm `AlertDialog` (`score.discard_live_title`); cancel keeps live draft untouched; confirm only clears the local draft (saved server state unchanged until Save). |
| 17 | Editing a completed live tournament match | Opens result state; `Undo` reopens live mode; or switch to Final Score with discard dialog to overwrite. Editing a quick-saved match opens `Final Score` prefilled. |
| 18 | Mexicano Round 1 vs Round 2+ | Round 1 shows no pairing hint; Round 2+ shows one caption `live.mexicano_hint` with current round number on LivePage; Host advance shows toast `live.mexicano_toast`. |
| 19 | Cost Splitter on Padel session | Labels `Padel balls`, `By piece` / `By can` (default `By can`), adaptive quantity/price labels, extras `(racket rental, drinks…)` + placeholder `e.g. Racket rental`; Copy Summary uses Padel words; Read-Only renders zero Transfer accounts and makes zero `/api/payment-accounts` requests. |
| 20 | Sport filter on Rank/History/Public Leaderboard, 5s polling | Selection sticks across poll ticks and session-picker changes; Public Leaderboard defaults to `club.defaultSport`; switching to a sport with no scored data shows `lb.empty_sport` card; filter never mixes point totals between Badminton and Padel. |
| 21 | Public `/leaderboard/:clubId` with Padel recent session (ended or live) | Session picker shows up to 5 club sessions across sports, each with sport in meta; Session tab shows sport metadata and 44px `Share recap` CTAs; ShareRecapSheet shows `PADEL · …` pill, `CourtMatch` watermark, accurate W-D-L/sets/games, zero "shuttlecock" copy, zero PIN/401/payment-account calls. |
| 22 | 360px / 375px width | Step 2 (5 mode cards, 4 target presets, Deuce toggle), Step 3 review values, Score Drawer (mode toggle, `+1` panels, Set rows), Cost Splitter, 2-row History filter, all tables, and Share Recap sheet render with zero horizontal overflow, zero console/CSP errors, and every interactive target `≥44×44px`. |
| 23 | Read-Only on any Padel session | Sees sport metadata, live game/sets or scores, Draw badges, Mexicano hint, final recap cards; zero Host footers, zero Score Drawers, zero Cost Splitter/PIN chrome in DOM. |

**Design handoff for `ZAY-68` (Frontend) & `ZAY-70` (QA):** implement the 5 custom controls above with existing shadcn-svelte primitives only (`ToggleGroup`, `RadioGroup`, `Input`, `Switch`, `Badge`, `AlertDialog`, `Drawer`, `Sonner`), reuse `SegmentedControl` / `Select` wrappers already in the project, and add Playwright assertions at `360px` and `375px` for: sport reset toast, Mexicano Singles guard, Social auto-complement + draw card, Tournament live point + set strip + Undo + Save progress, Quick Final Set validation, Cost Splitter Padel labels with Read-Only privacy, sport filter persistence across polling, and `PADEL · …` recap pill with `CourtMatch` watermark.
