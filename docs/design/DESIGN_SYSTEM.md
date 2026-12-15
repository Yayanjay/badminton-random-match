# Badminton Random Match: Design System & Screen Specs (v2.0)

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
  - Club selector (`Select` / `Drawer` **[H]** to create/switch club) + search `Input` (`h-12`).
  - Unified `Card` (`divide-y`): `64px` rows showing Name (`18px/600`), Gender + Skill (`M · Skill 3`), 5-dot skill meter, and **[H]** `MoreVertical` (`44×44px`) action menu (`Edit`, `Archive`, `Delete`).
  - **[H]** Sticky bottom `"Add player"` `Button` → opens `Drawer`: Name (`1–60`), Gender `ToggleGroup` (`Man` | `Woman` | `Not set`), Skill 1–5 chips (`1–2 Beginner`, `3 Intermediate`, `4–5 Advanced`), plus `"Paste many names"` bulk textarea.
- **B. Session Setup [H] (3-Step Progressive Disclosure, Hick's Law):**
  - Progress indicator: plain text `"Step {n} of 3"` (no decorative progress bars).
  - **Step 1 — Who plays?** Selectable `Card` list (`56px` rows with `44px` checkbox), `"Select all"` / `"Clear"`, sticky counter (`12 selected · 3 courts possible`), `"Add guest"` button. Inline validation: Doubles ≥4, Singles ≥2.
  - **Step 2 — Rules:**
    - Format `ToggleGroup` (`Doubles` | `Singles`).
    - Gender Rule `ToggleGroup` (`Any` | `Mixed` | `Men's` | `Women's`) + helper `"Not enough of one gender? We'll still make a court and warn you."`.
    - Courts stepper (`1–6`, `56×56px` `−` / `+` buttons) + usable courts helper.
    - `Card` (`divide-y`) with `Switch` rows: `Balance skill levels`, `Avoid repeat partners & opponents`, `Fair bench rotation`.
    - Schedule Mode `RadioGroup` (`64px` cards): `Round by round`, `Full schedule` (shows `Rounds` stepper `1–20`), `Americano` (locks `Avoid repeats` + `Fair bench` ON with `Lock` icon + `"Required for Americano"`).
    - Target Points `ToggleGroup` (`21` | `30` | `Custom`; relabels to `"Total points per match"` in Americano).
  - **Step 3 — Review & Start:** Read-only summary `Card` (tap row to jump back), editable `Session title` (`Club + Date`), primary `"Generate first round"` `Button`.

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
- **Session Detail (drill-down, no `BottomNav`):** Summary `Card`, Leaderboard `Table`, Rounds accordion, `"Cost split"` link, and **[H]** `"Delete session"` (`destructive` + `AlertDialog`).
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
| `live.next` | Next round | Ronde berikutnya |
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
