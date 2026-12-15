# Badminton Random Match

100% free, open-source (**MIT License**), zero-telemetry badminton *mabar* (open-play) matchmaker, live court scoreboard, leaderboard, and cost splitter.

A single TypeScript codebase runs on either:
1. **Cloudflare Workers + Cloudflare D1** ($0 serverless SQLite edge hosting), or
2. **Self-hosted VPS (Docker + Node 22 + local SQLite in WAL mode)**.

## Architecture Highlights

- **Frontend PWA:** Svelte 5 + Tailwind CSS + shadcn-style UI (`Daylight Tournament Court` palette, self-hosted `Plus Jakarta Sans`, Lucide icons, zero external CDN fonts/scripts). Mobile-first 5-tab navigation (`Live`, `Ranking`, `Players`, `History`, `More`), bilingual Indonesian + English toggle, 5-second live polling with weak `ETag` (`304 Not Modified`), 2-tap player swap, fast score entry, cost splitter, and JSON backup/restore UI.
- **Backend API:** Hono + TypeScript (`strict`), parameterized raw SQL only (zero ORM), dual `DbAdapter` (`BetterSqliteAdapter` and `D1Adapter`).
- **Matchmaking Engine:** Pure deterministic seeded Mulberry32 solver (`src/shared/matchmaking/`) supporting Singles/Doubles, fair bench rotation, late joiners, skill balancing, partner/opponent repeat avoidance, gender rules (`any`, `mixed`, `mens`, `womens`) with graceful fallback warnings, `round_by_round`, `full_schedule`, and `americano` modes, plus pre-start reshuffle and 2-player swap.
- **Host Auth:** Single `HOST_PIN` environment variable, constant-time SHA-256 verification via Web Crypto (`crypto.subtle`), HMAC-SHA256 `HttpOnly` cookie (`brm_host`), sliding-window IP rate limit (5 failed attempts / 15 minutes), fail-closed HTTP `503` when `HOST_PIN` is unset or shorter than 4 characters.
- **Portability:** Versioned JSON export/import (`schemaVersion: 1`) moves data cleanly between Cloudflare D1 and VPS SQLite.

## Quick Start (Local Development)

Requires **Node.js 22+**.

```bash
cp .env.example .env
# Edit .env and set HOST_PIN (at least 4 characters)

npm install
npm run migrate
npm run dev      # API server on http://localhost:3000
npm run dev:web  # Svelte 5 Vite dev server on http://localhost:5173 (proxies /api)
```

For a single-server local production preview (serves built PWA from `dist/web`):

```bash
npm run build
HOST_PIN=1234 npm start
```

Verify types and test suite:

```bash
npm run typecheck
npm test
```

## Deploy Option A: Self-Hosted VPS (Docker + SQLite WAL)

```bash
cp .env.example .env
# Set HOST_PIN (required, >= 4 chars) and SESSION_SECRET (recommended) in .env

docker compose up -d --build
```

SQLite data persists in `./data/badminton.db` (mounted to `/app/data`) with `WAL` mode enabled and automatic idempotent migrations on startup. Put Caddy or Nginx in front for HTTPS, and set `TRUST_PROXY=true` in `.env` **only** when behind a trusted reverse proxy that strips/overwrites client `X-Forwarded-For`, `X-Real-IP`, and `X-Forwarded-Proto` headers — this enables accurate per-client IP rate limiting, the `Secure` flag on the `brm_host` cookie, and HSTS (`Strict-Transport-Security`). Leave `TRUST_PROXY=false` (the default) when exposed directly on a LAN or without a trusted reverse proxy so spoofed proxy headers are ignored and the real socket IP is used.

## Deploy Option B: Cloudflare Workers + D1

1. Create a D1 database and update `database_id` in [`wrangler.toml`](./wrangler.toml):
   ```bash
   npx wrangler d1 create badminton-random-match
   ```
2. Apply the SQL schema migration:
   ```bash
   npx wrangler d1 migrations apply DB --remote
   ```
3. Set your host secrets (never commit secrets to `wrangler.toml`):
   ```bash
   npx wrangler secret put HOST_PIN
   npx wrangler secret put SESSION_SECRET
   ```
4. Deploy:
   ```bash
   npx wrangler deploy
   ```
5. **(Recommended) Global Edge Rate Limiting:** On Cloudflare Workers, the built-in PIN brute-force rate limiter (`5 attempts / 15 min`, keyed strictly on `CF-Connecting-IP`) runs in-memory per Worker isolate. For global cross-isolate enforcement, add a free **Cloudflare WAF Rate Limiting rule** targeting `POST /api/auth/unlock` (e.g., 5–10 requests per 10 minutes per IP).

## License

[MIT](./LICENSE) — free forever, no telemetry, no monetization.
