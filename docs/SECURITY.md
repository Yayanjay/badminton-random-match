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
