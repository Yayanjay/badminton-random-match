# Security Audit Report — Badminton Random Match (ZAY-37)

**Audit Scope:** Full-stack OWASP AppSec & Blue Team audit across the Hono TypeScript API, `HOST_PIN` Authentication, Dual SQLite/D1 Adapters, Raw SQL Repositories, JSON Backup/Import, Svelte 5 PWA (`src/web/`, `dist/web/`), Workbox Service Worker, Security Headers, Production Dependencies, and Docker/Cloudflare Configs.  
**Initial Backend Audit:** 2026-12-14 (Conditional Pass — 1 High, 2 Medium, 4 Low, 1 Info)  
**Final Sign-Off Re-Verification:** 2026-12-14 (Post `ZAY-39` remediation & `ZAY-32`–`ZAY-36` Frontend PWA build)  
**Auditor:** Security Specialist (Blue Team & AppSec Auditor)  
**Final Release Verdict:** **PASS** (0 Critical, 0 High, 0 Medium blockers remaining)

---

## 1. Executive Summary

All High and Medium findings from the initial backend audit (`SEC-01`, `SEC-02`, `SEC-03`) as well as the Low auth/header/dependency hardening items (`SEC-05`, `SEC-06`, `SEC-07` dependency advisory) have been remediated in `ZAY-39` and independently verified. The newly built Svelte 5 + Tailwind PWA (`ZAY-32`–`ZAY-36`) passes XSS, DOM-sink, zero-telemetry, Workbox caching safety, and strict `Content-Security-Policy` compatibility checks with zero findings.

The application is cleared for **v1.0 Open-Source (MIT) Release** from an application security standpoint.

---

## 2. Final Acceptance Criteria Matrix (ZAY-37)

| Area | Status | Verification Evidence |
| :--- | :--- | :--- |
| `HOST_PIN` constant-time verify & fail-closed `503` | **PASS** | SHA-256 constant-time digest compare (`src/server/auth/pin.ts`); fails closed `503` when unset or `<4` chars (`middleware.ts`, `auth.routes.ts`). |
| Cookie flags (`HttpOnly`, `SameSite=Lax`, `Secure` on HTTPS) | **PASS** | `buildHostSetCookieHeader()`; `X-Forwarded-Proto` gated behind `TRUST_PROXY` (`SEC-05` fixed). |
| Brute-force rate limiting (5 attempts / 15 min) | **PASS** | `SEC-01` fixed: `TRUST_PROXY` defaults to `false` on Node, real socket IP via `getConnInfo(c)`, Cloudflare mode trusts only `cf-connecting-ip`. |
| 100% Parameterized Raw SQL (SQLite + D1) | **PASS** | Zero string-concatenated user input across all 6 repositories and both DB adapters (`BetterSqliteAdapter`, `D1Adapter`). |
| Request body caps & JSON Backup Import (5 MB) | **PASS** | `SEC-02` & `SEC-03` fixed: streaming `getReader()` + immediate `reader.cancel()` (`413`) at `4 KB` (`/api/auth/unlock`), `256 KB` (standard JSON APIs), and `5 MB` (`/api/backup/import`). |
| Input validation on all user fields | **PASS** | Strict bounds on club/player names, titles, scores, integer money, notes, and cross-table FK checks on backup restore. |
| Svelte 5 PWA XSS & DOM Sink Audit | **PASS** | Zero `{@html}`, `innerHTML`, `eval`, `new Function`, or `javascript:` URLs in `src/web/`; all user fields auto-escaped. |
| Zero External CDN / Telemetry & CSP / PWA SW | **PASS** | Zero external runtime fetches in `dist/web/`; self-hosted fonts; no inline `<script>` in `index.html`; Workbox `sw.js` marks `/api/*` as `NetworkOnly` & denylisted from navigation fallback. |
| Docker, Cloudflare Configs & Dependencies | **PASS** | Non-root `USER node`, no hardcoded secrets, `Cache-Control: no-store` on `/api/auth/*`, `Permissions-Policy`, HSTS on HTTPS, `npm audit --omit=dev` = **0 vulnerabilities**. |

---

## 3. Remediation Re-Verification (`ZAY-39`)

| ID | Severity | Finding | Final Status | Verification Notes |
| :--- | :--- | :--- | :--- | :--- |
| **SEC-01** | High | Spoofable IP headers bypassed PIN rate limit; missing Node socket IP fallback | **VERIFIED FIXED** | `entry-node.ts` defaults `TRUST_PROXY=false`; `node-ip.ts` resolves socket IP via `@hono/node-server/conninfo` (`getConnInfo`); `extractClientIp` enforces `none` / `proxy` / `cloudflare` modes; verified by 4 HTTP E2E tests in `tests/security-hardening.test.ts`. *(Operator note: when `TRUST_PROXY=true`, configure reverse proxy to overwrite `X-Forwarded-For`, as documented in `README.md`.)* |
| **SEC-02** | Medium | Missing body size cap on unauthenticated `POST /api/auth/unlock` and JSON APIs | **VERIFIED FIXED** | `bodyLimitMiddleware` in `src/server/http/body-limit.ts` + `app.ts` enforces `4 KB` on `/api/auth/unlock` and `256 KB` on all other JSON write routes (`413 PAYLOAD_TOO_LARGE`). |
| **SEC-03** | Medium | `POST /api/backup/import` buffered full chunked body before 5 MB rejection | **VERIFIED FIXED** | `backup.routes.ts` uses `readBoundedBody()`, streaming via `ReadableStream.getReader()` and calling `reader.cancel()` immediately upon exceeding 5 MB. |
| **SEC-05** | Low | Untrusted `X-Forwarded-Proto` & `HOST_PIN` trim consistency | **VERIFIED FIXED** | `isHttpsRequest()` gates `x-forwarded-proto` behind `trustProxy`; `app.ts` normalizes `hostPin.trim()` once at startup. |
| **SEC-06** | Low | Missing `Cache-Control: no-store` on `/api/auth/*`, `Permissions-Policy`, HSTS | **VERIFIED FIXED** | `app.ts` + `auth.routes.ts` set `Cache-Control: no-store` on all `/api/auth/*` responses (including errors); `securityHeadersMiddleware()` and `entry-worker.ts` set `Permissions-Policy` and HTTPS `Strict-Transport-Security`. |
| **SEC-07** | Low | `@hono/node-server` advisory (`GHSA-rmxm-3fg6-px4f`) & optional Compose hardening | **PARTIALLY CLOSED (Accepted)** | `@hono/node-server` upgraded to `^2.1.12` (`npm audit --omit=dev` reports **0 vulnerabilities**). Optional `docker-compose.yml` `cap_drop: [ALL]` / `no-new-privileges:true` remains a non-blocking VPS hardening enhancement. |
| **SEC-04** | Low | Unbounded `IN (...)` parameter count on sessions with >100 rounds (D1 100-param limit) | **ACCEPTED (Non-Blocking)** | Operational edge case for unusually long >100-round sessions on Cloudflare D1; track for v1.1 if needed. |
| **SEC-08** | Info | Backup `warnings_json` item-shape validation & total row count cap | **ACCEPTED (Non-Blocking)** | Already JSON-array validated and 5 MB bounded; safe for v1. |

---

## 4. Frontend Svelte 5 PWA Security Audit (`ZAY-32`–`ZAY-36`)

1. **XSS & Dangerous Sinks (`src/web/`):**
   - Full grep across all `.svelte` and `.ts` files confirmed **zero** occurrences of `{@html}`, `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `eval()`, `new Function()`, or `javascript:` URLs.
   - All user-controlled strings (club names, player names, session titles, expense notes) are rendered via Svelte `{expr}` text bindings (auto-escaped).
   - `src/web/lib/api/client.ts` uses `credentials: 'same-origin'` and `encodeURIComponent()` on all dynamic path parameters.
2. **Client Storage & Secrets:**
   - `localStorage` is used exclusively in `src/web/lib/i18n/index.svelte.ts` for UI language (`id`/`en`). No PIN, auth token, or sensitive data is stored in `localStorage` or `sessionStorage`.
   - `src/web/lib/components/HostPinModal.svelte` clears `pin = ''` on modal open, successful unlock, invalid PIN, and rate-limit responses.
3. **Backup & Clipboard Handling:**
   - `src/web/routes/BackupPage.svelte` validates client-side `file.size <= 5 MB` and JSON envelope shape before upload, requires a destructive `ConfirmDialog`, and immediately revokes `URL.createObjectURL(blob)` via `URL.revokeObjectURL(url)` after export download.
   - `src/web/routes/CostSplitterPage.svelte` generates plain-text summaries for `navigator.clipboard.writeText()` with a safe readonly `<textarea>` fallback sheet.
4. **Zero Telemetry, CSP Compatibility & Service Worker (`dist/web/`):**
   - **Zero external runtime requests:** No Google Fonts, external CDNs, analytics, or telemetry beacons in `src/web/` or `dist/web/`. `Plus Jakarta Sans` `.woff2` files are 100% self-hosted in `dist/web/assets/`.
   - **Strict CSP compatibility:** `dist/web/index.html` contains zero inline `<script>` blocks (only same-origin `/assets/index-*.js` and `/registerSW.js`), fully compatible with `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'`.
   - **Workbox Service Worker (`dist/web/sw.js`):** Explicitly denylists `/^\/api\//` from the SPA `NavigationRoute` and registers `/api/*` as `NetworkOnly`, preventing sensitive auth or backup responses from ever being cached offline.

---

## 5. Independent Verification Commands

- `npm test -- --run`: **4 test files, 27/27 tests passed** (`matchmaking.test.ts`, `adapter-parity.test.ts`, `api-auth.test.ts`, `security-hardening.test.ts`).
- `npm audit --omit=dev`: **found 0 vulnerabilities**.
