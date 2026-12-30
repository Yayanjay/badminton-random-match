# QA Plan (ZAY-38): E2E first

Principle: test the app the way a host and players use it. Real server, real SQLite/D1 schema, real HTTP, real browser at 375px. Unit tests only where a bug would be invisible from outside (the seeded matchmaking solver's invariants).

## Layers

| Layer | Tool | Share | What it proves |
|---|---|---|---|
| Browser E2E (mobile PWA) | Playwright, 375x667 + Pixel 5 profile | ~40% | Host and player flows on screen |
| API journey tests | Vitest/Playwright `request` against a booted server on a temp SQLite file | ~45% | Full sessions over real HTTP, incl. auth cookie, ETag, backup |
| Solver property checks | Vitest, many seeds | ~15% | No repeats/overbooking invariants across 1000 random rosters |

Run against both entries: `entry-node.ts` (Docker/SQLite) in CI; Cloudflare via `wrangler dev` (local D1) as a second matrix job.

## Journeys (each is one test, start to finish)

1. **Host happy path:** open app, unlock with PIN, pick club roster, 9 players, doubles, 2 courts, start, generate round, enter scores, next round, finish, see leaderboard + archive.
2. **Player read-only:** second browser context without PIN sees live courts, no edit controls rendered; host score change appears within 5s polling; hidden tab pauses polling.
3. **Odd counts:** 5, 7, 9, 13 players: correct bench size, bench rotates fairly over 6 rounds.
4. **Dropout and late join mid-session:** rest, leave, add late player; next round excludes/includes correctly; past matches untouched.
5. **Swap and reshuffle:** manual swap on pending round; blocked with `409 ROUND_ALREADY_STARTED` after first score; reshuffle changes output via nonce.
6. **Mixed/gender rules:** insufficient women triggers `GENDER_FALLBACK` banner in ID and EN.
7. **Americano:** total-points scoring, other team auto-fills, locked options.
8. **Auth hardening:** wrong PIN x5 then 429; unset `HOST_PIN` gives 503 with no input shown; writes without cookie give 401; tampered cookie rejected.
9. **Backup round trip:** export, wipe DB, import, state identical; import of >5 MB, bad schemaVersion, broken FK each fail with "nothing changed".
10. **Cost splitter:** shuttle tubes/pieces, exemptions, rounding, Paid toggle, copy summary.
11. **Idempotency and races:** double-click score save, replayed POST, two hosts saving same match concurrently, two simultaneous swaps: no duplicate rows, no corrupt state.
12. **Negative/odd input:** negative or huge scores, empty names, emoji/very long names, SQL-ish strings (stored literally), 1 court with 20 players.
13. **PWA:** installable manifest, offline shell loads, language toggle persists, 44px tap targets, no horizontal scroll at 320px.

## Exit criteria
- All journeys green on Node/SQLite and on local D1.
- Zero data loss in backup round trip; zero 5xx in the race tests.
- Solver invariants hold for 1000 seeds (no player twice per round, bench variance <= 1 game, repeat partners minimized).

## Setup notes
- Test server boots on a random port with `HOST_PIN=test-pin` and a throwaway DB per test file.
- Seed data via the public API/import endpoint, not direct SQL, so tests stay use-shaped.
- Blocked until the backend (ZAY-28..31) and frontend shell (ZAY-32) exist; scaffolding can start now.

---

## Host-Only Multiple Payment Accounts QA Plan (`ZAY-59`)

Verifies the Bank / E-Wallet payment accounts & Cost Splitter Copy Summary feature (`ZAY-54`–`ZAY-58`) across backend APIs, privacy boundaries, Backup v1, SQLite/D1 parity, and 375px mobile Playwright E2E.

### A. Backend & Privacy Matrix (`tests/payment-accounts.test.ts` + `tests/adapter-parity.test.ts`)
1. **Zero-Leak Public Boundary:**
   - `GET /api/sessions/:id`, `GET /api/sessions/active`, and `GET /api/sessions/:id/expense` MUST return zero payment account numbers, holder names, notes, or `paymentAccountsCustomized` / `selectedAccountIds` fields.
2. **All 6 Host-Only Endpoints (`401` / `503` + `Cache-Control: no-store`):**
   - `GET /api/payment-accounts`, `POST /api/payment-accounts`, `PATCH /api/payment-accounts/:accountId`, `DELETE /api/payment-accounts/:accountId`, `GET /api/sessions/:id/expense/payment-accounts`, `PUT /api/sessions/:id/expense/payment-accounts`.
   - Unauthenticated requests return `401 UNAUTHORIZED` with `Cache-Control: no-store`.
   - Unset or `< 4`-char `HOST_PIN` fails closed with `503 HOST_PIN_NOT_CONFIGURED` and `Cache-Control: no-store`.
   - Authenticated Host responses emit `Cache-Control: no-store`.
3. **Validation & Max-20 Cap:**
   - Enforces max `20` saved accounts (`400 VALIDATION_ERROR` on the 21st `POST`).
   - Rejects `\r`, `\n`, and control characters in `providerName`, `accountNumber`, `accountHolder`, and `notes`.
   - Enforces `accountNumber` charset `/^[A-Za-z0-9\s\-+().]+$/` and server-side length limits (`providerName` 1–40, `accountNumber` 1–40, `accountHolder` 1–80, `notes` <= 120).
4. **Default Fallback vs. Explicit `accountIds: []` Override:**
   - Uncustomized session (`payment_accounts_customized = 0`) resolves `isDefault = true` accounts ordered by `sort_order ASC, created_at ASC` with `usesDefaultFallback: true`.
   - `PUT` with `{ accountIds: [...] }` sets `payment_accounts_customized = 1` and preserves custom order (`usesDefaultFallback: false`).
   - `PUT` with `{ accountIds: [] }` persists `payment_accounts_customized = 1` and resolves `selectedAccounts: []` (`usesDefaultFallback: false`) without falling back to defaults.
5. **Backup v1 Round-Trip & Legacy Compatibility:**
   - `GET /api/backup/export` (behind `hostGuard` + `no-store`) includes `paymentAccounts`, `sessionPaymentAccounts`, and `sessions[].payment_accounts_customized`.
   - `POST /api/backup/import` restores atomically via `db.batch()`, accepts legacy v1 backups omitting payment account fields, and rejects malformed payloads without mutating existing DB state.
6. **SQLite WAL vs. D1 Migration & Cascade Parity:**
   - `migrations/0003_payment_accounts.sql` applies cleanly and idempotently on both `BetterSqliteAdapter` (WAL) and `D1Adapter`.
   - Deleting a `payment_account` or `session` cascades cleanly to `session_payment_accounts` (`ON DELETE CASCADE`).
7. **Backend Edge Cases:**
   - Deleting an account that is actively selected on a session removes its join row without breaking `GET /api/sessions/:id/expense/payment-accounts`.
   - Host re-lock (`POST /api/auth/lock`) clears the `brm_host` cookie; the next app request to all 6 endpoints returns `401`. Per `docs/ARCHITECTURE.md` the cookie is stateless HMAC with a 12h TTL, so replaying a previously captured cookie value stays valid until it expires. This is the documented design, not a privilege escalation through the UI.

### B. Frontend 375px Mobile E2E Matrix (`ZAY-57` -> `CostSplitterPage.svelte` & `tests/e2e-browser.test.ts`)
1. **Read-Only Visitor Isolation:**
   - Zero transfer accounts UI/teaser rendered (`!app.isHost`), zero `401` network calls to `/api/payment-accounts*`, and `Copy Summary` omits all transfer lines.
2. **Host Unlock & Multi-Account Management:**
   - Unlock with `HOST_PIN` -> add multiple accounts (e.g., `BCA` Bank + `GoPay` E-Wallet) -> toggle per-session selection (including explicit 0-selected and re-selecting) -> edit & delete an account -> reload page and verify persistence.
3. **Bilingual Copy Summary (`ID` & `EN`):**
   - Formatted `Transfer ke:` (ID) / `Transfer to:` (EN) block appears only when `app.isHost && selectedAccounts.length > 0`, preserves selected order, and omits blank notes.
4. **Host Re-Lock Hygiene & Mobile Layout:**
   - Locking Host (`POST /api/auth/lock`) clears all in-memory account state and removes transfer UI from DOM immediately.
   - Zero horizontal overflow at `375px` (`360px`–`375px`), `>= 44×44px` touch targets, zero `{@html}`, and zero console/CSP errors.

### C. Final Verification Result (`ZAY-59`, 2026-12-16)

Verdict: **PASS** — 0 blocking defects, 3 non-blocking coverage notes.

| Check | Command | Result |
|---|---|---|
| Types & Svelte a11y | `npm run typecheck` | `tsc` clean, `svelte-check` 0 errors / 0 warnings |
| Production build | `npm run build` | Built in `2.81s`; PWA SW precache 11 entries (450.76 KiB) |
| Full regression | `npm test` | 10/10 files, 66/66 tests passed in 39.02s |
| New 375px payment E2E (repeatability) | `npx vitest run tests/e2e-browser.test.ts -t "Payment Accounts"` x2 | 2/2 passed both runs (no flakiness) |
| Independent live API probe (23 checks) | temp Node probe against `dist/server/entry-node.js` + SQLite | 23/23 passed |

Live probe confirmed: no payment-account fields or PII in public `GET /api/sessions/:id`, `/api/sessions/active`, `/api/sessions/:id/expense`; `401` + `Cache-Control: no-store` without Host cookie; default fallback order; explicit `[]` override persisted; 20th account accepted / 21st rejected `400 VALIDATION_ERROR`; CRLF rejected; deleting a selected account leaves the remaining selection consistent; Backup export carries `data.paymentAccounts` + `data.sessionPaymentAccounts` with `no-store`; after lock, requests without the cookie get `401`.

Non-blocking coverage notes:
1. The UI max-20 state (disabled `Add` button + `cost.transfer_limit` helper) is implemented but not exercised by Playwright; only the API 21st-account rejection is automated.
2. `fallbackCopyText` clearing on lock is verified by code review, but the clipboard-failure branch is not forced in the browser suite (Playwright grants clipboard permissions).
3. The Add/Edit `Default for new sessions` switch is not toggled in browser E2E; default-account resolution and ordering are covered by API tests.

---

## Public Club Leaderboard Share Activity Recap QA Plan (`ZAY-63`, Option B)

Verifies `ZAY-61`/`ZAY-62` on `ClubLeaderboardPage.svelte`: a zero-PIN public `/leaderboard/:clubId` page with the Session tab, a club-scoped session picker (live session + up to 5 recent sessions), and `ShareRecapSheet` entry points. Pure frontend change: `src/server/*`, `migrations/*`, and `src/shared/*` must stay untouched.

### D. Acceptance Matrix (`tests/e2e-browser.test.ts` + independent Playwright probe)
1. **Live Session & Share Entry Points (Read-Only):**
   - No Host PIN: header shows `Live` only when `app.activeSnapshot.session.clubId === clubId`; Session tab auto-selects the live session and shows its scores.
   - Top `Share recap` CTA (`h-11`) appears when `gamesPlayed > 0`; per-player `44x44px` Share button (`aria-label="Share recap {name}"`, `stopPropagation`) opens `ShareRecapSheet` pre-selected to that player.
   - `ShareRecapSheet` renders Poster (opaque corners) and Transparent Overlay (alpha-0 corners) at `1080x1920`; zero `401`, zero `/api/payment-accounts` requests, zero payment-account DOM.
2. **Club Isolation & Session Switching:**
   - After the club's live session ends and another club is live, `/leaderboard/:clubA` shows no `Live` badge leak, auto-selects Club A's latest ended session, and the picker lists only Club A sessions (max 5, newest first, live first).
   - Switching sessions updates leaderboard rows and the Share Recap snapshot (e.g. `1W–0L` inside the sheet); manual past selection is not overwritten by the 5s active-session poll.
3. **Edge States:**
   - 0 sessions: `lb.no_club_sessions`, no picker, no Share CTA.
   - 0 scored matches: `lb.empty` + `recap.empty`, Share CTA and row share buttons hidden.
   - Club not found: `lb.club_not_found_title` + `lb.club_not_found_desc`; zero overflow at 375px and 360px; zero console/page/CSP errors.
4. **i18n & Hygiene:**
   - `en.json`/`id.json` parity, exact 3 new keys (`lb.tab_session`, `lb.select_session`, `lb.no_club_sessions`), zero `{@html}`, zero emoji chrome, `RankingPage` keeps `lb.this_session`.

### E. Final Verification Result (`ZAY-63`, 2026-12-16)

Verdict: **PASS** — 0 blocking defects, 1 non-blocking test-coverage note.

| Check | Command | Result |
|---|---|---|
| Unintended backend/DB/shared changes | `git diff --stat -- src/server migrations src/shared` | Empty (pure frontend feature) |
| Types & Svelte a11y | `npm run typecheck` | `tsc` clean, `svelte-check` 0 errors / 0 warnings |
| Production build | `npm run build` | Built in `3.41s`; PWA SW precache 11 entries (456.93 KiB) |
| Full regression | `npm test` | 10/10 files, 67/67 tests passed in 38.25s |
| New Option B 375px E2E (repeatability) | `npx vitest run tests/e2e-browser.test.ts -t "Option B"` x2 | 1/1 passed both runs (no flakiness) |
| Independent Playwright edge probe | temp probe against `dist/server/entry-node.js` + SQLite | 22/22 checks passed |

Independent probe confirmed: live auto-selection; picker capped at 5 and club-scoped; manual past selection survives a 6.5s polling cycle; ended-live session stops showing `Live` and stays displayed; 0-scored session hides all Share CTAs; top CTA 44px and row share buttons 44x44px; no overflow at 375/360px; 0-session and club-not-found states; zero 401, payment-account requests, console/page/CSP errors.

Non-blocking note: the committed `ZAY-62` Playwright suite covers the main live/recent/isolation journey, but not the 0-session, 0-scored, club-not-found, 5-session cap, or manual-selection-vs-poll cases. Those pass in the independent probe above and are candidates for future suite hardening.

---

## CourtMatch Multi-Sport Padel (Social, Tourney, Mexicano) & Regression QA Plan (`ZAY-70`)

Independently verifies `ZAY-65` (Architecture Sec 14), `ZAY-66` (Design System Sec 9), `ZAY-67` (Backend + Migration `0004` + Padel/Mexicano engines), and `ZAY-68` (Frontend CourtMatch rebrand + Padel UI + 375px/360px E2E).

### F. Acceptance Verification Matrix

| Area | Verification Scope | Method | Status |
|---|---|---|---|
| **Build & Typecheck** | `npm run typecheck` (`tsc --noEmit` + `svelte-check`), `npm run build` (`build:server` + `build:web`) | CLI | PASS (0 errors, 0 warnings; built in `3.27s`, PWA precache `544.78 KiB`) |
| **Full Test Baseline** | All 11 test files (unit, API, property, security, payment privacy, recap, multi-sport, E2E) | `npm test` | PASS (`11/11` files, `86/86` tests in `58.56s`) |
| **E2E Flake Check** | Consecutive repeat runs of `tests/e2e-browser.test.ts` | `npx vitest run` ×2 | PASS (Run 1: `6/6` in `58.81s`; Run 2: `6/6` in `59.79s`; 0 flakes) |
| **CourtMatch Rebrand & i18n** | `<title>` `CourtMatch — Badminton & Padel`, Top Bar wordmark (no image/emoji/switcher), EN/ID key parity | E2E + Node check | PASS (`462` EN / `462` ID keys, `0` missing, `0` empty, `0` `{@html}`, `0` unsafe DOM sinks) |
| **Social Padel & Mexicano** | 4/6/8-player rounds, Round 2+ live standings (`#1+#4 vs #2+#3`, anti-repeat swap), fair bench rotation, Singles+Mexicano guard, auto-complement, neutral Draws, Cost Splitter (`Padel balls`, `By can`, racket rental placeholder), 9:16 ShareRecap (`PADEL · MEXICANO`, zero `"shuttlecock"`) | `multi-sport-padel.test.ts` + E2E + independent probe | PASS |
| **Tournament Padel Scoring** | Live Point (`0-15-30-40`, Golden Point & Deuce/Advantage `AD`, 7-pt Tiebreak at `4-4`/`6-6`, Bo3 + 10-pt Super Tiebreak, post-finish Undo, Save progress full reload without `DataCloneError`), Final Score quick entry (`parseQuickSetScores`, Set 3 auto-appears at `1-1`), 9:16 ShareRecap (`PADEL · TOURNEY`) | `multi-sport-padel.test.ts` + E2E + independent probe | PASS |
| **Club `defaultSport` & Isolation** | `Badminton \| Padel` toggle in club form, wizard preselect + override reset toast, `?sport=` filtered Ranking/History/Public `/leaderboard/:clubId` persisted across 5s polling | E2E (`ZAY-68`) | PASS |
| **Badminton & Legacy Compatibility** | Legacy Badminton Cost Splitter (`Shuttlecock` label intact), pre-`0004` backup (`app: 'badminton-random-match'`, no new fields) AND new `'courtmatch'` backup round-trip via UI and API | `multi-sport-padel.test.ts` + independent probe | PASS |
| **Mobile UX, CSP & Privacy** | `360px` & `375px` zero horizontal overflow, touch targets `>=44px` (`+1A=56px`, `+1B=56px`, `Undo=44px`, `Save=48px`), CSP (`font-src 'self'`, `img-src 'self' data:`), zero console/page/CSP errors, zero Host-Only payment-account leaks in Read-Only mode | E2E + independent probe | PASS |

### G. Final Verification Result (`ZAY-70`, 2026-12-28)

Verdict: **PASS** — **0 blocking defects**, **3 non-blocking notes**.

| Check | Command / Source | Result |
|---|---|---|
| Types & Svelte a11y | `npm run typecheck` | PASS — `tsc` clean, `svelte-check` 0 errors / 0 warnings |
| Production build | `npm run build` | PASS — `3.27s`; PWA SW precache 11 entries (`544.78 KiB`) |
| Full regression suite | `npm test` | PASS — `11/11` files, `86/86` tests (`58.56s`) |
| E2E repeatability (Run 1) | `npx vitest run tests/e2e-browser.test.ts` | PASS — `6/6` tests (`58.81s`, tests `57.74s`) |
| E2E repeatability (Run 2) | `npx vitest run tests/e2e-browser.test.ts` | PASS — `6/6` tests (`59.79s`, tests `59.20s`) |
| i18n parity & DOM safety | Node parity script + grep | PASS — `462/462` keys EN/ID, `0` `{@html}`, `0` unsafe DOM sinks |
| Independent QA edge probe | `scratch/zay70-probe.mjs` (outside repo) against `dist/server/entry-node.js` + SQLite | PASS — `11/11` checks |

Independent probe confirmed:
1. CSP headers enforce `font-src 'self'` and `img-src 'self' data:`.
2. Mexicano 6-player bench rotation: both Round 1 sitters played in Round 2.
3. Mexicano 8-player standings pairing: Court 1 received the top 4 players (`#1+#4 vs #2+#3`) with 0 repeated teams.
4. Legacy pre-`0004` JSON backup (`app: 'badminton-random-match'`, `defaultSport`/`sport`/`isMexicano`/`scoringMode`/`scoringConfig`/`scoreDetail` stripped) imported cleanly via `BackupPage` UI with Badminton defaults restored.
5. Badminton Cost Splitter regression keeps `Shuttlecock` labels intact with zero `Padel balls` leak.
6. New `'courtmatch'` JSON backup exported and re-imported via `BackupPage` UI cleanly.
7. ScoreEntrySheet Live Point touch targets meet `>=44px` (`+1 Team A=56px`, `+1 Team B=56px`, `Undo last point=44px`, `Save progress=48px`).
8. Tournament Padel Deuce / Advantage: `40-40 -> AD -> 40-40 -> AD -> Game 1-0`.
9. Save progress full page reload + reopen + tap `+1` + Save progress + Undo executed with zero Svelte 5 Proxy `DataCloneError`.
10. Short Set `4-4` 7-pt Tiebreak triggered cleanly, match finished at `5-4` (`+1` controls hidden), and post-finish `Undo last point` reopened the match with `+1` re-enabled.
11. Zero console errors, zero page errors, and zero CSP violations across all probe flows.

Non-blocking notes (carry-over / v1.1 polish):
1. In `ScoreEntrySheet.svelte` (previously noted in `ZAY-68` review), if Host taps `Save progress`, switches to `Final Score` (confirming discard), and switches back to `Live Point` without closing the sheet, the displayed `match.scoreDetail` still shows the initial snapshot until the sheet is reopened.
2. In `src/shared/validation.ts` / `stats.repo.ts` (previously noted in `ZAY-67` review), `targetScore` defaults to `24` for `padel_tournament` (ignored), live tiebreak is capped at `MAX_POINT_HISTORY` (`300`) vs `<=99` in quick mode, and `tourneyMatches` query can be scoped per club in a future cleanup.
3. Native Web Share API on physical iOS/Android devices and live production D1 write flows after applying migration `0004` remain unverified (out of scope for local QA; no `wrangler d1 migrations apply` or `wrangler deploy` executed).

---

## Direct Session Leaderboard Share Link QA Plan (`ZAY-74`)

Independently verifies `ZAY-73` (`/leaderboard/session/:sessionId`, `/leaderboard/:clubId?session=:sessionId` deep-link, and `Share link` entry points across the app). Pure frontend feature: zero backend or DB migration changes.

### H. Acceptance Verification Matrix

| Area | Verification Scope | Method | Status |
|---|---|---|---|
| **Backend/DB Purity** | Zero changes under `src/server/` or `migrations/` | `git diff --stat -- src/server migrations` | PASS (empty diff) |
| **Typecheck & Build** | `npm run typecheck` (`tsc --noEmit` + `svelte-check`), `npm run build` | CLI | PASS (0 errors, 0 warnings; built in `3.26s`, PWA precache 11 entries, `565.05 KiB`) |
| **Full Test Suite** | All 11 test files (unit, API, property, security, payment, recap, multi-sport, E2E) | `npm test` | PASS (`11/11` files, `87/87` tests in `69.82s`) |
| **E2E Flake Check** | 2 consecutive repeat runs of `tests/e2e-browser.test.ts` | `npx vitest run` ×2 | PASS (Run 1: `7/7` in `68.35s`; Run 2: `7/7` in `65.64s`; 0 flakes) |
| **i18n & DOM Hygiene** | EN/ID key parity, `{@html}`, unsafe DOM sinks, emoji chrome | Node + grep | PASS (`469/469` keys, 0 missing/empty, 0 `{@html}`, 0 unsafe sinks, 0 emojis in `SessionLeaderboardPage.svelte`) |
| **Active Session Direct Link** | `/leaderboard/session/:sessionId` live green badge, Padel Mexicano `D` col, ETag/304 5s polling, header + row `Share Activity` 9:16 `<canvas>` | Independent Playwright probe (`360px`/`375px`) | PASS (`W/"b1c4f643db8098f7" -> 304`, 2 polls, `PADEL · MEXICANO` canvas) |
| **Post-End Session Persistence** | Exact same URL after `PATCH /api/sessions/:id { status: 'completed' }` (live transition + fresh reload): `Completed` badge, polling stops, never `"No active session"`, header + row `Share Activity` render canvas | Independent Playwright probe | PASS (0 polls in 6s after `Completed`, header + row canvas OK) |
| **Ad-hoc Session (`clubId: null`)** | Renders cleanly without `All-time club` pill, `Completed` badge, working `Share Activity` canvas | Independent Playwright probe | PASS |
| **Club Deep-link & Isolation** | `/leaderboard/:clubId?session=:sessionId` opens `Session` tab; cross-club `sessionId` leaks 0 data | Independent Playwright probe | PASS (`ClubA?session=B` leaked 0 bytes) |
| **Invalid / Truncated UUID 404** | 35-char truncated club UUID (`b8bfd891-35bc-4622-92e6-5e634297279`) & invalid `sessionId` (`non-existent`) render clean not-found states with 0 crash | Independent Playwright probe | PASS (`Club not found` & `Session not found`) |
| **Copy Link Entry Points & Touch Targets** | `LivePage` (Host & Read-Only), `RankingPage` (0 scored & >0 scored), `SessionLeaderboardPage`, `ClubLeaderboardPage`, `HistoryDetailPage` copy full 36-char UUID URL, `>=44px` height, zero overflow at `360px`/`375px` | Independent Playwright probe | PASS (all `44px`, full 36-char UUID URL) |
| **Security, CSP & Privacy** | CSP on `/leaderboard/session/*` (`font-src 'self'`, `img-src 'self' data:`), 0 `/api/payment-accounts` calls, 0 unexpected console/page/CSP errors | Independent Playwright probe | PASS |

### I. Final Verification Result (`ZAY-74`, 2026-12-28)

Verdict: **VERDICT: PASS** — **0 blocking defects**, **1 non-blocking operational note**.

| Check | Command / Source | Result |
|---|---|---|
| Backend/DB diff | `git diff --stat -- src/server migrations` | PASS — empty (pure frontend change) |
| Types & Svelte a11y | `npm run typecheck` | PASS — `tsc` clean, `svelte-check` 0 errors / 0 warnings |
| Production build | `npm run build` | PASS — `3.26s`; PWA SW precache 11 entries (`565.05 KiB`) |
| Full regression suite | `npm test` | PASS — `11/11` files, `87/87` tests (`69.82s`) |
| E2E repeatability (Run 1) | `npx vitest run tests/e2e-browser.test.ts` | PASS — `7/7` tests (`68.35s`, tests `67.90s`) |
| E2E repeatability (Run 2) | `npx vitest run tests/e2e-browser.test.ts` | PASS — `7/7` tests (`65.64s`, tests `65.02s`) |
| i18n parity & DOM safety | Node parity script + grep | PASS — `469/469` EN/ID keys, 0 `{@html}`, 0 unsafe DOM sinks, 0 emojis |
| Independent QA edge probe | `scratch/zay74-probe.mjs` (outside repo) against `dist/server/entry-node.js` + SQLite | PASS — `11/11` checks |

Independent probe summary (`11/11` PASS):
1. CSP headers on `/leaderboard/session/*` enforce `font-src 'self'` and `img-src 'self' data:`.
2. `GET /api/sessions/:id` returns weak ETag and responds `304 Not Modified` on matching `If-None-Match`.
3. `Share link` (0-scored & Live) on `LivePage` (Host `44px`, Read-Only `44px`) and `RankingPage` (`44px`) copies the full untruncated 36-char UUID URL.
4. `RankingPage` (>0 scored) `Share link` copies the full 36-char UUID URL.
5. Active `/leaderboard/session/:id` (Padel Mexicano): `Live` badge, `D` column, active 5s ETag polling (2 requests), `Share link` (`44px`), header `Share recap` (`44px`), row `Share recap` (`44px`), and `PADEL · MEXICANO` 9:16 `<canvas>`.
6. Post-End Session persistence (`PATCH /api/sessions/:id { status: 'completed' }`): live transition & fresh reload both show `Completed`, 0 polls over 6s, never shows `"No active session"`, and both header & row `Share Activity` render the 9:16 `<canvas>`.
7. `HistoryDetailPage` `Share link` (`44px`) copies the full 36-char UUID URL with zero overflow at `360px`/`375px`.
8. Ad-hoc non-club session (`clubId: null`) hides the `All-time club` pill, shows `Completed`, and renders `Share Activity` canvas cleanly.
9. Club deep-link `/leaderboard/:clubId?session=:sessionId` opens the `Session` tab (`Share link` `44px`); cross-club `ClubA?session=B` leaks 0 bytes of Club B data.
10. Truncated 35-char club UUID (`b8bfd891-35bc-4622-92e6-5e634297279`) shows `Club not found` and invalid `sessionId` (`non-existent`) shows `Session not found` with zero crash or overflow.
11. Zero `/api/payment-accounts` calls on public routes, zero unexpected console/page/CSP errors.

Non-blocking note:
1. The user-reported link `https://badminton-random-match.zayyanabdillah.workers.dev/leaderboard/b8bfd891-35bc-4622-92e6-5e634297279` contains a truncated 35-char club UUID (missing 1 hex character from the standard 36-char UUID). The app correctly handles it as `Club not found` with zero crash or data leak; the new `Share link` buttons always copy the full untruncated 36-char UUID URL.

---

## Feature Deduplication Cleanup QA Plan (`ZAY-76`)

Independently verifies `ZAY-75` (Option 1 full feature deduplication: single canonical `/leaderboard/session/:sessionId` share URL, shared `SessionLeaderboardTable.svelte` across all 4 hosts, `HistoryPage` archive-only cleanup, `MorePage` shortcut cleanup, and unified `Club link` / `Session link` / `Share recap` icons & labels). Pure frontend refactor: zero backend or DB migration changes.

### J. Acceptance Verification Matrix

| Area | Verification Scope | Method | Status |
|---|---|---|---|
| **Backend/DB Purity** | Zero changes under `src/server/` or `migrations/` | `git diff --stat -- src/server migrations` | PASS (empty diff) |
| **Typecheck & Build** | `npm run typecheck` (`tsc --noEmit` + `svelte-check`), `npm run build` | CLI | PASS (0 errors, 0 warnings; built in `2.87s`, PWA precache 11 entries, `535.87 KiB`, JS bundle `458.91 kB`) |
| **Full Test Suite** | All 11 test files (unit, API, property, security, payment, recap, multi-sport, E2E) | `npm test` | PASS (`11/11` files, `87/87` tests in `66.55s`) |
| **E2E Flake Check** | 2 consecutive repeat runs of `tests/e2e-browser.test.ts` | `npx vitest run` ×2 | PASS (Run 1: `7/7` in `66.23s`; Run 2: `7/7` in `65.42s`; 0 flakes) |
| **i18n & DOM Hygiene** | EN/ID key parity, `{@html}`, unsafe DOM sinks, emoji chrome | Node + grep | PASS (`466/466` keys, 0 missing/empty, 0 `{@html}`, 0 unsafe sinks, 0 emojis in `SessionLeaderboardTable.svelte` & `SessionLeaderboardPage.svelte`) |
| **Shared `SessionLeaderboardTable`** | Renders cleanly with expandable rows + per-player `Share2` (`>=44px`) across all 4 hosts (`SessionLeaderboardPage`, `ClubLeaderboardPage`, `RankingPage`, `HistoryDetailPage`) for Badminton Rally & Padel Mexicano | Independent Playwright probe (`360px`/`375px`) | PASS |
| **Canonical Session URL & Post-End** | `/leaderboard/session/:sessionId` works live (5s ETag polling), persists `Completed` after `End Session` (0 polls in 6s, header + row `Share2` canvas), ad-hoc (`clubId: null`) hides `All-time club` pill, 404 renders `Session not found` | Independent Playwright probe | PASS |
| **Club Hub Cleanup** | `/leaderboard/:clubId?session=:sessionId` defaults to `All-time` (no duplicate deep-link); `Session` tab has 0 redundant `Session link` / `Share link` buttons; strict club isolation & row `Share2` intact | Independent Playwright probe | PASS |
| **HistoryPage & MorePage Cleanup** | `HistoryPage` renders Session Archive directly (0 duplicate `All-time`/`Sessions` tabs); `MorePage` shows only Language, Backup & restore, About & license (0 duplicate Cost Splitter row) | Independent Playwright probe | PASS |
| **Unified Share Labels & Touch Targets** | `Club link` / `Link klub` (`PlayersPage` & `RankingPage` All-time), `Session link` / `Link sesi` (`LivePage`, `RankingPage` This session, `HistoryDetailPage`, `SessionLeaderboardPage`), `Share recap` / `Bagikan recap` (`ShareRecapSheet`), `>=44px` height, 0px overflow at `360px`/`375px` | Independent Playwright probe | PASS (`44px` across all buttons, full 36-char UUID URLs) |
| **Security, CSP & Privacy** | CSP (`font-src 'self'`, `img-src 'self' data:`), 0 `/api/payment-accounts` calls on public routes, 0 unexpected console/page/CSP errors | Independent Playwright probe | PASS |

### K. Final Verification Result (`ZAY-76`, 2026-12-28)

Verdict: **VERDICT: PASS** — **0 blocking defects**, **1 non-blocking note**.

| Check | Command / Source | Result |
|---|---|---|
| Backend/DB diff | `git diff --stat -- src/server migrations` | PASS — empty (pure frontend refactor) |
| Types & Svelte a11y | `npm run typecheck` | PASS — `tsc` clean, `svelte-check` 0 errors / 0 warnings |
| Production build | `npm run build` | PASS — `2.87s`; PWA SW precache 11 entries (`535.87 KiB`) |
| Full regression suite | `npm test` | PASS — `11/11` files, `87/87` tests (`66.55s`) |
| E2E repeatability (Run 1) | `npx vitest run tests/e2e-browser.test.ts` | PASS — `7/7` tests (`66.23s`, tests `65.80s`) |
| E2E repeatability (Run 2) | `npx vitest run tests/e2e-browser.test.ts` | PASS — `7/7` tests (`65.42s`, tests `64.84s`) |
| i18n parity & DOM safety | Node parity script + grep | PASS — `466/466` EN/ID keys, 0 `{@html}`, 0 unsafe sinks, 0 emojis |
| Independent QA edge probe | `scratch/zay76-probe.mjs` (outside repo) against `dist/server/entry-node.js` + SQLite | PASS — `10/10` checks |

Independent probe summary (`10/10` PASS):
1. CSP headers on `/leaderboard/session/*` enforce `font-src 'self'` and `img-src 'self' data:`.
2. `RankingPage` labels & shared table: `Session link` (`44px`), `Club link` (`44px`, copies full 36-char `/leaderboard/:clubId`), row `Share2` (`44px`), and `LivePage` `Session link` (`44px`).
3. `PlayersPage` `Club link` menu action copies full 36-char `/leaderboard/:clubId` URL.
4. `HistoryPage` renders archive directly with 0 duplicate `All-time` / `Sessions` tabs.
5. `MorePage` shows only Language, Backup & restore, and About & license (0 duplicate Cost Splitter row).
6. `HistoryDetailPage` shared Badminton table + `Session link` (`44px`) + row `Share2` OK.
7. `SessionLeaderboardPage` live Padel Mexicano polling -> `Completed` (0 polls in 6s) -> reload, `Session link` (`44px`), and `Share2` 9:16 canvas OK.
8. Ad-hoc (`clubId: null`) hides `All-time club` pill; invalid `sessionId` shows `Session not found`.
9. `ClubLeaderboardPage` defaults to `All-time` even with `?session=`, has 0 redundant `Session link`/`Share link` buttons on Session tab, renders shared table + row `Share2`, and enforces strict club isolation.
10. Zero `/api/payment-accounts` calls on public routes, zero unexpected console/page/CSP errors.

Non-blocking note:
1. Unused i18n key `lb.share_leaderboard` remains in `en.json`/`id.json` (previously flagged by `ZAY-75` reviewer) and can be pruned in a future cleanup.




---

## Multi-Court Badminton Live Umpire & BWF Scoreboard QA Plan (`ZAY-82`)

Independently verifies `ZAY-79` (Backend + Option A Umpire PIN + additive migration `0005_umpire_scoreboard.sql`) and `ZAY-80` (Frontend Umpire/Scoreboard routes + `BadmintonCourtBoard.svelte` + `UmpireControlSheet.svelte`) on branch `feat/badminton-umpire-scoreboard`.

### L. Acceptance Verification Matrix

| Area | Verification Scope | Method | Status |
|---|---|---|---|
| **Typecheck & Build** | `npm run typecheck` (`tsc --noEmit` + `svelte-check`), `npm run build` | CLI | PASS (0 errors, 0 warnings; built in `3.14s`, JS bundle `553.79 kB`, PWA precache `11 entries`, `635.60 KiB`) |
| **Full Test Suite** | All 14 test files (unit, API, property, security, payment, recap, multi-sport, umpire/scoreboard, E2E) | `npm test` | PASS (`14/14` files, `120/120` tests in `70.36s`) |
| **E2E Flake Check** | 2 consecutive repeat runs of `tests/e2e-umpire-scoreboard.test.ts` + `tests/e2e-browser.test.ts` | `npx vitest run` ×2 | PASS (Run 1: `2/2` files, `9/9` tests in `66.02s`; Run 2: `2/2` files, `9/9` tests in `65.63s`; 0 flakes) |
| **i18n & DOM Hygiene** | EN/ID key parity, `{@html}`, unsafe DOM sinks (`innerHTML`, `outerHTML`, `document.write`, `insertAdjacentHTML`, `eval`, `new Function`, `localStorage`, `sessionStorage`), emoji UI chrome | Node + grep across 5 new Svelte files | PASS (`553/553` keys, `76` `umpire.*`, `11` `scoreboard.*`, 0 missing/empty, 0 `{@html}`, 0 unsafe sinks, 0 emojis) |
| **Concurrent 2-Court Live Scoring** | Simultaneous Umpire 1, Umpire 2, Public Scoreboard 1, Public Scoreboard 2; Court 1 updates Scoreboard 1 without affecting Court 2 | Independent Playwright probe | PASS |
| **BWF Doubles (2v2) Positioning** | Initial `0-0` right-box serve, Swap Partners (`↑↓`) at `0-0`, even=right / odd=left, serving-side swap ONLY on serve win (not side-out), Swap Sides (`⇄`), multi-step Undo to `0-0`, deuce `20-20`→`23-21` + Finish + Round 2 auto-advance + leaderboard sync | Independent Playwright probe | PASS |
| **BWF Singles (1v1) Positioning** | Initial `0-0` right-box serve, diagonal odd/even movement, Swap Partners hidden, Undo to `0-0` | Independent Playwright probe | PASS |
| **Option A PIN Lifecycle & Isolation** | Wrong PIN localized error (no raw `401`), cross-court `403` on Court 2 `PATCH /live-score` & `POST /finish-live`, read-only DOM purity (0 edit buttons), immediate `401` lockout + re-unlock on PIN rotate, `401` after PIN disable, `Session ended` + 0 polls in `4.5s` after `End Session` | Independent Playwright probe | PASS |
| **Americano Override** | `POST /finish-live` with partial score (`10-5`, target `21`) returns `400` without override and `200` with `allowAmericanoOverride: true` | Independent Playwright probe | PASS |
| **Responsive Viewports & Touch Targets** | Portrait `360x800` & `375x812` Rotate-to-Landscape overlay + "Continue in portrait" fallback (`0px` overflow); mobile landscape `812x375` key controls `>=44px` (`0px` overflow) | Independent Playwright probe | PASS |
| **Regression & Privacy** | Manual `ScoreEntrySheet` / Padel Mexicano score entry, Cost Splitter (`GET /expense`), Direct Session Leaderboard Share Link (`/leaderboard/session/:sid`), `0` `/api/payment-accounts` calls on public routes, `0` unexpected console/page/CSP errors | Independent Playwright probe + E2E suite | PASS |

### M. Final Verification Result (`ZAY-82`, 2026-12-29)

Verdict: **VERDICT: PASS** — **0 blocking defects**, **3 non-blocking notes** (carried forward from ZAY-80 review for optional polish).

| Check | Command / Source | Result |
|---|---|---|
| Types & Svelte a11y | `npm run typecheck` | PASS — 0 errors, 0 warnings |
| Production build | `npm run build` | PASS — `3.14s`; JS `553.79 kB`; PWA precache `11 entries` (`635.60 KiB`) |
| Full regression suite | `npm test` | PASS — `14/14` files, `120/120` tests (`70.36s`) |
| E2E repeatability (Run 1) | `npx vitest run tests/e2e-umpire-scoreboard.test.ts tests/e2e-browser.test.ts` | PASS — `2/2` files, `9/9` tests (`66.02s`; `e2e-umpire-scoreboard` `9178ms`) |
| E2E repeatability (Run 2) | `npx vitest run tests/e2e-umpire-scoreboard.test.ts tests/e2e-browser.test.ts` | PASS — `2/2` files, `9/9` tests (`65.63s`; `e2e-umpire-scoreboard` `9216ms`) |
| i18n parity & DOM safety | Node parity script + grep | PASS — `553/553` EN/ID keys, 0 `{@html}`, 0 unsafe sinks, 0 emojis |
| Independent QA edge probe | `scratch/zay82-probe.mjs` (outside repo) against `dist/server/entry-node.js` + SQLite | PASS — `13/13` checks |

Independent probe summary (`13/13` PASS):
1. Option A wrong PIN shows clean localized error without leaking raw `401`.
2. Mobile landscape `812x375` has `0px` horizontal overflow and all key controls `>=44px`.
3. BWF Doubles 2v2: `0-0` right-box serve, Swap Partners at `0-0`, odd/even box movement, serving-side swap only on serve win, Swap Sides, and multi-step Undo back to `0-0`.
4. Concurrent 2-Court scoring & Public Scoreboard 1/2 isolation with read-only DOM purity (0 edit controls).
5. Option A cross-court isolation (`403` on Court 2 `PATCH /live-score` and `POST /finish-live`).
6. Deuce `20-20` -> `23-21` completion, `Finish Match`, Round 2 generation, auto-advance on Scoreboard 1 & Umpire 1, and leaderboard sync (`8` player-match entries).
7. Option A PIN lifecycle: rotate (`401` + UI re-unlock prompt), disable (`401`), and `End Session` (`Session ended` + 0 polls in `4.5s`).
8. Direct Session Leaderboard share link (`/leaderboard/session/:sid`) renders `Completed` cleanly.
9. BWF Singles 1v1: `0-0` right-box serve, diagonal odd/even movement, Swap Partners hidden, Undo back to `0-0`.
10. Americano `POST /finish-live`: `400` without override, `200` with `allowAmericanoOverride: true`.
11. Responsive portrait `360x800` & `375x812`: Rotate-to-Landscape overlay, "Continue in portrait" fallback, and `0px` horizontal overflow.
12. Regression: Padel Mexicano creation, manual score entry (`PATCH /api/matches/:id/score`), and Cost Splitter (`GET /api/sessions/:id/expense`) OK.
13. Zero `/api/payment-accounts` calls on public routes and zero unexpected console/page errors.

Non-blocking notes (optional follow-up polish):
1. Matches scored manually via `ScoreEntrySheet` (`scoreDetail: null`) show the waiting state on `/scoreboard` & `/umpire` rather than a synthesized final banner (previously noted in `ZAY-80` review).
2. `allowAmericanoOverride` checkbox label in `UmpirePage.svelte` uses `min-h-[36px]` (recommend bumping to `min-h-[44px]` for strict touch target consistency).
3. Minor cleanups noted in `ZAY-80` review: clear the 1s local clock interval in `ScoreboardPage.svelte` when ended, add `Escape` handling on the inline Finish dialog in `UmpirePage.svelte`, and clear flash/pop timers on unmount in `BadmintonCourtBoard.svelte`.

---

## Umpire Fullscreen Toggle, Landscape Lock & PWA Orientation QA Plan (`ZAY-84`)

Independently verifies bug fix `ZAY-83` on branch `fix/umpire-fullscreen` (`src/web/lib/fullscreen.ts`, `UmpirePage.svelte`, `ScoreboardPage.svelte`, `vite.config.ts`, `index.html`, EN/ID i18n, and `tests/e2e-umpire-scoreboard.test.ts`).

### N. Acceptance Verification Matrix

| Area | Verification Scope | Method | Status |
|---|---|---|---|
| **Backend/DB Purity** | Zero changes under `src/server/` or `migrations/` | `git diff --stat -- src/server migrations` | PASS (empty diff) |
| **Typecheck & Build** | `npm run typecheck`, `npm run build`, `dist/web/manifest.webmanifest`, `index.html` meta | CLI | PASS (0 errors, 0 warnings; `3.59s`; JS `557.05 kB`; precache `11 entries`, `638.99 KiB`; `"orientation":"any"`; `viewport-fit=cover`, `mobile-web-app-capable="yes"`, `apple-mobile-web-app-status-bar-style="black-translucent"`) |
| **Full Test Suite** | All 14 test files | `npm test` | PASS (`14/14` files, `121/121` tests in `66.12s`) |
| **E2E Flake Check** | 2 consecutive runs of `tests/e2e-umpire-scoreboard.test.ts` + `tests/e2e-browser.test.ts` | `npx vitest run` ×2 | PASS (Run 1: `2/2` files, `10/10` tests in `66.11s`; Run 2: `2/2` files, `10/10` tests in `65.86s`; 0 flakes) |
| **i18n & DOM Hygiene** | EN/ID key parity, `{@html}`, unsafe DOM sinks, emoji UI chrome | Node + grep | PASS (`557/557` keys, `79` `umpire.*`, `12` `scoreboard.*`, 0 missing/empty, 0 `{@html}`, 0 unsafe sinks, 0 emojis) |
| **Supported Fullscreen API** | `umpire-fullscreen-btn` (`>=44x44px`), `portrait-fullscreen-btn` (`>=44px`), `ScoreboardPage` fullscreen toggle, opportunistic `screen.orientation.lock('landscape')` / `unlock()` | Independent Playwright probe (`scratch/zay84-probe.mjs`) | PASS (`["enter","lock:landscape","exit","unlock"]`) |
| **Unsupported Fullscreen API (iOS Safari Sim)** | Stub `fullscreenEnabled = false` + remove `requestFullscreen`/`webkitRequestFullscreen`; 0 broken buttons on `/umpire` & `/scoreboard`, `fixed inset-0` fills viewport, `0px` overflow | Independent Playwright probe | PASS |
| **Responsive & Polish Checks** | `0px` overflow at `360x800`, `375x812`, `812x375` with bottom-bar fullscreen btn; `allowAmericanoOverride` label `>=44px`; `Escape` closes Finish Match dialog; 0 `/api/payment-accounts` calls; 0 unexpected console/page errors | Independent Playwright probe | PASS (`allowAmericanoOverride` label `44px`) |

### O. Final Verification Result (`ZAY-84`, 2026-12-29)

Verdict: **VERDICT: PASS** — **0 blocking defects**, **0 new regressions**.

| Check | Command / Source | Result |
|---|---|---|
| Backend/DB diff | `git diff --stat -- src/server migrations` | PASS — empty |
| Types & Svelte a11y | `npm run typecheck` | PASS — 0 errors, 0 warnings |
| Production build & manifest | `npm run build` + `dist/web/manifest.webmanifest` | PASS — `"orientation":"any"`, PWA precache `11 entries` (`638.99 KiB`) |
| Full regression suite | `npm test` | PASS — `14/14` files, `121/121` tests (`66.12s`) |
| E2E repeatability (Run 1) | `npx vitest run tests/e2e-umpire-scoreboard.test.ts tests/e2e-browser.test.ts` | PASS — `2/2` files, `10/10` tests (`66.11s`; `e2e-umpire-scoreboard` `9583ms`) |
| E2E repeatability (Run 2) | `npx vitest run tests/e2e-umpire-scoreboard.test.ts tests/e2e-browser.test.ts` | PASS — `2/2` files, `10/10` tests (`65.86s`; `e2e-umpire-scoreboard` `9470ms`) |
| i18n parity & DOM safety | Node parity script + grep | PASS — `557/557` EN/ID keys, 0 `{@html}`, 0 unsafe sinks, 0 emojis |
| Independent QA probe | `scratch/zay84-probe.mjs` (outside repo) | PASS — `7/7` checks |

Unchecked on physical hardware: real Android Chrome landscape orientation lock and real iOS Safari/standalone PWA viewport insets.

---

## High-Contrast Scoreboard & Umpire Score Tiles QA Plan (`ZAY-86`)

Independently verifies `ZAY-85` (Option 1 dark flip-card score plaques + Shuttle Volt serving border on both `/scoreboard` and `/umpire`) on branch `feat/scoreboard-high-contrast-tiles`.

### P. Acceptance Verification Matrix

| Area | Verification Scope | Method | Status |
|---|---|---|---|
| **Diff Scope Purity** | Empty diff on `src/server/` & `migrations/`; only `BadmintonCourtBoard.svelte` + `e2e-umpire-scoreboard.test.ts` modified by FE (plus local-only `wrangler.toml`) | `git diff --stat -- src/server migrations` & `git status --short` | PASS |
| **Typecheck & Build** | `npm run typecheck`, `npm run build` | CLI | PASS (0 errors, 0 warnings; built in `3.12s`; JS `556.76 kB`; PWA precache `11 entries`, `639.70 KiB`) |
| **Full Test Suite** | All 14 test files | `npm test` | PASS (`14/14` files, `121/121` tests in `66.65s`) |
| **E2E Flake Check** | 2 consecutive runs of `tests/e2e-umpire-scoreboard.test.ts` + `tests/e2e-browser.test.ts` | `npx vitest run` ×2 | PASS (Run 1: `2/2` files, `10/10` tests in `66.01s`; Run 2: `2/2` files, `10/10` tests in `65.75s`; 0 flakes) |
| **i18n & DOM Hygiene** | EN/ID key parity, `{@html}`, unsafe DOM sinks, emoji UI chrome | Node + grep | PASS (`557/557` keys, 0 missing/empty, 0 `{@html}`, 0 unsafe sinks, 0 emojis) |
| **Computed Styles & Serving Border** | `bg: rgba(9, 14, 26, 0.9)`, `borderTopWidth >= 2px`, serving `rgb(184, 230, 53)` (`#B8E635`), non-serving/completed `rgba(255, 255, 255, 0.6)`, dynamic swap on side-out, both white-translucent on finish | Independent Playwright probe (`scratch/zay86-probe.mjs`) | PASS (tested on double-digit `14-11` -> `15-12` -> completed) |
| **Center Tap-Through** | Direct center click on `score-tile-left` / `score-tile-right` in `/umpire` triggers +1 via `tap-half-*` (`pointer-events: none` passthrough) | Independent Playwright probe | PASS |
| **6-Viewport Geometry & Privacy** | `0px` horizontal overflow & `0` bounding-box overlaps (tiles vs 4 player boxes, `swap-sides-btn`, header, bottom bar) across `360x800`, `375x812`, `667x375`, `812x375`, `1280x720`, `1920x1080` on both `/umpire` and `/scoreboard`; `0` `/api/payment-accounts` calls; `0` unexpected console/page errors | Independent Playwright probe | PASS |

### Q. Final Verification Result (`ZAY-86`, 2026-12-30)

Verdict: **VERDICT: PASS** — **0 blocking defects**, **0 regressions**.

| Check | Command / Source | Result |
|---|---|---|
| Backend/DB diff | `git diff --stat -- src/server migrations` | PASS — empty |
| Types & Svelte a11y | `npm run typecheck` | PASS — 0 errors, 0 warnings |
| Production build | `npm run build` | PASS — `3.12s`; JS `556.76 kB`; PWA precache `11 entries` (`639.70 KiB`) |
| Full regression suite | `npm test` | PASS — `14/14` files, `121/121` tests (`66.65s`) |
| E2E repeatability (Run 1) | `npx vitest run tests/e2e-umpire-scoreboard.test.ts tests/e2e-browser.test.ts` | PASS — `2/2` files, `10/10` tests (`66.01s`; `e2e-umpire-scoreboard` `9674ms`) |
| E2E repeatability (Run 2) | `npx vitest run tests/e2e-umpire-scoreboard.test.ts tests/e2e-browser.test.ts` | PASS — `2/2` files, `10/10` tests (`65.75s`; `e2e-umpire-scoreboard` `9530ms`) |
| i18n parity & DOM safety | Node parity script + grep | PASS — `557/557` EN/ID keys, 0 `{@html}`, 0 unsafe sinks, 0 emojis |
| Independent QA probe | `scratch/zay86-probe.mjs` (outside repo) | PASS — `6/6` checks (12 route × viewport combos) |

Unchecked on physical hardware: real-world viewing distance legibility under bright outdoor/hall glare on physical phones/tablets/TVs.
