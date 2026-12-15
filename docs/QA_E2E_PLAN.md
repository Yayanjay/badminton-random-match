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
