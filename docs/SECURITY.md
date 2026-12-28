# Security Audit Log — Badminton Random Match

*(For the initial v1.0 full-stack AppSec audit `ZAY-37`, see [docs/SECURITY_AUDIT.md](./SECURITY_AUDIT.md).)*

---

## ZAY-58 — Host-Only Multiple Payment Accounts (Bank / E-Wallet) Privacy & Auth Audit

- **Audit Date:** 2026-12-15
- **Auditor:** Security Specialist (Blue Team & AppSec Auditor)
- **Scope:** Architecture spec (`ZAY-54`), UI/UX privacy spec (`ZAY-55`), Backend migration/API/validation/Backup v1 (`ZAY-56`), and Frontend UI/i18n privacy implementation (`ZAY-57`)
- **Backend Verdict (`ZAY-54`–`ZAY-56`):** **PASS** (0 Blocking findings, 2 Non-blocking hardening notes)
- **Frontend Verdict (`ZAY-57`):** **PASS** (0 Blocking findings; `PA-08` verified on `CostSplitterPage.svelte`, `en.json`, `id.json`, and `app.svelte.ts`)
- **Overall ZAY-58 Verdict:** **PASS** (6 Pass, 2 Non-blocking, 0 Blocking)

### Files Reviewed
- `docs/ARCHITECTURE.md` (Section 13, lines 1148–1353)
- `docs/design/DESIGN_SYSTEM.md` (Section 7, lines 630–793)
- `migrations/0003_payment_accounts.sql` (lines 1–31)
- `src/server/app.ts` (lines 1–174)
- `src/server/routes/payment-accounts.routes.ts` (lines 1–91)
- `src/server/repositories/payment-accounts.repo.ts` (lines 1–278)
- `src/server/repositories/backup.repo.ts` (lines 1–349)
- `src/server/routes/backup.routes.ts` (lines 1–50)
- `src/server/routes/sessions.routes.ts` (lines 70–200)
- `src/server/repositories/sessions.repo.ts` (lines 1–120)
- `src/server/routes/expenses.routes.ts` (lines 1–54)
- `src/server/repositories/expenses.repo.ts` (lines 1–289)
- `src/shared/validation.ts` (lines 1–65, 540–1327)
- `src/web/lib/api/client.ts` (lines 355–397)
- `src/web/lib/stores/app.svelte.ts` (lines 1–234)
- `src/web/routes/CostSplitterPage.svelte` (lines 1–1099)
- `src/web/lib/i18n/en.json` (lines 261–297)
- `src/web/lib/i18n/id.json` (lines 261–297)

### Findings Matrix

| ID | Area | Classification | Evidence (`file:line`) | Details & Recommended Fix |
| :--- | :--- | :--- | :--- | :--- |
| **PA-01** | Zero-Leak Auth & `no-store` on All 6 Endpoints | **Pass** | `src/server/routes/payment-accounts.routes.ts:18-88`, `src/server/app.ts:135` | All 6 endpoints (`GET/POST /api/payment-accounts`, `PATCH/DELETE /api/payment-accounts/:accountId`, `GET/PUT /api/sessions/:id/expense/payment-accounts`) enforce `noStore` middleware and `deps.hostGuard` (`401 UNAUTHORIZED` / `503 HOST_PIN_NOT_CONFIGURED` fail-closed). Standard `256 KB` body limit middleware (`app.ts:106-113`) also protects write routes. |
| **PA-02** | Zero-Leak on Public Endpoints & Backup Export | **Pass** | `src/server/repositories/sessions.repo.ts:63-86`, `src/server/repositories/expenses.repo.ts:55-142`, `src/server/routes/sessions.routes.ts:127-160`, `src/server/routes/backup.routes.ts:15-23` | Public `GET /api/sessions/:id`, `GET /api/sessions/active`, and `GET /api/sessions/:id/expense` return **zero** payment account fields, IDs, or `payment_accounts_customized` flags. `GET /api/backup/export` exports `paymentAccounts` & `sessionPaymentAccounts` **only** behind `deps.hostGuard` + `Cache-Control: no-store` (unauthenticated requests fail closed with `401`/`503` and zero account data, per `ARCHITECTURE.md` §13.6). |
| **PA-03** | Raw SQL Safety & Cascade Integrity | **Pass** | `src/server/repositories/payment-accounts.repo.ts:43-277`, `src/server/repositories/backup.repo.ts:48-333`, `migrations/0003_payment_accounts.sql:23-29` | 100% parameterized raw SQL (`?` placeholders) across all queries and atomic `db.batch()` transactions. `buildPlaceholders(accountIds.length)` (`payment-accounts.repo.ts:241`) is bounded to max 20 IDs (safe for D1's 100-param limit). `ON DELETE CASCADE` on both `session_id` and `payment_account_id` prevents orphan/cross-session rows. |
| **PA-04** | Input Validation & Explicit `[]` Override | **Pass** | `src/shared/validation.ts:45,56-58,567-718,1193-1307`, `src/server/repositories/payment-accounts.repo.ts:65-76,240-276` | Server enforces `MAX_PAYMENT_ACCOUNTS = 20`, rejects `\r`/`\n`/ASCII control chars (`CONTROL_CHAR_RE = /[\x00-\x1F\x7F]/`), enforces `accountNumber` charset `/^[A-Za-z0-9\s\-+().]+$/`, enforces all length limits (`providerName` 1–40, `accountNumber` 1–40, `accountHolder` 1–80, `notes` 0–120), validates backup FK references & duplicate PKs, and safely supports explicit `{ accountIds: [] }` override (`payment_accounts_customized = 1`). |
| **PA-05** | XSS / CSP Hygiene | **Pass** | `src/web/` scan (`ZERO_XSS_SINKS`), `src/web/lib/api/client.ts:381-397` | Zero `{@html}`, `innerHTML`, `eval`, `new Function`, or `javascript:` sinks across `src/web/`. Typed client helpers use `credentials: 'same-origin'` and `encodeURIComponent()`. No CSP regressions or new inline scripts/styles. |
| **PA-06** | `Cache-Control: no-store` on `backup/export` Error Responses | **Non-blocking** | `src/server/routes/backup.routes.ts:15-23` | `Cache-Control: no-store` is set inside the handler *after* `deps.hostGuard`, so `401`/`503` error responses omit `no-store` (no PII is leaked, just header consistency with `payment-accounts.routes.ts`). **Fix (Backend Architect):** Attach a `noStore` middleware before `deps.hostGuard` on `/backup/export` and `/backup/import`. |
| **PA-07** | Max-20 Account Cap Check-Then-Insert Race | **Non-blocking** | `src/server/repositories/payment-accounts.repo.ts:65-105` | `SELECT COUNT(*)` and `INSERT INTO payment_accounts` execute as two separate calls. Concurrent Host `POST /api/payment-accounts` requests at 19 accounts could theoretically create a 21st row (minimal risk under single-Host usage). **Fix (Backend Architect):** Enforce the cap atomically inside a transaction or conditional insert in a future hardening pass. |
| **PA-08** | Frontend Host-Only UI & Copy Summary (`ZAY-57`) | **Pass** | `src/web/routes/CostSplitterPage.svelte:68-190,192-329,468-482,734-889,914-1099`, `src/web/lib/stores/app.svelte.ts:154-187`, `src/web/lib/i18n/en.json:261-297`, `src/web/lib/i18n/id.json:261-297` | **Strict Host-Only Privacy:** Transfer Accounts section (`:734-889`) and Add/Edit/Delete sheets (`:914-1099`) are wrapped in `{#if app.isHost}` with zero Read-Only teasers; `$effect` (`:137-146`) makes zero payment-account API calls when `app.isHost === false`; `buildSummaryText()` (`:468-482`) omits the transfer block unless `app.isHost && selectedAccounts.length > 0`. **Lock / 401 / Session-Switch Cleanup:** `app.lockHost()` (`app.svelte.ts:177-187`) and `401 UNAUTHORIZED` (`app.svelte.ts:156-159`) flip `app.isHost = false`, synchronously invoking `clearPaymentState()` (`:148-166`) which wipes `allAccounts`, `selectedAccountIds`, `selectedAccounts`, `usesDefaultFallback`, all form fields, open sheets, and `fallbackCopyText = null` (`:165`), while incrementing `paymentLoadGen` (`:149,176-189`) to drop stale in-flight fetches. **XSS, CSP & Storage Hygiene:** Zero `{@html}`, `innerHTML`, `eval`, inline scripts/styles, or `localStorage`/`sessionStorage` usage for account data; all user fields render as plain Svelte text/inputs; client validation (`:68-72,99-131`) matches `src/shared/validation.ts` (`MAX_PAYMENT_ACCOUNTS = 20`, `CONTROL_CHAR_RE`, `ACCOUNT_NUMBER_RE`, length limits). |

---

## ZAY-69 — Multi-Sport Padel, Mexicano & Scoring JSON Payloads AppSec Audit

- **Audit Date:** 2026-12-28
- **Auditor:** Security Specialist (Blue Team & AppSec Auditor)
- **Scope:** CourtMatch multi-sport Padel & Mexicano backend (`ZAY-67`), frontend (`ZAY-68`), migration `0004_multi_sport_padel.sql`, scoring JSON validation/anti-tamper, Backup v1 dual app-ID compatibility, XSS/CSP/Canvas hygiene, and Host-Only payment-account privacy regression check.
- **Overall ZAY-69 Verdict:** **PASS** (0 Blocking findings, 3 Non-blocking advisories)
- **Execution Mode:** Static code inspection, migration review, and grep checks (read-only audit; no browser tests run concurrently with `ZAY-70`, no application or test code modified).

### Files Reviewed
- `migrations/0004_multi_sport_padel.sql`
- `src/shared/sports.ts`
- `src/shared/scoring/padel-tourney.ts`
- `src/shared/validation.ts`
- `src/server/repositories/backup.repo.ts`
- `src/server/repositories/clubs.repo.ts`
- `src/server/repositories/rounds.repo.ts`
- `src/server/repositories/sessions.repo.ts`
- `src/server/repositories/stats.repo.ts`
- `src/server/routes/backup.routes.ts`
- `src/server/routes/payment-accounts.routes.ts`
- `src/server/routes/rounds.routes.ts`
- `src/server/routes/sessions.routes.ts`
- `src/server/routes/stats.routes.ts`
- `src/server/entry-node.ts`, `src/server/entry-worker.ts`
- `index.html`, `vite.config.ts`
- `src/web/routes/BackupPage.svelte`
- `src/web/lib/recap/canvas-renderer.ts`
- `src/web/routes/CostSplitterPage.svelte` (lock cleanup regression check)
- Cross-repo grep scans across `src/web/`, `src/shared/`, and public `src/server/` routes/repos

### Findings Matrix

| ID | Area | Classification | Evidence (`file:line`) | Details & Recommendation |
| :--- | :--- | :--- | :--- | :--- |
| **MS-01** | Additive Migration Safety (`0004`) | **Pass** | `migrations/0004_multi_sport_padel.sql:1-31` | Strictly additive (`ALTER TABLE ... ADD COLUMN` with safe defaults + `CHECK` constraints, plus two `CREATE INDEX IF NOT EXISTS`). Zero `DROP TABLE` or table rebuilds (safe for Cloudflare D1 + SQLite WAL). Preserves `session_expenses.shuttlecock_*` columns intact. |
| **MS-02** | Raw SQL Parameterization & Injection Safety | **Pass** | `src/server/repositories/{clubs,sessions,rounds,stats,backup}.repo.ts`, `src/server/routes/{sessions,stats,rounds}.routes.ts` | 100% `?`-parameterized raw SQL across all new/modified queries (`?sport=` filters, `clubs.default_sport`, `sessions.sport`, `is_mexicano`, `scoring_mode`, `scoring_config_json`, `matches.score_detail_json`, stats, and backup import/export). Dynamic `WHERE` fragments and `IN (...)` placeholders are strictly built from hardcoded allowlisted strings and `buildPlaceholders()` with bounded chunk sizes (`ROUND_ID_CHUNK_SIZE = 50`). Zero user string interpolation. |
| **MS-03** | Input Validation, Schema Allowlists & Anti-Prototype Pollution | **Pass** | `src/shared/sports.ts:44-62,89-108,195-336`, `src/shared/validation.ts:127-134,274-366,554-614` | Strict enum allowlists (`badminton|padel`, `badminton_rally|padel_social|padel_tournament`, `one_set|short_set|best_of_3`, `golden_point|advantage`). Cross-field checks enforce `sport` vs `scoringMode`, `mexicano` -> `doubles` and `perCourtQueue=false`. `isPlainObject()` + `hasForbiddenProtoKey()` reject `__proto__`, `constructor`, and `prototype`; `Object.getOwnPropertyNames()` rejects unknown keys. |
| **MS-04** | Payload Size Bounds & Server-Side Anti-Tamper Replay | **Pass** | `src/shared/sports.ts:44`, `src/shared/scoring/padel-tourney.ts:12-13,562-756`, `src/shared/validation.ts:554-614` | Hard UTF-8 byte caps enforced: `MAX_SCORING_CONFIG_BYTES = 512`, `MAX_SCORE_DETAIL_BYTES = 8192`, 1–3 sets, `MAX_POINT_HISTORY = 300`. In `live` mode, `validateTournamentScoreDetail()` replays `pointHistory` server-side from scratch and rejects any mismatch in `isComplete`, `winner`, `sets`, or `currentGame`. In `quick` mode, `parseQuickSetScores()` validates legal set/tiebreak scores and rejects `pointHistory` or incomplete states. |
| **MS-05** | Backup v1 Dual App-ID Compatibility | **Pass** | `src/shared/validation.ts:965-969,1007-1274`, `src/server/repositories/backup.repo.ts:96-112`, `src/server/routes/backup.routes.ts:7-55`, `src/web/routes/BackupPage.svelte:60-72` | Exports `app: 'courtmatch'`; server & UI accept both `'courtmatch'` and legacy `'badminton-random-match'`. Validation still enforces `schemaVersion === 1`, `MAX_BACKUP_BYTES = 5 MB` stream-bounded body read, fatal UTF-8 decode, strict `scoring_config_json` & `score_detail_json` checks (only valid when parent session is `padel_tournament`), `is_mexicano` cross-field constraints, and FK/PK integrity. Both `/api/backup/export` and `/api/backup/import` enforce `noStore` middleware before `deps.hostGuard` (`PA-06` **Resolved**). |
| **MS-06** | XSS, CSP & Canvas Rendering Hygiene | **Pass** | `index.html:1-18`, `vite.config.ts:59-64`, `src/server/entry-node.ts:12,81`, `src/server/entry-worker.ts:19,38`, `src/web/lib/recap/canvas-renderer.ts` | Zero `{@html}`, `innerHTML`, `outerHTML`, `document.write`, `eval(`, `new Function(`, `insertAdjacentHTML`, `dangerouslySetInnerHTML`, or `javascript:` sinks across `src/web/` and `src/shared/`. Strict CSP (`default-src 'self'; script-src 'self'; img-src 'self' data:; font-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'`) and `build.assetsInlineLimit: 0` / `sourcemap: false` preserved. `canvas-renderer.ts` renders all user-supplied club/player/session strings purely via `ctx.fillText(fitCanvasText(...))`. |
| **MS-07** | Host-Only Payment Accounts Privacy Regression | **Pass** | `src/server/routes/payment-accounts.routes.ts:18-90`, `src/web/routes/CostSplitterPage.svelte:167-174`, public route/repo grep | All 6 payment-account endpoints still enforce `noStore` + `deps.hostGuard` (`401`/`503` unauthenticated). Zero `payment_account` / `account_number` references exist in public routes/repos (`sessions`, `stats`, `clubs`, `rounds`) or Read-Only UI pages (`ClubLeaderboardPage`, `RankingPage`, `HistoryPage`, `HistoryDetailPage`). Client state still clears on Host lock (`clearPaymentState()`). |
| **MS-08** | `stats.repo.ts` `tourneyMatches` Query Scoping | **Non-blocking** | `src/server/repositories/stats.repo.ts:422-455` | When `filters.clubId` is passed on `sport=padel`, the secondary `tourneyMatches` query does not filter by `p.club_id = ?`. No privacy leak (all clubs/matches are already public and output `rows` are already scoped by `club_id`), only extra DB scan work as clubs grow. **Recommendation:** Scope the `tourneyMatches` query by club ID in a future cleanup pass. |
| **MS-09** | `default_sport` Fallback & `targetScore` Default for `padel_tournament` | **Non-blocking** | `src/shared/validation.ts:310-313` | `padel_tournament` sessions still accept/default `targetScore = 24` even though tournament scoring ignores `targetScore`. Harmless and bounded (`1..99`). **Recommendation:** Keep as-is or document clearly if refactoring wizard validation later. |
| **MS-10** | Live Tiebreak Cap vs Quick Mode Cap | **Non-blocking** | `src/shared/scoring/padel-tourney.ts:12,188-193,434-439` | Live point entry caps total `pointHistory` at `300` entries (anti-DoS bound), whereas quick final score allows tiebreak integers up to `99`. Safe defensive limit; document only if extremely long deuce/tiebreak matches are ever reported. |

### Prior Finding Status Update
- **PA-06 (`Cache-Control: no-store` on `/api/backup/*` errors):** **Resolved** — `noStore` middleware now runs before `deps.hostGuard` on both `GET /api/backup/export` and `POST /api/backup/import` (`src/server/routes/backup.routes.ts:7-11,21,32`).
- **PA-07 (Max-20 account cap race):** Remains **Non-blocking** (unchanged, outside `ZAY-69` scope).
