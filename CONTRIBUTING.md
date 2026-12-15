# Contributing to Badminton Random Match

Thank you for helping improve **Badminton Random Match**! This project is 100% free and open source under the [MIT License](./LICENSE) with zero telemetry and zero monetization.

## Backend & Engine Guidelines

- **Strict Raw SQL Only:** Never add an ORM. Every database query must live in `src/server/repositories/` using parameterized `?` placeholders via `DbAdapter` (`query`, `queryOne`, `execute`, `batch`). Never interpolate user input into SQL strings.
- **Dual Runtime Parity:** Keep backend code compatible with both **Cloudflare Workers (D1)** and **Node.js 22 (`better-sqlite3`)**. Use Web Crypto (`crypto.subtle`) and standard Web APIs in shared server code; keep Node-only imports inside `sqlite-adapter.ts`, `migrate.ts`, and `entry-node.ts`.
- **Atomic Writes:** Multi-table mutations (creating sessions, generating/reshuffling/swapping rounds, recording scores, importing backups) must execute via `db.batch()`.
- **Pure Matchmaking:** `src/shared/matchmaking/` must remain pure, deterministic (seeded), and I/O-free.
- **TypeScript Strict:** Run `npm run typecheck` and `npm test` before submitting a pull request.

## Local Workflow

```bash
npm install
npm run typecheck
npm test
```
