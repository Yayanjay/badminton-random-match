# CourtMatch — Badminton Live Court Scoreboard & Umpire UI/UX Specification

**Ticket:** `ZAY-78` · **Branch:** `feat/badminton-umpire-scoreboard`  
**Technical Spec:** [`../UMPIRE_SCOREBOARD_SPEC.md`](../UMPIRE_SCOREBOARD_SPEC.md) · **Design System:** [`./DESIGN_SYSTEM.md`](./DESIGN_SYSTEM.md)  
**Scope:** Badminton (`sport === 'badminton'`), Doubles (2v2) & Singles (1v1), Multi-Court (1–6 courts), Option A Session Umpire PIN  
**Stack:** Svelte 5 + Tailwind CSS + `shadcn-svelte` + Lucide Icons + Custom Inline SVG Shuttlecock

> **Strict Anti-Slop & Governance Guardrails:**
> - **Zero Unicode emojis** (`🏸`, `🔒`, `🏆`, `⚠️`, `🔄`) as UI chrome anywhere. Use Lucide icons (`lucide-svelte`) and the single custom inline SVG shuttlecock specified in Section 6.
> - **Zero HTTP status codes or dev jargon** in user-facing copy (never display `401`, `403`, `409`, `429`, `ETag`, or `revision`).
> - **Zero decorative pill spam** (no `"All synced"`, `"HD 1080P"`, or fake HUD overlays).
> - **Touch target floor:** Every interactive button/control must be **≥44×44px** (`min-h-11 min-w-11`) with **≥8px** gap between adjacent controls.
> - **Tabular numerals:** `tabular-nums` on all scores, timers, rally counts, and court numbers.

---

## 1. End-to-End Multi-Court User Flow

```mermaid
flowchart LR
    Host["Host on LivePage\n(Badminton Session)"] -->|"Tap Umpire button"| Sheet["UmpireControlSheet\nEnable/Rotate/Disable PIN\nCopy Court 1..N Links"]
    Sheet -->|"Share Umpire Link + PIN"| Unlock["/umpire/:sid/court/:n\nCourt Picker + PIN Pad"]
    Sheet -->|"Share Scoreboard Link\n(No PIN)"| Public["/scoreboard/:sid/court/:n\nPublic TV/Tablet Display"]
    Unlock -->|"Valid PIN -> brm_umpire cookie"| Umpire["Full-Screen Umpire Scoreboard\nTap +1, Undo, Swap, Timer, Finish"]
    Host -->|"Host cookie auto-unlocks"| Umpire
    Umpire -->|"PATCH live-score\nPOST finish-live"| Sync["Live Session & Auto-Advance\nto Next Match on Court N"]
    Sync -->|"1.5-2s ETag Poll"| Public
```

### Route Visibility & Chrome Rules
- **Single-job screens:** `/umpire/:sessionId/court/:courtNumber` and `/scoreboard/:sessionId/court/:courtNumber` are **dedicated full-screen views**.
- **No `BottomNav`:** Never render the 5-tab `BottomNav` on `/umpire/...` or `/scoreboard/...`.
- **No duplicate headers:** The unlocked Umpire Scoreboard and Public Scoreboard hide the standard app `TopBar` and use their own minimal floating/recessed court chrome.

---

## 2. Host Umpire Controls (on `LivePage` — Badminton Sessions Only)

### 2.1 Entry Point on `LivePage`
- **Visibility:** Render **only** when `app.isHost === true` AND `snapshot.session.sport === 'badminton'` AND `snapshot.session.status === 'active'`. Never render for Read-Only visitors or Padel sessions.
- **Placement:** Inside the existing Session Header action row on `LivePage.svelte` (alongside `Session link` (`Link2`) and `Cost` (`Receipt`)), as a compact `44×44px` outline button (`sm:px-3.5` with text label on `≥640px`):
  - **Icon:** `TabletSmartphone` (`16px`, `stroke-width: 1.75`)
  - **Label (`sm+`):** `"Umpire"` / `"Wasit"` (`aria-label` always set for mobile icon-only)
  - **Active Status Dot:** When `snapshot.session.umpireEnabled === true`, render a `6px` **Shuttle Volt** (`#B8E635`, `ring-1 ring-slate-900/20`) dot at the top-right corner of the button so the Host can see at a glance that Umpire Mode is active.
  - **Zero-overflow check (`360px`):** 3 icon-only `44px` buttons (`132px + 12px` gaps = `144px`) leave `≥180px` for the truncated session title (`min-w-0 flex-1`).

### 2.2 `UmpireControlSheet` (`Sheet` on `<480px` / `Dialog` on `≥480px`)

```text
+--------------------------------------------------+
| Umpire & Court Scoreboards                   [X] |
+--------------------------------------------------+
| [ STATE A: DISABLED ]                            |
| Let umpires score courts 1-N on their own phone  |
| without accessing Host settings or payments.     |
|                                                  |
| Custom PIN (optional, 4-6 digits)                |
| [ Leave blank for auto 4-digit PIN             ] |
|                                                  |
| [          Enable umpire mode (Primary)        ] |
+--------------------------------------------------+

+--------------------------------------------------+
| Umpire & Court Scoreboards                   [X] |
+--------------------------------------------------+
| [ STATE B: ENABLED ]                             |
| +----------------------------------------------+ |
| | Session umpire PIN                  Active ● | |
| |                                              | |
| |   4  8  2  1                     [ Copy PIN ]| |
| |   Shown once — share now or generate new.    | |
| +----------------------------------------------+ |
| [  New PIN (outline)  ] [ Disable (destructive)] |
|                                                  |
| Court links                                      |
| +----------------------------------------------+ |
| | Court 1          [ Umpire ]  [ Scoreboard ]  | |
| |----------------------------------------------| |
| | Court 2          [ Umpire ]  [ Scoreboard ]  | |
| +----------------------------------------------+ |
+--------------------------------------------------+
```

#### Behavioral & Security UX Details
1. **PIN Length Alignment:** Matches `UMPIRE_SCOREBOARD_SPEC.md` §5 (`4–6` numeric digits, `inputmode="numeric"`, `maxlength="6"`, `font-size: 16px` to prevent iOS zoom). If left blank on enable, the server generates a random 4-digit PIN.
2. **One-Time Plaintext Display (Security Alignment):**
   - Immediately after `POST /api/sessions/:id/umpire-pin` returns `{ enabled: true, pin: "4821" }`, display the PIN in `28px/800 tabular-nums tracking-[0.25em]` inside a recessed `bg-muted rounded-xl p-4` well, paired with a **`Copy PIN`** button (`Copy` icon, `h-11 min-w-[44px]`) that copies the raw digits and triggers a `Sonner` toast (`"Umpire PIN copied"`).
   - **After Page Reload / Re-open (plaintext not stored on server):** If `session.umpireEnabled === true` but the local tab no longer holds the plaintext PIN in memory, display masked dots (`• • • •`), hide the `Copy PIN` button, and show a calm helper line: `"PIN is active. For security, tap New PIN to generate a fresh code."`
3. **Regenerate (`New PIN`) & Disable (`Disable PIN`):**
   - Both trigger a `ConfirmDialog` (`AlertDialog`) because rotating/disabling increments `umpire_pin_version` and immediately locks out connected umpire devices:
     - **New PIN confirm:** `"Generate a new umpire PIN? Connected umpires will need to unlock again."`
     - **Disable confirm:** `"Turn off umpire mode? All umpire devices will be locked out immediately."`
4. **Per-Court Link Rows (`1..session.courtCount`):**
   - Single `Card` with `divide-y divide-border` (zero nested cards). Each row is `min-h-[60px] px-3.5 py-2.5 flex items-center justify-between gap-2`.
   - Left: **`Court {n}`** (`15px/600 tabular-nums`).
   - Right: two `h-11` (`44px`) outline buttons (`gap-2`):
     - **`Umpire`** (`Link2` `15px` icon): copies `${origin}/umpire/${sessionId}/court/${n}` → toast `"Court {n} umpire link copied"`.
     - **`Scoreboard`** (`Monitor` `15px` icon): copies `${origin}/scoreboard/${sessionId}/court/${n}` → toast `"Court {n} scoreboard link copied"`.
   - **Clipboard fallback:** Reuse `copyTextToClipboard`; if blocked by browser permissions, show selectable `<textarea readonly>` inside the sheet with `"Select and copy the link below."`.

---

## 3. Umpire Unlock & Court Picker (`/umpire/:sessionId/court/:courtNumber`)

When an umpire opens `/umpire/:sessionId/court/:courtNumber` without a valid `brm_umpire` cookie for that `(sessionId, courtNumber)` (and without a `brm_host` cookie), render the focused PIN Unlock screen.

### 3.1 Layout & Visual Hierarchy (`360px`–`480px` centered, `max-w-md mx-auto`)
- **Minimal Top Bar (`h-14 px-4 flex items-center justify-between border-b border-border bg-card`):**
  - Left: Back button (`ArrowLeft`, `44×44px`) to `/` + `"CourtMatch"` (`16px/700`).
  - Right: `ID | EN` locale toggle (`min-h-[44px]`).
- **Tier 1 — Court Identity & Switcher:**
  - Centered **Court Badge:** `inline-flex items-center gap-1.5 rounded-full border border-primary-border bg-primary-soft px-3.5 py-1 text-sm font-bold text-primary-ink tabular-nums` → `"Court {N}"`.
  - Session Title (`h1`, `22px/700`, centered, truncated cleanly to 2 lines max).
  - **Quick Court Switcher (`session.courtCount > 1`):**
    - Label: `"Select court"` (`12px/500 text-muted-foreground`).
    - Horizontal flex-wrap / scrollable button strip (`gap-2`), one button per court `1..courtCount` (`min-h-[44px] min-w-[48px] px-3 rounded-lg text-sm font-semibold tabular-nums`):
      - Active court: `bg-primary text-primary-foreground`
      - Other courts: `bg-card border border-border text-foreground hover:bg-muted`
    - Tapping another court updates the route to `/umpire/:sessionId/court/:newCourt` immediately before unlocking (clears any stale wrong-PIN error).
- **Tier 2 — Numeric PIN Entry:**
  - **PIN Display Row:** 6 dot/box slots (`h-12`, filled dot `bg-primary` for entered digits, `border-border` for empty; supports 4–6 digits).
  - **3×4 Tactile Keypad (`grid-cols-3 gap-2.5`):** Keys `1–9`, `Clear` (`X` / text), `0`, `Backspace` (`Delete` icon). Every key `h-14` (`56px`), `text-xl font-semibold tabular-nums`, `bg-card border border-border rounded-xl active:bg-muted`. Also listens to physical keyboard `0–9`, `Backspace`, and `Enter`.
  - **Primary CTA:** Full-width `Button` (`h-12`, `variant="default"`) → **`Unlock Court {N}`** (disabled until `pin.length >= 4`; shows spinner + `"Checking…"` during submit).
- **Tier 3 — Read-Only Escape Hatch:**
  - Centered ghost link button (`min-h-[44px] text-sm text-muted-foreground`): `Monitor` icon + `"Open read-only scoreboard"` → navigates to `/scoreboard/:sessionId/court/:courtNumber`.

### 3.2 Error & Guard States

| Condition | UI Treatment | Primary Action |
| :--- | :--- | :--- |
| **Wrong PIN** (`INVALID_PIN`) | Inline `Alert variant="destructive"` above keypad: `"Wrong umpire PIN. Try again."` Clears digits, keeps keypad active. | Re-enter PIN |
| **Too Many Tries** (`RATE_LIMITED`) | Replaces keypad with `Alert variant="destructive"`: `"Too many tries. Try again in {minutes} min."` | `"Open read-only scoreboard"` |
| **PIN Disabled** (`!session.umpireEnabled`) | Replaces keypad with `Alert variant="warning"`: `"Umpire mode is off for this session. Ask the host to enable it."` | `"Try again"` + `"Open read-only scoreboard"` |
| **Session Ended** (`status === 'completed'`) | Replaces keypad with neutral `Card`: `"This session has ended."` | `"View session leaderboard"` (`/leaderboard/session/:sid`) |
| **Not a Badminton Session / Not Found** | Clean empty `Card`: `"Scoreboard not available for this court."` | `"Back to CourtMatch"` (`/`) |
| **Host Already Authenticated** (`auth.isHost`) | **Skip PIN screen completely** and enter the unlocked Umpire Scoreboard directly. | Direct access |

---

## 4. Full-Screen Umpire Scoreboard (`/umpire/:sessionId/court/:courtNumber` — Unlocked)

Designed **landscape-first** for courtside phones and tablets, directly adapting the reference layout (`151377.jpg`) to CourtMatch's **Daylight Tournament Court** system and BWF court geometry.

### 4.1 Landscape Wireframe (Primary View — e.g. `844×390` / `932×430` / Tablet)

```text
+------------------------------------------------------------------------------+
|               [ Court 1 · Round 2 | 12:34 | To 21 ]   (floating top pill)    |
|  +-----------------------------------+------------------------------------+  |
|  |  Budi (Left box / Odd)            |         Citra (Right box / Even)   |  |
|  |                                   |                        [ ↑↓ ]      |  |
|  |                                   |                                    |  |
|  |              11                  [⇄]                 09                |  |
|  |         (Tap half +1)       (Swap Sides)        (Tap half +1)          |  |
|  |                                   |                                    |  |
|  | [Shuttle] Andi (Right box / Even) |         Dina (Left box / Odd)      |  |
|  |           [ ↑↓ ]                  |                                    |  |
|  +-----------------------------------+------------------------------------+  |
| [ Court 1 · Syncing ]            [ ▶/⏸ ] [ Rally ] [ ↶ Undo ] [ Finish ] [🔒]|
+------------------------------------------------------------------------------+
```

### 4.2 High-Contrast Court Half Palette (Glare-Safe & Color-Blind Safe)

| Surface / Element | Color / Token | Contrast & Rationale |
| :--- | :--- | :--- |
| **Left Court Half** | `#1D4ED8` (Deep Court Cobalt) · Active press `#1E40AF` | `6.7:1` with `#FFFFFF` ink. Anchors to CourtMatch's Cobalt identity. |
| **Right Court Half** | `#0F766E` (Deep Tournament Teal) · Active press `#115E59` | `5.4:1` with `#FFFFFF` ink. High separation from Cobalt without using destructive Red. |
| **Court Markings** | `rgba(255, 255, 255, 0.24)` (`1.5px` lines); Net `rgba(255, 255, 255, 0.45)` (`2px`) | Subtle spatial orientation mimicking a real badminton court; `pointer-events-none`. |
| **Score Digits** | `#FFFFFF` (`clamp(5.25rem, 22vh, 10.5rem)`, weight `800`, `tabular-nums`) | Instant sideline readability (`>5:1`–`6.7:1` + subtle `text-shadow: 0 2px 12px rgba(15,23,42,0.22)`). |
| **Serving Highlight** | `#B8E635` (Shuttle Volt) `3px` top accent bar + `#B8E635` Shuttlecock SVG | `9.5:1+` contrast on both Cobalt and Teal; unmistakable active server cue. |
| **Bottom Utility Bar** | `#0F172A` (Deep Slate) + `border-t border-white/15` + `#F8FAFC` icons | Keeps utility chrome cleanly separated from the tappable court canvas. |
| **Finish Ready CTA** | `#B8E635` (Shuttle Volt) fill + `#0F172A` bold text (`12.6:1`) | Activates when `liveState.isTargetReached === true` to guide umpire without auto-finishing. |

### 4.3 Exact BWF Diagonal Service Box Placement (Umpire's Chair Perspective)

> **Critical Rule for Frontend Developer:** From the umpire's chair looking across the net, serves are always **diagonal** (`right` → `right` on even scores; `left` → `left` on odd scores). Do **not** mirror both `right` boxes to the same vertical edge.

| Screen Side | Team Facing | **Top Service Box** | **Bottom Service Box** |
| :--- | :--- | :--- | :--- |
| **Left Half** (`leftTeam`) | Faces Right (toward net) | **`left` service court** (odd score `1, 3, 5…`) | **`right` service court** (even score `0, 2, 4…`) |
| **Right Half** (`rightTeam`) | Faces Left (toward net) | **`right` service court** (even score `0, 2, 4…`) | **`left` service court** (odd score `1, 3, 5…`) |

- **Doubles (2v2):**
  - Left Half: `leftPositions.left` renders in **Top-Left**; `leftPositions.right` renders in **Bottom-Left**.
  - Right Half: `rightPositions.right` renders in **Top-Right**; `rightPositions.left` renders in **Bottom-Right**.
  - When a player is the active **server** (`player.id === liveState.serverPlayerId`), render the custom `#B8E635` **Shuttlecock SVG** (`22×22px`) directly beside their name and elevate their name opacity to `100%` (`font-bold`); non-serving players render at `90%` (`font-semibold`).
  - Subtle **receiver indicator:** A small `6px` white ring dot (`border-2 border-white/70 rounded-full`) beside the diagonal `receiverPlayerId` so umpires can verify both server and receiver positions at a glance.
- **Singles (1v1):**
  - Only 1 player per side. Render that player in their `right` box when `servingScore % 2 === 0` or their `left` box when `servingScore % 2 === 1` (following the exact table above: on Left Half, even = Bottom-Left, odd = Top-Left; on Right Half, even = Top-Right, odd = Bottom-Right). Leave the opposite box empty.
- **Player Name Truncation:** `text-base sm:text-lg md:text-xl font-semibold text-white truncate max-w-[38vw]` so long Indonesian/English names never wrap onto the score digits.

### 4.4 Tap-to-Score Interaction & Anti-Double-Tap Spec
- **Oversized Tap Zones:** Each court half is a full `<button type="button">` (or accessible interactive region with `aria-label="Add point for {teamNames}"`) covering the entire half above the bottom utility bar.
- **Touch Hygiene:** Apply `touch-action: manipulation; user-select: none; -webkit-tap-highlight-color: transparent;` on the scoreboard root to completely eliminate iOS Safari double-tap zoom and accidental text selection.
- **Visual Ripple & Feedback:** On tap, trigger a `180ms` radial light flash (`bg-white/20`) centered on the tap point (or subtle half-flash) + score numeral `scale-[1.04]` spring transition (`140ms`) + optional `navigator.vibrate?.(12)`.
- **Anti-Double-Tap Cooldown (`180ms`):** Ignore accidental hardware bounce taps occurring `<180ms` after a score increment on the same side. Legitimate rapid taps (`≥180ms`) update optimistically and funnel through the single-flight sync queue (`UMPIRE_SCOREBOARD_SPEC.md` §8).
- **Subtle Sync Indicator:** Only show a quiet status badge in the bottom bar left slot when `syncStatus === 'syncing'` (for `>1200ms`) or `'offline'` (`WifiOff` icon + `"Offline — retrying"`) or `'conflict'` (`"Updated from server"` toast). Never render `"All synced"` filler.

### 4.5 In-Court Controls (All `stopPropagation`, `≥44×44px`)
1. **Swap Partners (`ArrowUpDown` `↑↓`, `44×44px`):**
   - Shown **only** in Doubles (`format === 'doubles'`) when `rallyHistory.length === 0` (before the first rally is scored).
   - Positioned in the team's `right` service box corner (Bottom-Left on Left Half, Top-Right on Right Half), styled as a translucent pill (`bg-slate-950/35 hover:bg-slate-950/55 border border-white/25 text-white rounded-full`).
   - Tapping swaps `initialTeamA[0] ↔ [1]` (or `initialTeamB[0] ↔ [1]`) so the umpire sets who starts in the right service box.
2. **Switch Initial Server (at `0–0` only):**
   - When `rallyHistory.length === 0`, tapping the Shuttlecock badge (wrapped in a `44×44px` button) or a compact `"Change server"` pill toggles `initialServerTeam` (`A ↔ B`). Once `rallyHistory.length > 0`, the Shuttlecock icon becomes non-interactive.
3. **Swap Court Sides (`ArrowLeftRight` `⇄`, `44×44px`):**
   - Centered on the vertical Net line (`bg-slate-950/75 hover:bg-slate-950/90 text-white border border-white/30 rounded-full shadow-sm`).
   - Available at any time during the match (e.g., at interval `11` points or to match physical umpire seating). Toggles `detail.sidesSwapped` without altering scores or server.

### 4.6 Compact Bottom Utility Bar (`h-14` / `56px` + `env(safe-area-inset-bottom)`)

| Control | Icon (Lucide) | Size & Style | Behavior |
| :--- | :--- | :--- | :--- |
| **Match Info (Left)** | — | `text-xs sm:text-sm font-semibold text-white/90 tabular-nums truncate` | Shows `Court {N}` + quiet offline/syncing status only when active. |
| **Timer Play/Pause** | `Play` / `Pause` | `min-h-11 min-w-11` ghost dark button | Starts/pauses match timer (`startedAtMs`); elapsed `MM:SS` displays in top-center pill. |
| **Rally History** | `ListOrdered` | `min-h-11 min-w-11` ghost dark button | Opens `RallyHistorySheet` (chronological rally log: `#1 · 1–0 · Andi/Budi`, newest on top or scrollable list, read-only). |
| **Undo** | `Undo2` | `min-h-11 min-w-11` ghost dark button (`disabled` at `0–0`) | Pops last entry from `rallyHistory`, immediately reverting score, server icon, and service box positions. |
| **Finish Match** | `CheckCircle2` | `min-h-11 px-3.5 rounded-lg` (`bg-white/15 text-white` default; `#B8E635` + `#0F172A` bold when `isTargetReached`) | Opens `FinishMatchDialog` (`AlertDialog`): shows final score, winner names, optional Americano total-override checkbox if needed, and **`Finish match`** / **`Keep playing`** buttons. |
| **Lock / Court Menu** | `Lock` | `min-h-11 min-w-11` ghost dark button | Opens compact action sheet: **`Switch court`**, **`Copy scoreboard link`**, and **`Lock umpire`** (`POST /api/sessions/:id/umpire/lock`, returns to PIN screen). |

### 4.7 Portrait Orientation Guard & Safe Fallback (`360px` / `375px`)
- **Detection:** Active on `/umpire/...` when `viewportHeight > viewportWidth` (via CSS media query `(orientation: portrait)` or JS `matchMedia`).
- **Rotate-to-Landscape Prompt Overlay:**
  - Full-screen dark slate surface (`bg-slate-950/95 text-white`), centered stack (`px-6 text-center`), **0px horizontal overflow**:
    - Vector rotate-phone icon (`Smartphone` + `RotateCw` composition or clean inline SVG, `48px`, `#B8E635` accent — zero emoji).
    - Title: `"Rotate to landscape"` / `"Putar layar mendatar"` (`20px/700`).
    - Description: `"Turn your phone sideways for full court positions and larger tap areas."` (`14px text-slate-300`).
    - **Safe Fallback Toggle:** `"Continue in portrait"` (`Button variant="outline"`, `h-11`, `border-white/25 text-white bg-white/5`).
- **Portrait Fallback Layout (when user taps `"Continue in portrait"`):**
  - Strictly **0px horizontal overflow** at `360px` and `375px`:
  - Top bar (`h-12`): `Court {N}` + Timer `MM:SS` + `"To {target}"`.
  - **Stacked Vertical Split (`flex-1 flex flex-col`):**
    - Top Half (Cobalt `#1D4ED8`): Team A/Left score (`72px/800 tabular-nums`) + 2 player names side-by-side (`Left` / `Right` box labels + Shuttlecock icon + `↑↓` at 0–0).
    - Horizontal Net Divider (`h-0.5 bg-white/40`) with centered `44×44px` `⇄` Swap Sides button.
    - Bottom Half (Teal `#0F766E`): Team B/Right score (`72px/800 tabular-nums`) + 2 player names side-by-side.
  - Bottom Utility Bar (`h-14`): Compact icon-only `Play/Pause`, `Rally`, `Undo`, `Finish`, `Lock` (5 × `44px` + gaps = `252px`, fits comfortably inside `360px` with zero overflow).

---

## 5. Public Read-Only Court Scoreboard (`/scoreboard/:sessionId/court/:courtNumber`)

Designed for courtside tablets, laptops, TVs, or spectator phones. **Zero PIN required. Zero edit controls rendered in DOM.**

### 5.1 Landscape Layout (TV / Tablet Primary)
- **Full-Screen Court Split:** Identical Left (Court Cobalt `#1D4ED8`) and Right (Tournament Teal `#0F766E`) halves with subtle white court lines, exact diagonal BWF player box placement, and `#B8E635` Shuttlecock server indicator.
- **No Bottom Utility Bar:** Reclaims vertical height so score numerals scale up to `clamp(6rem, 28vh, 14rem)` (`96px–224px`) for visibility across a badminton hall.
- **Minimal Floating Top Bar (`h-11 px-4 bg-slate-950/60 backdrop-blur-sm text-white flex items-center justify-between`):**
  - **Left:** `Court {N}` bold badge + Session Title (truncated).
  - **Center:** Read-only Match Timer (`MM:SS tabular-nums`, rendered only when `startedAtMs !== null`) + `To {targetScore}`.
  - **Right:**
    - **`Live` Pulse Indicator:** `6px` animated pulse dot (`#B8E635`) + `"Live"` (`12px/600`, only while `match.status === 'pending'`).
    - Compact `ID | EN` toggle (`min-h-[36px]`, or `44px` touch area).
    - **Fullscreen Button** (`Maximize2` / `Minimize2`, `44×44px`, `aria-label="Toggle fullscreen"`, hidden if Fullscreen API unsupported).
- **Portrait Spectator Behavior (`360px`/`375px`):**
  - **Do not block spectators with a full-screen rotate wall.** Automatically render the clean stacked vertical Top/Bottom scoreboard (Cobalt top, Teal bottom, `0px` horizontal overflow) with a subtle dismissible 1-line tip at the bottom (`"Rotate sideways for court view"`).

### 5.2 Auto-Advance, Completed, Idle & Ended States

| State | Visual Presentation | Auto-Transition |
| :--- | :--- | :--- |
| **Live Match (`match.status === 'pending'`)** | Full-screen Cobalt/Teal court split, live scores, BWF player boxes, Shuttlecock server icon, `Live` pulse badge. | Polls every `1.5–2s` (weak `ETag`). |
| **Match Just Finished (`match.status === 'completed'`, session still `active`)** | Keeps final score visible (`21 – 17`), dims losing half slightly (`opacity-80`), displays crisp center banner: **`Final · {Winner Names}`** + quiet footer bar: `"Waiting for next match on Court {N}…"` | Automatically switches to the next `pending` match on Court `N` as soon as Host/queue starts it (`250ms` fade). |
| **Idle / No Match Yet (`match === null`, session `active`)** | Clean Daylight Court canvas (`bg-background`), centered `Court {N}` Cobalt badge, Session Title, `"Waiting for next match"` + subtle pulsing Cobalt dot. | Auto-loads live scoreboard as soon as a match is assigned to Court `N`. |
| **Session Ended (`session.status === 'completed'`)** | Clean summary card: `"Session ended"`, Session Title, last match score if available, and primary CTA **`View session leaderboard`** (`/leaderboard/session/:sessionId`). | Polling stops cleanly. |
| **Connection Lost (`stale > 10s`)** | Quiet floating amber pill in bottom-center (`WifiOff` `14px` + `"Reconnecting…"`). Retains last known score on screen. | Auto-clears on next `200`/`304` response. |

---

## 6. Iconography & Custom Shuttlecock SVG Specification

- **Strict Rule:** Zero Unicode emojis (`🏸`, `🔒`, `⚠️`, `🏆`) in any component, toast, or aria-label.
- **Lucide Icons (`lucide-svelte`, `stroke-width: 1.75`):**

| Element | Lucide Icon |
| :--- | :--- |
| Host LivePage Umpire trigger | `TabletSmartphone` |
| Copy PIN / Copy link | `Copy` / `Link2` |
| Scoreboard link / Read-only view | `Monitor` |
| Regenerate PIN / Disable PIN | `RefreshCw` / `ShieldOff` |
| Swap partners (`↑↓`) | `ArrowUpDown` |
| Swap court sides (`⇄`) | `ArrowLeftRight` |
| Timer Play / Pause | `Play` / `Pause` |
| Rally history | `ListOrdered` |
| Undo last point | `Undo2` |
| Finish match | `CheckCircle2` |
| Lock / Switch court | `Lock` |
| Fullscreen toggle | `Maximize2` / `Minimize2` |
| Offline / Reconnecting | `WifiOff` |
| Rotate phone prompt | `RotateCw` + `Smartphone` |

- **Custom Inline SVG Shuttlecock Icon (`ShuttlecockIcon.svelte`, `24×24` viewBox, `currentColor`):**
  ```svg
  <svg viewBox="0 0 24 24" width="22" height="22" fill="none" aria-hidden="true">
    <path d="M5 17.5C5 15.843 6.343 14.5 8 14.5H9.5V16C9.5 17.657 8.157 19 6.5 19C5.672 19 5 18.328 5 17.5Z" fill="currentColor"/>
    <path d="M9.5 14.5L15.5 5L19 8.5L9.5 14.5Z" stroke="currentColor" stroke-width="1.75" stroke-linejoin="round"/>
    <path d="M9.5 14.5L13 4.5M9.5 14.5L19.5 11" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
  </svg>
  ```
  - Rendered in **Shuttle Volt** (`text-[#B8E635]`) on the dark Cobalt/Teal court canvas with `aria-label` on the parent serving indicator (`"Serving"` / `"Servis"`).

---

## 7. Bilingual Copy Table (`en.json` / `id.json` — 100% i18n Parity)

All keys follow CourtMatch's flat dotted namespace convention. Add these keys identically to both `src/web/lib/i18n/en.json` and `src/web/lib/i18n/id.json`.

### 7.1 Host Umpire Controls (`LivePage` & `UmpireControlSheet`)

| Key | EN | ID |
| :--- | :--- | :--- |
| `umpire.host_btn` | Umpire | Wasit |
| `umpire.sheet_title` | Umpire & court scoreboards | Wasit & papan skor lapangan |
| `umpire.sheet_desc` | Share one temporary PIN so umpires can score their assigned court without Host access. | Bagikan satu PIN sementara agar wasit bisa mencatat skor lapangannya tanpa akses Host. |
| `umpire.custom_pin_label` | Custom PIN (optional, 4–6 digits) | PIN kustom (opsional, 4–6 angka) |
| `umpire.custom_pin_placeholder` | Leave blank for auto 4-digit PIN | Kosongkan untuk PIN 4 angka otomatis |
| `umpire.enable` | Enable umpire mode | Aktifkan mode wasit |
| `umpire.enabled_toast` | Umpire mode enabled | Mode wasit aktif |
| `umpire.pin_label` | Session umpire PIN | PIN wasit sesi |
| `umpire.pin_active` | Active | Aktif |
| `umpire.pin_shown_once` | Shown once — copy or share now. | Hanya tampil sekali — salin atau bagikan sekarang. |
| `umpire.pin_hidden_note` | PIN is active. Tap New PIN to generate a fresh code. | PIN sedang aktif. Ketuk PIN baru untuk membuat kode baru. |
| `umpire.copy_pin` | Copy PIN | Salin PIN |
| `umpire.pin_copied` | Umpire PIN copied | PIN wasit tersalin |
| `umpire.new_pin` | New PIN | PIN baru |
| `umpire.new_pin_confirm` | Generate a new umpire PIN? | Buat PIN wasit baru? |
| `umpire.new_pin_desc` | Connected umpires will need to unlock again with the new PIN. | Wasit yang sedang terhubung harus masuk ulang memakai PIN baru. |
| `umpire.disable` | Disable | Matikan |
| `umpire.disable_confirm` | Turn off umpire mode? | Matikan mode wasit? |
| `umpire.disable_desc` | All umpire devices will be locked out immediately. | Semua perangkat wasit akan langsung dikunci. |
| `umpire.disabled_toast` | Umpire mode turned off | Mode wasit dimatikan |
| `umpire.court_links_title` | Court links | Link per lapangan |
| `umpire.copy_umpire_link` | Umpire | Wasit |
| `umpire.copy_scoreboard_link` | Scoreboard | Papan skor |
| `umpire.umpire_link_copied` | Court {n} umpire link copied | Link wasit Lapangan {n} tersalin |
| `umpire.scoreboard_link_copied` | Court {n} scoreboard link copied | Link papan skor Lapangan {n} tersalin |

### 7.2 Umpire Unlock & Court Picker

| Key | EN | ID |
| :--- | :--- | :--- |
| `umpire.unlock_title` | Umpire unlock | Masuk mode wasit |
| `umpire.select_court` | Select court | Pilih lapangan |
| `umpire.unlock_cta` | Unlock Court {n} | Buka Lapangan {n} |
| `umpire.unlocked_toast` | Court {n} unlocked | Lapangan {n} terbuka |
| `umpire.open_scoreboard` | Open read-only scoreboard | Buka papan skor lihat saja |
| `umpire.err_invalid_pin` | Wrong umpire PIN. Try again. | PIN wasit salah. Coba lagi. |
| `umpire.err_rate_limited` | Too many tries. Try again in {minutes} min. | Terlalu banyak percobaan. Coba lagi dalam {minutes} menit. |
| `umpire.err_disabled` | Umpire mode is off for this session. Ask the host to enable it. | Mode wasit belum aktif di sesi ini. Minta host mengaktifkannya. |
| `umpire.err_session_ended` | This session has ended. | Sesi ini sudah selesai. |
| `umpire.err_not_available` | Live scoreboard is not available for this court. | Papan skor live tidak tersedia untuk lapangan ini. |
| `umpire.view_leaderboard` | View session leaderboard | Lihat klasemen sesi |

### 7.3 Umpire Scoreboard & Controls

| Key | EN | ID |
| :--- | :--- | :--- |
| `umpire.target_to` | To {n} | Target {n} |
| `umpire.target_total` | Total {n} | Total {n} |
| `umpire.serving` | Serving | Servis |
| `umpire.add_point_for` | Add point for {team} | Tambah poin untuk {team} |
| `umpire.swap_partners` | Swap partner positions | Tukar posisi pasangan |
| `umpire.swap_sides` | Swap court sides | Tukar sisi lapangan |
| `umpire.switch_server` | Switch initial server | Ganti servis awal |
| `umpire.timer_start` | Start timer | Mulai timer |
| `umpire.timer_pause` | Pause timer | Jeda timer |
| `umpire.rally_history` | Rally history | Riwayat reli |
| `umpire.rally_empty` | No points scored yet. Tap either side to start. | Belum ada poin. Ketuk salah satu sisi untuk mulai. |
| `umpire.rally_item` | Rally #{n} | Reli #{n} |
| `umpire.undo` | Undo | Batal |
| `umpire.finish` | Finish | Selesai |
| `umpire.finish_title` | Finish this match? | Selesaikan pertandingan ini? |
| `umpire.finish_desc` | Save the final score to the session leaderboard and move to the next match. | Simpan skor akhir ke klasemen sesi dan lanjut ke pertandingan berikutnya. |
| `umpire.finish_confirm` | Confirm & finish | Konfirmasi & selesai |
| `umpire.keep_playing` | Keep playing | Lanjut main |
| `umpire.match_finished_toast` | Match finished. Score saved. | Pertandingan selesai. Skor tersimpan. |
| `umpire.menu_title` | Court {n} options | Opsi Lapangan {n} |
| `umpire.switch_court` | Switch court | Pindah lapangan |
| `umpire.lock_umpire` | Lock umpire mode | Kunci mode wasit |
| `umpire.locked_toast` | Umpire mode locked | Mode wasit dikunci |
| `umpire.syncing` | Saving… | Menyimpan… |
| `umpire.offline_retrying` | Offline — retrying | Offline — mencoba lagi |
| `umpire.conflict_synced` | Score updated from server | Skor disinkronkan dari server |
| `umpire.rotate_title` | Rotate to landscape | Putar layar mendatar |
| `umpire.rotate_desc` | Turn your phone sideways for full court positions and larger tap areas. | Putar HP ke posisi mendatar agar posisi pemain dan area ketuk lebih luas. |
| `umpire.continue_portrait` | Continue in portrait | Lanjut posisi tegak |

### 7.4 Public Read-Only Court Scoreboard

| Key | EN | ID |
| :--- | :--- | :--- |
| `scoreboard.live` | Live | Live |
| `scoreboard.final` | Final | Selesai |
| `scoreboard.winner_banner` | Final · {names} wins | Selesai · {names} menang |
| `scoreboard.waiting_next` | Waiting for next match on Court {n}… | Menunggu pertandingan berikutnya di Lapangan {n}… |
| `scoreboard.waiting_title` | Waiting for next match | Menunggu pertandingan berikutnya |
| `scoreboard.waiting_desc` | Scores will appear here automatically once a match starts on Court {n}. | Skor akan tampil otomatis saat pertandingan dimulai di Lapangan {n}. |
| `scoreboard.session_ended` | Session ended | Sesi selesai |
| `scoreboard.reconnecting` | Reconnecting… | Menyambung ulang… |
| `scoreboard.fullscreen` | Toggle fullscreen | Layar penuh |
| `scoreboard.portrait_tip` | Rotate sideways for full court view | Putar mendatar untuk tampilan lapangan penuh |

---

## 8. Frontend Developer Handoff Checklist (`ZAY-80`)

1. **Zero Source Code Pollution:** Keep all new UI components modular (`UmpireControlSheet.svelte`, `UmpirePage.svelte`, `ScoreboardPage.svelte`, `BadmintonCourtBoard.svelte`, `ShuttlecockIcon.svelte`).
2. **Shared Board Component:** Share `BadmintonCourtBoard.svelte` between `/umpire/...` (`interactive={true}`) and `/scoreboard/...` (`interactive={false}`) so BWF diagonal box placement, Cobalt/Teal colors, and Shuttlecock positioning stay 100% consistent.
3. **Read-Only DOM Purity:** When `interactive={false}`, do **not** render tap handlers, `↑↓`, `⇄`, Undo, Timer toggle, or Finish buttons in the DOM.
4. **Mobile & Landscape Ergonomics:** Verify `0px` horizontal overflow at `360×640`, `375×667` (portrait), and `844×390` / `932×430` (landscape), `≥44×44px` on all buttons, `touch-action: manipulation`, and `tabular-nums`.
5. **Security & CSP Compliance:** Zero `{@html}`, zero external fonts/images, zero PIN plaintext persistence in `localStorage` (keep freshly generated PIN in component memory only).
6. **i18n Parity:** Add every key from Section 7 to both `en.json` and `id.json` and verify parity in tests.
