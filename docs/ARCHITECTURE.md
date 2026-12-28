# Badminton Random Match — Technical Specification & Architecture (v1.0)

**Linear Ticket:** `ZAY-26`  
**License:** MIT (100% Free & Open Source, zero telemetry, zero monetization)  
**Repository:** `https://github.com/Yayanjay/badminton-random-match`

---

## 1. Overview & Stack

**Badminton Random Match** is a mobile-first, bilingual (Indonesian + English) Progressive Web App (PWA) for organizing badminton *mabar* (open-play) sessions across 1 to 6 courts. Public visitors view live court assignments, scores, leaderboards, session history, and cost splits read-only, while a club host unlocks write controls using a single `HOST_PIN` environment variable.

A single TypeScript codebase deploys to two self-hosted targets with zero ORM and identical raw SQL migrations:
1. **Cloudflare Workers + Cloudflare D1** ($0 serverless SQLite edge hosting).
2. **Self-Hosted VPS (Docker + local SQLite `.db` file in WAL mode)** with a persistent volume mount (`./data:/app/data`).

### Tech Stack
- **Frontend:** Svelte 5 + Vite + TypeScript + `vite-plugin-pwa` (mobile-first responsive UI, bilingual `id`/`en` dictionary, lightweight polling for live courtside sync).
- **Backend API:** Hono (TypeScript) serving both `/api/*` REST endpoints and the built Svelte static assets.
  - **Cloudflare Workers runtime:** Standard Workers `fetch` handler + Workers Static Assets + D1 binding.
  - **VPS Docker runtime:** Node.js 22 LTS + `@hono/node-server` + `better-sqlite3` (WAL mode).
- **Database:** SQLite 3 (parameterized raw SQL only, no ORM), accessed via a thin `DbAdapter` interface (`D1Adapter` and `BetterSqliteAdapter`).
- **Auth & Crypto:** Web Crypto API (`crypto.subtle` for SHA-256 + HMAC-SHA256 signed session cookies) working identically on Cloudflare Workers and Node.js 22+.
- **Testing:** Vitest (unit tests for matchmaking engine, dual-adapter SQL parity, auth crypto, and API contract tests).

---

## 2. Key Technical Trade-offs & Runtime Options

| Decision Area | Chosen Approach *(Recommended)* | Alternative Considered | Rationale & Trade-offs |
| :--- | :--- | :--- | :--- |
| **API + Frontend Packaging** | **Hono API + Svelte 5 (Vite PWA)** | SvelteKit with dual adapters | Hono runs natively on Cloudflare Workers and Node.js with zero framework adapter friction, keeping static PWA assets and API routes in one small repo. |
| **Database Abstraction** | **Raw SQL + `DbAdapter` (`query`, `execute`, `batch`)** | ORM (Drizzle / Prisma) | Satisfies strict raw-SQL requirement, zero runtime overhead, easy security audit for parameterized queries, and atomic `batch()` parity across D1 and local SQLite. |
| **Live Multi-Device Sync** | **Lightweight HTTP Polling (5s active / paused when hidden) + `ETag`** | WebSockets / Durable Objects | Works identically on Cloudflare Workers free tier (no Durable Objects cost) and VPS Docker, uses minimal requests, and handles flaky GOR mobile networks gracefully. |
| **Host Auth** | **Single `HOST_PIN` + HMAC-SHA256 `HttpOnly` Cookie** | User accounts / JWT in `localStorage` | Zero user management, immune to XSS token theft (`HttpOnly`), stateless across edge isolates, and fails closed if `HOST_PIN` is unset. |
| **Matchmaking Execution** | **Pure TypeScript Engine in `src/shared/matchmaking/`** | SQL-based or frontend-only logic | Server-side execution guarantees single source of truth in SQLite while keeping the algorithm pure, deterministic (seeded), and unit-testable in milliseconds. |

---

## 3. Project Structure & Runtime Adapter Design

### Concrete Directory Structure
```text
badminton-random-match/
├── docs/
│   └── ARCHITECTURE.md              # This specification
├── migrations/
│   └── 0001_initial_schema.sql      # Shared raw SQLite DDL (D1 + VPS compatible)
├── src/
│   ├── shared/                      # Pure TS shared between API & Frontend
│   │   ├── types.ts                 # Domain DTOs, API request/response types
│   │   ├── validation.ts            # Input bounds, backup schema validator
│   │   └── matchmaking/
│   │       ├── engine.ts            # Round, Full Schedule & Americano generator
│   │       ├── scoring.ts           # Penalty function & gender fallback logic
│   │       ├── swap.ts              # 2-player swap & warning re-evaluator
│   │       └── prng.ts              # Seeded Mulberry32 PRNG for determinism
│   ├── server/
│   │   ├── app.ts                   # Hono app factory createApp(deps)
│   │   ├── db/
│   │   │   ├── adapter.ts           # DbAdapter interface & SqlStatement type
│   │   │   ├── d1-adapter.ts        # Cloudflare D1 implementation
│   │   │   ├── sqlite-adapter.ts    # VPS better-sqlite3 WAL implementation
│   │   │   └── migrate.ts           # Idempotent SQL migration runner (VPS)
│   │   ├── auth/
│   │   │   ├── pin.ts               # Constant-time PIN verify + HMAC cookie
│   │   │   └── rate-limit.ts        # Sliding-window IP rate limiter
│   │   ├── repositories/            # Parameterized raw SQL repositories
│   │   │   ├── clubs.repo.ts
│   │   │   ├── sessions.repo.ts
│   │   │   ├── rounds.repo.ts
│   │   │   ├── expenses.repo.ts
│   │   │   ├── stats.repo.ts
│   │   │   └── backup.repo.ts
│   │   ├── routes/                  # Hono route modules
│   │   │   ├── auth.routes.ts
│   │   │   ├── clubs.routes.ts
│   │   │   ├── sessions.routes.ts
│   │   │   ├── rounds.routes.ts
│   │   │   ├── expenses.routes.ts
│   │   │   ├── stats.routes.ts
│   │   │   └── backup.routes.ts
│   │   ├── entry-worker.ts          # Cloudflare Workers entrypoint
│   │   └── entry-node.ts            # VPS Node.js Docker entrypoint
│   └── web/                         # Svelte 5 + Vite PWA
│       ├── index.html
│       ├── main.ts
│       ├── App.svelte
│       ├── lib/
│       │   ├── api.ts               # Typed fetch client + polling helper
│       │   ├── i18n/                # id.json, en.json, reactive locale store
│       │   └── stores/              # Host auth state, active session store
│       └── components/              # Courts, Roster, Config, Leaderboard, Cost
├── tests/
│   ├── matchmaking.test.ts          # Edge cases: odd players, gender, Americano
│   ├── adapter-parity.test.ts       # Raw SQL & batch() parity tests
│   └── api-auth.test.ts             # HOST_PIN, fail-closed, rate-limit, backup
├── Dockerfile                       # Multi-stage Node 22 Alpine build
├── docker-compose.yml               # VPS deployment with ./data:/app/data
├── wrangler.toml                    # Cloudflare Workers + D1 + Static Assets
├── .env.example                     # HOST_PIN, SESSION_SECRET, PORT, DB_PATH
├── LICENSE                          # MIT License
├── CONTRIBUTING.md
└── README.md                        # Quickstart for CF Workers & VPS Docker
```

### Dual Runtime `DbAdapter` Interface
To guarantee atomic multi-statement writes on both Cloudflare D1 (which uses `d1.batch()` instead of raw `BEGIN/COMMIT`) and local SQLite (which uses `BEGIN IMMEDIATE ... COMMIT`), all repositories depend strictly on `DbAdapter`:

```ts
export type SqlParam = string | number | null;

export interface SqlStatement {
  sql: string;
  params?: SqlParam[];
}

export interface DbAdapter {
  /** Execute a SELECT returning all matching rows */
  query<T = Record<string, unknown>>(sql: string, params?: SqlParam[]): Promise<T[]>;

  /** Execute a SELECT returning the first row or null */
  queryOne<T = Record<string, unknown>>(sql: string, params?: SqlParam[]): Promise<T | null>;

  /** Execute a single INSERT / UPDATE / DELETE */
  execute(sql: string, params?: SqlParam[]): Promise<{ changes: number }>;

  /**
   * Execute multiple statements atomically in one transaction.
   * - Cloudflare D1: maps to env.DB.batch([...])
   * - VPS SQLite: wraps in db.transaction(() => { ... })() (BEGIN IMMEDIATE)
   */
  batch(statements: SqlStatement[]): Promise<void>;
}
```

- **VPS SQLite Startup Pragmas (`sqlite-adapter.ts`):**
  ```sql
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = NORMAL;
  PRAGMA foreign_keys = ON;
  PRAGMA busy_timeout = 5000;
  ```
- **Cloudflare D1 Notes (`d1-adapter.ts`):**
  - Migrations are applied via `wrangler d1 migrations apply DB --remote` (and `--local` for dev).
  - Foreign keys are enforced by D1 automatically; all multi-table mutations (creating a session, generating rounds, swapping players, importing backups) use `batch()`.

---

## 4. System Architecture Topology

```mermaid
flowchart LR
    subgraph Clients["Mobile & Desktop Browsers (Svelte 5 PWA)"]
        V["Players (Read-Only Live View)"]
        H["Club Host (Unlocked via HOST_PIN)"]
    end

    subgraph CF["Deployment Option A: Cloudflare Workers ($0)"]
        CFW["Workers Static Assets + Hono API"]
        D1[("Cloudflare D1 (Serverless SQLite)")]
        CFW -->|"D1Adapter"| D1
    end

    subgraph VPS["Deployment Option B: Self-Hosted VPS (Docker)"]
        RP["Reverse Proxy (Caddy / Nginx HTTPS)"]
        NODE["Node 22 Container (Static Assets + Hono API)"]
        SQLITE[("SQLite File (badminton.db, WAL)")]
        VOL["Mounted Volume (./data:/app/data)"]
        RP --> NODE
        NODE -->|"BetterSqliteAdapter"| SQLITE
        SQLITE -.-> VOL
    end

    V -->|"GET /api/* (5s Poll + ETag)"| CFW
    H -->|"POST/PATCH/DELETE + Cookie"| CFW
    V -->|"GET /api/* (5s Poll + ETag)"| RP
    H -->|"POST/PATCH/DELETE + Cookie"| RP
```

---

## 5. Database Schema (ERD & SQLite DDL)

### Entity Relationship Diagram

```mermaid
erDiagram
    clubs ||--o{ players : has
    clubs ||--o{ sessions : hosts
    sessions ||--o{ session_players : includes
    players ||--o{ session_players : joins
    sessions ||--o{ rounds : schedules
    rounds ||--o{ matches : assigns
    rounds ||--o{ round_benches : benches
    session_players ||--o{ round_benches : sits_out
    sessions ||--o| session_expenses : tracks
    session_expenses ||--o{ expense_participants : splits
    session_players ||--o{ expense_participants : owes

    clubs {
        text id PK
        text name
        text default_currency
        text created_at
        text updated_at
    }

    players {
        text id PK
        text club_id FK
        text name
        text gender
        integer skill_level
        integer is_archived
        text created_at
        text updated_at
    }

    sessions {
        text id PK
        text club_id FK
        text title
        text status
        text format
        text gender_rule
        text schedule_mode
        integer court_count
        integer target_score
        integer total_rounds
        integer skill_balancing
        integer avoid_repeats
        integer fair_bench_rotation
        text started_at
        text ended_at
        text created_at
        text updated_at
    }

    session_players {
        text id PK
        text session_id FK
        text player_id FK
        text display_name
        text gender
        integer skill_level
        text status
        integer join_round
        integer join_play_offset
        text created_at
    }

    rounds {
        text id PK
        text session_id FK
        integer round_number
        text status
        integer reshuffle_nonce
        text warnings_json
        text created_at
        text updated_at
    }

    matches {
        text id PK
        text round_id FK
        integer court_number
        text team_a_p1_id FK
        text team_a_p2_id FK
        text team_b_p1_id FK
        text team_b_p2_id FK
        integer team_a_score
        integer team_b_score
        text status
        text updated_at
    }

    round_benches {
        text round_id FK
        text session_player_id FK
    }

    session_expenses {
        text id PK
        text session_id FK
        text currency
        integer court_fee
        integer shuttlecock_mode
        integer shuttlecock_qty
        integer shuttlecock_unit_price
        integer extra_fee
        text notes
        text updated_at
    }

    expense_participants {
        text expense_id FK
        text session_player_id FK
        integer is_exempt
        integer is_paid
        integer custom_share
        text updated_at
    }
```

### Raw SQLite DDL (`migrations/0001_initial_schema.sql`)
Compatible with both **Cloudflare D1** and **VPS SQLite 3 (WAL mode)**:

```sql
-- 0001_initial_schema.sql
-- Compatible with Cloudflare D1 and SQLite 3 (WAL mode)

CREATE TABLE IF NOT EXISTS clubs (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 80),
    default_currency TEXT NOT NULL DEFAULT 'IDR' CHECK (length(default_currency) BETWEEN 1 AND 8),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS players (
    id TEXT PRIMARY KEY,
    club_id TEXT NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
    name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 60),
    gender TEXT CHECK (gender IN ('M', 'F') OR gender IS NULL),
    skill_level INTEGER NOT NULL DEFAULT 3 CHECK (skill_level BETWEEN 1 AND 5),
    is_archived INTEGER NOT NULL DEFAULT 0 CHECK (is_archived IN (0, 1)),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_players_club ON players(club_id, is_archived);

CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    club_id TEXT REFERENCES clubs(id) ON DELETE SET NULL,
    title TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 100),
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed')),
    format TEXT NOT NULL CHECK (format IN ('doubles', 'singles')),
    gender_rule TEXT NOT NULL DEFAULT 'any' CHECK (gender_rule IN ('any', 'mixed', 'mens', 'womens')),
    schedule_mode TEXT NOT NULL CHECK (schedule_mode IN ('round_by_round', 'full_schedule', 'americano')),
    court_count INTEGER NOT NULL CHECK (court_count BETWEEN 1 AND 6),
    target_score INTEGER NOT NULL DEFAULT 21 CHECK (target_score BETWEEN 1 AND 99),
    total_rounds INTEGER CHECK (total_rounds IS NULL OR total_rounds BETWEEN 1 AND 20),
    skill_balancing INTEGER NOT NULL DEFAULT 1 CHECK (skill_balancing IN (0, 1)),
    avoid_repeats INTEGER NOT NULL DEFAULT 1 CHECK (avoid_repeats IN (0, 1)),
    fair_bench_rotation INTEGER NOT NULL DEFAULT 1 CHECK (fair_bench_rotation IN (0, 1)),
    started_at TEXT NOT NULL,
    ended_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_status_date ON sessions(status, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_sessions_club ON sessions(club_id, started_at DESC);

CREATE TABLE IF NOT EXISTS session_players (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    player_id TEXT REFERENCES players(id) ON DELETE SET NULL,
    display_name TEXT NOT NULL CHECK (length(trim(display_name)) BETWEEN 1 AND 60),
    gender TEXT CHECK (gender IN ('M', 'F') OR gender IS NULL),
    skill_level INTEGER NOT NULL DEFAULT 3 CHECK (skill_level BETWEEN 1 AND 5),
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'resting', 'left')),
    join_round INTEGER NOT NULL DEFAULT 1 CHECK (join_round >= 1),
    join_play_offset INTEGER NOT NULL DEFAULT 0 CHECK (join_play_offset >= 0),
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_session_players_session ON session_players(session_id, status);
CREATE INDEX IF NOT EXISTS idx_session_players_player ON session_players(player_id);

CREATE TABLE IF NOT EXISTS rounds (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    round_number INTEGER NOT NULL CHECK (round_number >= 1),
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'in_progress', 'completed')),
    reshuffle_nonce INTEGER NOT NULL DEFAULT 0 CHECK (reshuffle_nonce >= 0),
    warnings_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (session_id, round_number)
);
CREATE INDEX IF NOT EXISTS idx_rounds_session ON rounds(session_id, round_number);

CREATE TABLE IF NOT EXISTS matches (
    id TEXT PRIMARY KEY,
    round_id TEXT NOT NULL REFERENCES rounds(id) ON DELETE CASCADE,
    court_number INTEGER NOT NULL CHECK (court_number BETWEEN 1 AND 6),
    team_a_p1_id TEXT NOT NULL REFERENCES session_players(id) ON DELETE CASCADE,
    team_a_p2_id TEXT REFERENCES session_players(id) ON DELETE CASCADE,
    team_b_p1_id TEXT NOT NULL REFERENCES session_players(id) ON DELETE CASCADE,
    team_b_p2_id TEXT REFERENCES session_players(id) ON DELETE CASCADE,
    team_a_score INTEGER CHECK (team_a_score IS NULL OR team_a_score BETWEEN 0 AND 99),
    team_b_score INTEGER CHECK (team_b_score IS NULL OR team_b_score BETWEEN 0 AND 99),
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed')),
    updated_at TEXT NOT NULL,
    UNIQUE (round_id, court_number)
);
CREATE INDEX IF NOT EXISTS idx_matches_round ON matches(round_id, court_number);

CREATE TABLE IF NOT EXISTS round_benches (
    round_id TEXT NOT NULL REFERENCES rounds(id) ON DELETE CASCADE,
    session_player_id TEXT NOT NULL REFERENCES session_players(id) ON DELETE CASCADE,
    PRIMARY KEY (round_id, session_player_id)
);

CREATE TABLE IF NOT EXISTS session_expenses (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL UNIQUE REFERENCES sessions(id) ON DELETE CASCADE,
    currency TEXT NOT NULL DEFAULT 'IDR' CHECK (length(currency) BETWEEN 1 AND 8),
    court_fee INTEGER NOT NULL DEFAULT 0 CHECK (court_fee >= 0),
    shuttlecock_mode TEXT NOT NULL DEFAULT 'unit' CHECK (shuttlecock_mode IN ('unit', 'tube')),
    shuttlecock_qty INTEGER NOT NULL DEFAULT 0 CHECK (shuttlecock_qty >= 0),
    shuttlecock_unit_price INTEGER NOT NULL DEFAULT 0 CHECK (shuttlecock_unit_price >= 0),
    extra_fee INTEGER NOT NULL DEFAULT 0 CHECK (extra_fee >= 0),
    notes TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS expense_participants (
    expense_id TEXT NOT NULL REFERENCES session_expenses(id) ON DELETE CASCADE,
    session_player_id TEXT NOT NULL REFERENCES session_players(id) ON DELETE CASCADE,
    is_exempt INTEGER NOT NULL DEFAULT 0 CHECK (is_exempt IN (0, 1)),
    is_paid INTEGER NOT NULL DEFAULT 0 CHECK (is_paid IN (0, 1)),
    updated_at TEXT NOT NULL,
    PRIMARY KEY (expense_id, session_player_id)
);
```

### Key Data Integrity Rules
- **Snapshot Isolation:** `session_players` copies `display_name`, `gender`, and `skill_level` from `players` at session join time, so renaming or archiving a club player later never corrupts historical session records.
- **No Floating-Point Money:** All monetary amounts (`court_fee`, `shuttlecock_unit_price`, `extra_fee`) are stored as non-negative integers. Per-player split is derived deterministically: `totalCost = court_fee + (shuttlecock_qty * shuttlecock_unit_price) + extra_fee`, divided by non-exempt participant count, rounded up to the nearest `500` for `IDR` (or `1` for other currencies) when computing display share, while also returning the exact unrounded total.
- **Singles vs. Doubles Slots:** For `format = 'singles'`, `team_a_p2_id` and `team_b_p2_id` are `NULL`. For `format = 'doubles'`, all 4 player IDs are non-null and distinct within a round.
- **Derived Leaderboards:** Session and all-time leaderboards are computed from completed `matches` (`status = 'completed'`) via parameterized SQL aggregation, so editing a typo in a score immediately recalculates standings with zero stale cache drift.
- **Atomic Writes:** Round generation, reshuffling, 2-player swaps, and JSON backup imports execute inside `db.batch()`.

---

## 6. Core Sequence Flows

### 6.1 Host PIN Authentication & Write Protection

```mermaid
sequenceDiagram
    actor H as Club Host
    participant FE as Svelte PWA
    participant API as Hono API
    participant RL as Rate Limiter

    H->>FE: Enter HOST_PIN
    FE->>API: POST /api/auth/unlock { pin }
    API->>RL: Check IP attempts (max 5 / 15 min)
    alt Rate limit exceeded
        RL-->>API: Blocked
        API-->>FE: 429 Too Many Requests (Retry-After)
    else Allowed
        API->>API: Check env.HOST_PIN exists (fail closed if missing)
        API->>API: Constant-time SHA-256 compare(pin, HOST_PIN)
        alt Invalid PIN
            API-->>FE: 401 Unauthorized { code: "INVALID_PIN" }
        else Valid PIN
            API->>API: Sign payload (exp, nonce) with HMAC-SHA256
            API-->>FE: 200 OK + Set-Cookie: brm_host=... (HttpOnly, SameSite=Lax)
            FE->>H: Host controls unlocked
        end
    end
```

### 6.2 Round Generation, Manual Swap, Live Score Entry & Polling

```mermaid
sequenceDiagram
    actor H as Club Host
    actor P as Players (Phones)
    participant FE as Svelte PWA
    participant API as Hono API
    participant ENG as Matchmaking Engine
    participant DB as SQLite / D1

    H->>FE: Tap "Generate Round"
    FE->>API: POST /api/sessions/:id/rounds/generate (Cookie)
    API->>DB: Load session config, active players, prior rounds
    API->>ENG: generateNextRound(state, config)
    ENG-->>API: courts[], bench[], warnings[]
    API->>DB: batch(INSERT round, INSERT matches, INSERT benches)
    API-->>FE: 201 Created { round }

    opt Pre-Start Courtside Adjustment
        H->>FE: Tap Player A then Player B
        FE->>API: POST /api/sessions/:id/rounds/:roundId/swap
        API->>DB: batch(UPDATE matches / round_benches)
        API-->>FE: 200 OK { round }
    end

    loop Every 5s while tab visible
        P->>API: GET /api/sessions/:id (If-None-Match: ETag)
        alt Unchanged
            API-->>P: 304 Not Modified
        else Updated
            API-->>P: 200 OK { session, rounds, leaderboard }
        end
    end

    H->>FE: Enter Court 1 score (21-17)
    FE->>API: PATCH /api/matches/:matchId/score { teamAScore: 21, teamBScore: 17 }
    API->>DB: batch(UPDATE match, UPDATE round status, UPDATE session.updated_at)
    API-->>FE: 200 OK { match, leaderboard }
```

---

## 7. REST / JSON API Contracts (v1)

### Conventions & Access Rules
- **Base Path:** `/api`
- **Public Read-Only (`GET`):** All `GET` routes except `GET /api/backup/export` are public (no cookie required) so players can open the club URL on their phones.
- **Host-Protected (`POST`, `PATCH`, `DELETE`, `GET /api/backup/export`):** Require a valid `brm_host` signed cookie; otherwise return `401 Unauthorized`.
- **Fail Closed:** If `HOST_PIN` is not configured in the environment (or shorter than 4 chars), `/api/auth/unlock` and all write routes return `503 Service Unavailable` with `{ error: { code: "HOST_PIN_NOT_CONFIGURED", message: "..." } }`.
- **Live Polling Strategy:** `GET /api/sessions/active` and `GET /api/sessions/:id` emit a weak `ETag` derived from `sessions.updated_at` (plus latest round/match/expense timestamp). Clients poll every **5 seconds** while `document.visibilityState === 'visible'`, sending `If-None-Match` so idle polls return `304 Not Modified` with zero JSON payload.

### Standard Error Envelope
```json
{
  "error": {
    "code": "INSUFFICIENT_PLAYERS",
    "message": "At least 4 active players are required for Doubles.",
    "details": { "required": 4, "active": 3 }
  }
}
```

### Endpoint Catalog

#### 7.1 Auth (`/api/auth`)
| Method | Path | Access | Request / Behavior | Status Codes |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/auth/status` | Public | Returns `{ isHost: boolean, pinConfigured: boolean }` | `200` |
| `POST` | `/api/auth/unlock` | Public | `{ pin: string }` -> verifies PIN, sets `brm_host` cookie (12h TTL) | `200`, `401`, `429`, `503` |
| `POST` | `/api/auth/lock` | Public | Clears `brm_host` cookie | `200` |

#### 7.2 Clubs & Rosters (`/api/clubs`)
| Method | Path | Access | Request / Behavior | Status Codes |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/clubs` | Public | List all clubs with active player counts | `200` |
| `POST` | `/api/clubs` | Host | `{ name, defaultCurrency? }` | `201`, `400`, `401` |
| `PATCH` | `/api/clubs/:clubId` | Host | `{ name?, defaultCurrency? }` | `200`, `404` |
| `DELETE` | `/api/clubs/:clubId` | Host | Deletes club and its roster (past sessions keep `club_id = NULL`) | `204`, `404` |
| `GET` | `/api/clubs/:clubId/players` | Public | List club players (`?includeArchived=false`) | `200`, `404` |
| `POST` | `/api/clubs/:clubId/players` | Host | `{ name, gender?: "M"|"F"|null, skillLevel: 1..5 }` (supports single or batch array) | `201`, `400` |
| `PATCH` | `/api/players/:playerId` | Host | `{ name?, gender?, skillLevel?, isArchived? }` | `200`, `404` |
| `DELETE` | `/api/players/:playerId` | Host | Soft-archive or hard-delete if unused | `204`, `404` |

#### 7.3 Sessions & Mid-Session Roster (`/api/sessions`)
| Method | Path | Access | Request / Behavior | Status Codes |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/sessions` | Public | List sessions (`?status=active|completed&clubId=&limit=20&offset=0`) | `200` |
| `GET` | `/api/sessions/:id` | Public | Full live session snapshot (config, players, rounds, matches, benches, leaderboard, expense). Supports `ETag` / `304`. | `200`, `304`, `404` |
| `POST` | `/api/sessions` | Host | Create session + seed `session_players`; if `full_schedule`, pre-generates `totalRounds` atomically. | `201`, `400` |
| `PATCH` | `/api/sessions/:id` | Host | Update title, config toggles, or mark `status: "completed"` (`ended_at` set). | `200`, `400`, `404` |
| `DELETE` | `/api/sessions/:id` | Host | Delete session and all child rounds/matches/expenses. | `204`, `404` |
| `POST` | `/api/sessions/:id/players` | Host | Add late joiner `{ playerId?, displayName, gender?, skillLevel }` (sets `join_play_offset` automatically). | `201`, `400` |
| `PATCH` | `/api/sessions/:id/players/:spId` | Host | Update mid-session status `{ status: "active"|"resting"|"left", skillLevel?, gender? }`. | `200`, `404` |

#### 7.4 Rounds, Matchmaking, Swap & Scoring
| Method | Path | Access | Request / Behavior | Status Codes |
| :--- | :--- | :--- | :--- | :--- |
| `POST` | `/api/sessions/:id/rounds/generate` | Host | Generate next round dynamically (or regenerate unstarted future rounds in `full_schedule`). | `201`, `400`, `409` |
| `POST` | `/api/sessions/:id/rounds/:roundId/reshuffle` | Host | Increment `reshuffle_nonce` and regenerate an unstarted (`pending`) round. | `200`, `409` |
| `POST` | `/api/sessions/:id/rounds/:roundId/swap` | Host | `{ playerAId: string, playerBId: string }` — swap any two `session_player` positions (court-to-court, team-to-team, or court-to-bench) while `pending`. | `200`, `400`, `409` |
| `PATCH` | `/api/matches/:matchId/score` | Host | `{ teamAScore: number, teamBScore: number, allowAmericanoOverride?: boolean }` — marks match `completed` (editable anytime) and auto-updates parent round status. | `200`, `400`, `404` |

#### 7.5 Cost & Shuttlecock Splitter
| Method | Path | Access | Request / Behavior | Status Codes |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/sessions/:id/expense` | Public | Returns expense config, participant payment statuses, total cost, and calculated per-player share. | `200`, `404` |
| `PUT` | `/api/sessions/:id/expense` | Host | Upsert `{ currency, courtFee, shuttlecockMode, shuttlecockQty, shuttlecockUnitPrice, extraFee, notes }`. | `200`, `400` |
| `PATCH` | `/api/sessions/:id/expense/participants/:spId` | Host | Toggle `{ isExempt?: boolean, isPaid?: boolean }`. | `200`, `404` |

#### 7.6 Leaderboards & Stats
| Method | Path | Access | Request / Behavior | Status Codes |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/sessions/:id/leaderboard` | Public | Computed session standings (Standard or Americano sorting). | `200`, `404` |
| `GET` | `/api/stats/leaderboard` | Public | All-time club leaderboard (`?clubId=&format=doubles|singles|all`). Aggregates across completed sessions for linked `player_id`s. | `200` |

#### 7.7 Versioned JSON Export & Import Backup
| Method | Path | Access | Request / Behavior | Status Codes |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/backup/export` | Host | Downloads `brm-backup-YYYY-MM-DD.json` (`schemaVersion: 1`) containing all tables. | `200`, `401` |
| `POST` | `/api/backup/import` | Host | Validates `schemaVersion === 1`, FK integrity, and max size (`5 MB`), then replaces all tables atomically via `db.batch()`. | `200`, `400`, `413` |

### Example Payloads

**`GET /api/sessions/:id` (Abbreviated Primary Response)**
```json
{
  "session": {
    "id": "0195c8a1-...",
    "clubId": "0195c800-...",
    "title": "GOR Senayan Selasa",
    "status": "active",
    "format": "doubles",
    "genderRule": "mixed",
    "scheduleMode": "round_by_round",
    "courtCount": 2,
    "targetScore": 21,
    "rules": {
      "skillBalancing": true,
      "avoidRepeats": true,
      "fairBenchRotation": true
    },
    "updatedAt": "2026-12-14T12:30:00.000Z"
  },
  "players": [
    { "id": "sp-1", "playerId": "p-1", "displayName": "Budi", "gender": "M", "skillLevel": 4, "status": "active" }
  ],
  "rounds": [
    {
      "id": "rnd-1",
      "roundNumber": 1,
      "status": "pending",
      "reshuffleNonce": 0,
      "warnings": [
        { "code": "GENDER_FALLBACK", "courtNumber": 2, "messageKey": "warnings.gender_fallback_mixed" }
      ],
      "matches": [
        {
          "id": "m-1",
          "courtNumber": 1,
          "teamA": ["sp-1", "sp-2"],
          "teamB": ["sp-3", "sp-4"],
          "teamAScore": null,
          "teamBScore": null,
          "status": "pending"
        }
      ],
      "bench": ["sp-9", "sp-10"]
    }
  ],
  "leaderboard": [
    {
      "sessionPlayerId": "sp-1",
      "displayName": "Budi",
      "gamesPlayed": 3,
      "wins": 2,
      "losses": 1,
      "pointsFor": 58,
      "pointsAgainst": 49,
      "pointDiff": 9,
      "americanoPoints": 58
    }
  ]
}
```

**Versioned JSON Backup Envelope (`GET /api/backup/export` & `POST /api/backup/import`)**
```json
{
  "schemaVersion": 1,
  "exportedAt": "2026-12-14T15:00:00.000Z",
  "app": "badminton-random-match",
  "data": {
    "clubs": [],
    "players": [],
    "sessions": [],
    "sessionPlayers": [],
    "rounds": [],
    "matches": [],
    "roundBenches": [],
    "sessionExpenses": [],
    "expenseParticipants": []
  }
}
```

---

## 8. Matchmaking Algorithm Specification

The matchmaking engine (`src/shared/matchmaking/`) is a pure, deterministic TypeScript module with zero I/O. Given the active players, session config, prior round history, and a deterministic seed (`hash(sessionId + ":" + roundNumber + ":" + reshuffleNonce)`), it computes optimal court assignments in under 15ms (even at max capacity: 6 courts / 32 players).

### 8.1 Capacity & Eligibility
1. Filter `session_players` where `status === 'active'`.
2. `slotsPerCourt = format === 'singles' ? 2 : 4`.
3. `usableCourts = Math.min(config.courtCount, Math.floor(active.length / slotsPerCourt))`.
4. If `usableCourts === 0`, throw `INSUFFICIENT_PLAYERS`.
5. `playingCount = usableCourts * slotsPerCourt`. Remaining `active.length - playingCount` players go to `bench`.

### 8.2 Fair Bench Rotation & Late-Joiner Handling
When `fairBenchRotation === true`:
- For each active player $p$, compute:
  - `consecutiveSitOuts(p)`: number of consecutive immediately preceding rounds where $p$ was on `round_benches` (for a brand-new late joiner on their arrival round, seed `consecutiveSitOuts = 1` so they play immediately instead of waiting on the bench).
  - `effectiveGames(p) = actualGamesPlayed(p) + p.joinPlayOffset`.
    - When a late joiner is added mid-session, `join_play_offset` is set to `min(actualGamesPlayed of currently active players)` so they join the fair rotation without starving existing players for multiple rounds.
- Sort active players by:
  1. `consecutiveSitOuts` DESC (players who sat out last round are guaranteed priority)
  2. `effectiveGames` ASC (fewest games played first)
  3. Seeded PRNG tie-breaker (shuffled on `reshuffle_nonce` increment)
- Select the top `playingCount` players to play; the rest are assigned to `bench`.
- If `fairBenchRotation === false`: shuffle all active players with the seeded PRNG and take the first `playingCount`.

### 8.3 Match Partitioning & Penalty Scoring
For the selected `playingCount` players, run `K = 250` randomized candidate partitions (using the seeded PRNG) plus a fast 1-pass greedy pairwise swap refinement on the best candidate. Pick the partition with the lowest total `Cost(partition)`.

For each court $c$ with Team A $(a_1, a_2)$ and Team B $(b_1, b_2)$ (or $a_1$ vs $b_1$ in Singles):

| Rule / Factor | Condition | Penalty Weight |
| :--- | :--- | :--- |
| **Gender Rule Violation** | Court breaks `mixed`, `mens`, or `womens` rule | `+5000` per violating court |
| **Consecutive Repeat Partner** | Doubles pair played together in Round $R-1$ | `+1000` (if `avoidRepeats` ON) |
| **Historical Repeat Partner** | Doubles pair already played together $k$ times | `+250 * k^2` (`+600 * k^2` in Americano) |
| **Consecutive Repeat Opponent** | Any $(a_i, b_j)$ faced each other in Round $R-1$ | `+120` (if `avoidRepeats` ON) |
| **Historical Repeat Opponent** | Any $(a_i, b_j)$ faced each other $k$ times | `+40 * k^2` (if `avoidRepeats` ON) |
| **Team Skill Imbalance** | $\lvert \text{skill}(A) - \text{skill}(B) \rvert$ | `+80 * diff` (if `skillBalancing` ON) |
| **Court Skill Spread** | $\max(\text{skill on court}) - \min(\text{skill on court})$ | `+15 * spread` (if `skillBalancing` ON) |

### 8.4 Mixed Doubles & Gender Fallback Rules
- **`mixed` (Doubles):** Valid court requires 1 `M` + 1 `F` on Team A and 1 `M` + 1 `F` on Team B.
  - Because `+5000` dominates all other penalties, the solver automatically maximizes strict `M+F vs M+F` courts first.
  - If gender counts are uneven (e.g., 6 M and 2 F for 2 courts), Court 1 gets strict `M+F vs M+F` and Court 2 gracefully falls back to `M+M vs M+M`, emitting `{ code: "GENDER_FALLBACK", courtNumber: 2, messageKey: "warnings.gender_fallback_mixed" }`.
- **`mens` / `womens`:** Valid court has all players matching the selected gender; any leftover players who can still fill a court produce a fallback open court with `GENDER_FALLBACK` warning rather than stranding players unnecessarily.
- **`any`:** No gender penalty applied.

### 8.5 Schedule Modes
- **Round-by-Round (`round_by_round`):** Generates Round $R$ on demand from live active players and historical rounds $1..R-1$.
- **Full Multi-Round Schedule (`full_schedule`):** Loops `r = 1..totalRounds`, invoking the same engine while updating in-memory play counts, sit-outs, and partner/opponent matrices after each round, and persists all rounds in one atomic `db.batch()`. If a host adds a late joiner or marks a dropout mid-session, they can trigger `POST /api/sessions/:id/rounds/generate` to regenerate only `pending` future rounds while preserving completed rounds.
- **Americano (`americano`):**
  - Enforces `avoidRepeats = true` and `fairBenchRotation = true`, with elevated partner-repeat penalty (`+600 * k^2`) to maximize partner variety.
  - Default score validation checks `teamAScore + teamBScore === session.targetScore` (e.g., 21 or 24 total points), with an explicit `allowAmericanoOverride: true` option for early stops.
  - Leaderboard awards each player on Team A `+teamAScore` and each player on Team B `+teamBScore`, sorted by `americanoPoints DESC, pointDiff DESC, wins DESC`.
  - Standard modes (`round_by_round`, `full_schedule`) sort leaderboard by `wins DESC, pointDiff DESC, pointsFor DESC`.

### 8.6 Pre-Start Reshuffle & 2-Player Swap
- **Guard:** Both endpoints reject with `409 Conflict` (`ROUND_ALREADY_STARTED`) if `round.status !== 'pending'` or any match in the round has scores recorded.
- **Reshuffle:** Increments `round.reshuffle_nonce`, re-runs the generator with the new seed, and atomically replaces that round's `matches`, `round_benches`, and `warnings_json`.
- **Manual 2-Player Swap:** Given `(playerAId, playerBId)` belonging to the session:
  1. Locate each player in the round (either a specific match slot `team_a_p1/p2`, `team_b_p1/p2`, or `round_benches`).
  2. Swap their slots in memory, re-run the gender-warning check on affected courts, and persist via `db.batch()`.

---

## 9. Security & Edge-Case Requirements

### Security Controls (for `ZAY-37` Audit)
- **Fail-Closed `HOST_PIN`:** Server refuses all write operations (`503`) if `HOST_PIN` is missing or fewer than 4 characters.
- **Constant-Time Verification:** Hash both submitted PIN and `env.HOST_PIN` with SHA-256 via `crypto.subtle.digest`, then compare byte-by-byte with XOR accumulation (eliminates length and timing leaks).
- **Signed Session Cookie:** Cookie value `base64url(payload).base64url(hmacSha256(payload, secret))` where `secret` is `env.SESSION_SECRET` (falling back to HKDF/SHA-256 derived key from `HOST_PIN` + static domain salt). Flags: `HttpOnly; SameSite=Lax; Path=/; Max-Age=43200` (+ `Secure` whenever request protocol is `https:`).
- **Rate Limiting:** `POST /api/auth/unlock` enforces max **5 failed attempts per 15 minutes per client IP** (`CF-Connecting-IP` on Cloudflare, `X-Forwarded-For` / socket IP on VPS). Returns `429` with `Retry-After`.
- **SQL Injection Defense:** 100% parameterized queries (`?` placeholders). Zero string interpolation of user input into SQL.
- **JSON Import Hardening:** Strict `5 MB` body limit, strict `schemaVersion === 1` check, allowlisted table/column mapping, foreign-key referential validation before writing, and atomic `db.batch()` execution so malformed files never leave partial state.
- **XSS & Headers:** Svelte escapes interpolated text by default; API sets `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, and a strict CSP on HTML responses.

### Edge Cases (for `ZAY-38` QA)
- **Odd / Unbalanced Player Counts:** e.g., 5, 7, 9, 11 players in Doubles (1–3 benched per round) — verify zero consecutive double-benching when `active.length >= 2 * benchCount`.
- **Court Count Exceeds Players:** e.g., 3 courts configured with only 6 Doubles players — gracefully uses 1 court (4 playing, 2 benched) instead of crashing.
- **Mid-Session Dropouts:** Dropping below `slotsPerCourt` returns clean `INSUFFICIENT_PLAYERS` warning without losing past match scores or cost split eligibility.
- **Gender Imbalance:** 7 Men + 1 Woman in Mixed Doubles — forms open fallback courts with explicit bilingual warning badge rather than failing.
- **Score Edits:** Editing a previously completed match score immediately updates both session leaderboard and all-time club leaderboard.
- **D1 vs. VPS Parity:** Same `0001_initial_schema.sql` and exported JSON backup must import cleanly from Cloudflare D1 into VPS SQLite and vice versa.

---

## 10. Milestone Plan & Team Ownership

| Milestone | Linear Tickets | Scope | Owner(s) |
| :--- | :--- | :--- | :--- |
| **M1: Architecture & Design** | `ZAY-26`, `ZAY-27` | `ARCHITECTURE.md`, mobile-first courtside UI/UX wireframes & design system (ID/EN) | System Architect, UI/UX Designer |
| **M2: Core Backend & Engine** | `ZAY-28`, `ZAY-29`, `ZAY-30`, `ZAY-31` | Dual SQLite/D1 adapter + migrations, `HOST_PIN` auth + rate-limit, matchmaking engine, rosters/archive/stats/JSON backup APIs | Backend Architect |
| **M3: Frontend PWA & Packaging** | `ZAY-32`, `ZAY-33`, `ZAY-34`, `ZAY-35`, `ZAY-36` | Svelte 5 PWA shell, bilingual ID/EN, rosters/config, live courts + swap + scoring, leaderboards/history/backup UI, cost splitter, Docker + CF Workers deploy & MIT docs | Frontend Developer |
| **M4: Security & QA Sign-Off** | `ZAY-37`, `ZAY-38` | AppSec audit (PIN timing/rate-limit, raw SQL, JSON import, XSS/CSP) & edge-case QA matrix (D1 vs VPS parity, matchmaking fairness, mobile UX) | Security Specialist, QA Engineer |
| **M5: Per-Court Queue (v1.1)** | `ZAY-44`..`ZAY-48` | Optional independent per-court queue mode for 2+ courts (`0002_per_court_queue.sql`, `busyPlayerIds` locking, per-court Live UI, QA) | System Architect, UI/UX Designer, Backend Architect, Frontend Developer, QA Engineer |

---

## 11. Per-Court Queue Mode (`per_court_queue` — `ZAY-44`)

When clubs play across **2 or more courts**, matches frequently finish at different times. **Per-Court Queue Mode** lets each court advance independently (`pending` -> `in_progress` -> `completed` -> `Next match`) while locking players on other active courts so double-booking is impossible.

### 11.1 Additive SQL Migration (`migrations/0002_per_court_queue.sql`)
Compatible with both **Cloudflare D1** and **VPS SQLite (`better-sqlite3` WAL)** with zero table rebuilds:

```sql
-- 0002_per_court_queue.sql
-- Adds optional independent per-court queue mode for 2+ court sessions
ALTER TABLE sessions
  ADD COLUMN per_court_queue INTEGER NOT NULL DEFAULT 0 CHECK (per_court_queue IN (0, 1));
```

- **VPS Migration Runner (`src/server/db/migrate.ts`):** Automatically discovers `*.sql` files in `migrations/` sorted lexicographically, skips any filename already recorded in `_migrations`, executes `0002_per_court_queue.sql`, and inserts its filename into `_migrations`. Idempotent on repeated boots.
- **Cloudflare D1 Runner:** Applied via `wrangler d1 migrations apply DB --local` / `--remote` (tracked automatically in `d1_migrations`).
- **Config Validation Rules:**
  - `perCourtQueue: true` is permitted **only** when `scheduleMode === 'round_by_round'` **and** `courtCount >= 2`. Any other combination (`courtCount === 1`, `full_schedule`, or `americano`) MUST be rejected with `400 VALIDATION_ERROR`.
  - `perCourtQueue` is immutable after session creation (`PATCH /api/sessions/:id` does not allow toggling it mid-session).

### 11.2 Data Model & Independent Court Lifecycle (Zero Schema Changes to `rounds` / `matches`)
In `0001_initial_schema.sql`, `rounds.status` supports `('pending', 'in_progress', 'completed')` while `matches.status` supports `('pending', 'completed')`. To preserve all existing `CHECK` and `UNIQUE` constraints without rebuilding `matches`:

- **1-Match-Per-Round Representation:** When `session.perCourtQueue === true`, every single court-match owns its own `rounds` row:
  - `rounds.round_number` is a strictly increasing monotonic sequence (`1, 2, 3, ...`) across the session (`UNIQUE(session_id, round_number)` satisfied).
  - Each `rounds` row has **exactly one** child row in `matches` for `court_number = c` (`UNIQUE(round_id, court_number)` satisfied).
- **Initial Session Creation (`POST /api/sessions` with `perCourtQueue: true`):**
  1. Run the existing multi-court `generateNextRound(...)` once to produce balanced, disjoint starting matchups across `usableCourts` (e.g., Court 1 and Court 2).
  2. Persist each court's starting match as its own 1-match `rounds` row (`round_number = 1..usableCourts`, each `status = 'pending'`, with its single `matches` row and initial `round_benches` snapshot) in one atomic `db.batch()`.
- **Independent Court Lifecycle Mapping:**

| Court Card State | `rounds.status` | `matches.status` | Allowed Host Actions | Players Locked (`busyPlayerIds`)? |
| :--- | :--- | :--- | :--- | :--- |
| **Not Started** | `'pending'` | `'pending'` | `Start`, `Reshuffle`, `2-Player Swap`, `Enter Score` | Yes (for other courts) |
| **Playing** | `'in_progress'` | `'pending'` | `Enter Score` (Reshuffle & Swap return `409`) | Yes (for other courts) |
| **Finished** | `'completed'` | `'completed'` | `Edit Score`, `Next Match` (`POST .../courts/:c/next`) | No (players return to `freePool`) |

- **Zero-Change Compatibility & D1 Safety:**
  - `StatsRepository` (`getSessionLeaderboard`, `getAllTimeLeaderboard`) and `ExpensesRepository` require **zero SQL changes** because they aggregate completed `matches` directly.
  - **D1 100-Param Guard (`RoundsRepository.listRoundsForSession`):** Because long per-court sessions can generate more `rounds` rows than synchronous sessions, chunk `WHERE round_id IN (...)` queries into batches of at most `50` IDs.

### 11.3 Independent Court Sequence Flow

```mermaid
sequenceDiagram
    actor H as Host
    participant FE as Live Tab (Per-Court)
    participant API as Hono API + Engine
    participant DB as SQLite / D1

    Note over FE,DB: Court 1 (roundId=r1, pending) & Court 2 (roundId=r2, in_progress)
    H->>FE: Tap "Start" on Court 1
    FE->>API: POST /api/sessions/:id/rounds/r1/start
    API->>DB: UPDATE rounds SET status='in_progress' WHERE id='r1'
    API-->>FE: 200 OK (Court 1 now Playing)

    H->>FE: Save score on Court 1 (21-17)
    FE->>API: PATCH /api/matches/:m1/score
    API->>DB: batch(match=completed, round r1=completed)
    API-->>FE: 200 OK (Court 1 Finished; Court 2 still Playing)

    H->>FE: Tap "Next match" on Court 1
    FE->>API: POST /api/sessions/:id/courts/1/next
    API->>DB: Load active players, all rounds, other non-completed courts
    API->>API: busyPlayerIds = Court 2 players; freePool = active - busy
    API->>API: generateCourtMatch(court=1, freePool, prioritize freeBench)
    API->>DB: batch(INSERT round r3 [pending], INSERT match m3, INSERT benches)
    API-->>FE: 201 Created { round: r3, freeBench }
```

### 11.4 Single-Court Matchmaking Algorithm (`generateCourtMatch`)
Added to `src/shared/matchmaking/engine.ts` as a pure, deterministic function:

1. **Compute `busyPlayerIds`:**
   - Inspect every `rounds` row in the session where `round.status !== 'completed'` (`'pending'` or `'in_progress'`).
   - Exclude the target round itself when **reshuffling** a `'pending'` court (so its players re-enter the candidate pool).
   - Add all `teamA` and `teamB` player IDs from those remaining non-completed rounds into `busyPlayerIds`.
2. **Compute `freePool` & Capacity Check:**
   - `freePool = activeSessionPlayers.filter(p => !busyPlayerIds.has(p.id))`.
   - `slotsNeeded = format === 'singles' ? 2 : 4`.
   - If `freePool.length < slotsNeeded`, throw `AppError(400, 'INSUFFICIENT_PLAYERS', 'Not enough free players available for this court.', { required: slotsNeeded, active: freePool.length })`.
3. **Bench Priority & Late-Joiner Fairness:**
   - `justFinishedIds`: player IDs from the most recent `'completed'` match on `targetCourtNumber` (empty set when reshuffling a `'pending'` court).
   - `currentFreeBenchIds`: `freePool` players NOT in `justFinishedIds` (naturally includes players waiting on the bench and newly added late joiners).
   - `effectiveGames(p) = actualGamesPlayed(p) + p.joinPlayOffset`, where `actualGamesPlayed` counts all prior completed matches (plus any currently active match).
   - When `fairBenchRotation === true`, sort `freePool` by:
     1. `isInCurrentFreeBench(p)` DESC (waiting bench players & late joiners play before anyone who just finished on `targetCourtNumber`)
     2. `effectiveGames(p)` ASC
     3. Seeded PRNG tie-breaker (`hashSeed(sessionId + ":court:" + targetCourtNumber + ":r:" + nextRoundNumber + ":n:" + reshuffleNonce)`)
   - Take the top `slotsNeeded` players to play; remaining `freePool` players become the updated `freeBench`.
4. **0-Bench Partner Rotation & Penalty Scoring:**
   - Run the existing single-court penalty solver (`K = 250` restarts + pairwise refinement) on the `slotsNeeded` players.
   - **0-Bench Case** (e.g., 8 active players, 2 doubles courts, Court 2 busy, `freePool.length === 4` = the 4 players who just finished Court 1):
     - Generation succeeds (no error).
     - Seed `lastRoundPartners` from Court 1's just-completed match so the `+1000` consecutive-repeat-partner penalty actively **rotates partners** among those 4 players instead of repeating the same pairs.
   - **Gender Rules:** Applies the same `+5000` gender-violation penalty and emits `GENDER_FALLBACK` warning on the new round if `freePool` cannot satisfy `mixed` / `mens` / `womens`.

### 11.5 Exact HTTP API Contracts & DTO Updates

#### Updated & New TypeScript DTOs (`src/shared/types.ts`)
```ts
// Add to SessionDto:
perCourtQueue: boolean;

// Add to CreateSessionInput:
perCourtQueue?: boolean; // default false; valid only if scheduleMode === 'round_by_round' && courtCount >= 2

// New derived slot summary on SessionSnapshotDto (present when session.perCourtQueue === true):
export interface CourtQueueSlotDto {
  courtNumber: number;              // 1..session.courtCount
  courtMatchNumber: number;         // 1-based match count on this court (e.g. Match #3)
  roundId: string | null;           // latest 1-match round ID for this court
  roundStatus: RoundStatus | null;  // 'pending' | 'in_progress' | 'completed'
  match: MatchDto | null;           // latest match on this court
  warnings: RoundWarning[];
  canGenerateNext: boolean;         // true iff roundStatus === 'completed' && freePlayerCount >= slotsNeeded
  freePlayerCount: number;          // current freeBench + this court's players if completed
}

// Add optional fields to SessionSnapshotDto (undefined when perCourtQueue === false):
freeBench?: string[];               // live active players not in any pending/in_progress match
courtSlots?: CourtQueueSlotDto[];   // ordered 1..session.courtCount
```

#### Endpoint Contracts
| Method | Path | Access | Behavior in `perCourtQueue === true` | Status Codes |
| :--- | :--- | :--- | :--- | :--- |
| `POST` | `/api/sessions` | Host | Accepts `perCourtQueue?: boolean`. Validates `scheduleMode === 'round_by_round' && courtCount >= 2`. Creates 1 `pending` round per usable court atomically. | `201`, `400`, `401` |
| `GET` | `/api/sessions/:id` | Public | Returns standard `rounds[]` plus derived `freeBench` and `courtSlots` when `perCourtQueue === true`. `ETag` / `304` unchanged. | `200`, `304`, `404` |
| `POST` | `/api/sessions/:id/courts/:courtNumber/next` | Host | Validates `session.perCourtQueue === true`, `1 <= courtNumber <= courtCount`, and latest round on `:courtNumber` is `'completed'` (else `409 ROUND_ALREADY_STARTED`). Runs `generateCourtMatch` excluding `busyPlayerIds`, inserts new 1-match `rounds` row atomically via `db.batch()`, returns `{ round, freeBench }`. | `201`, `400`, `401`, `404`, `409` |
| `POST` | `/api/sessions/:id/rounds/:roundId/start` | Host | Reused directly: marks that court's `pending` round as `'in_progress'` (locks reshuffle/swap for that court only). | `200`, `404`, `409` |
| `POST` | `/api/sessions/:id/rounds/:roundId/reshuffle` | Host | Reused: asserts `round.status === 'pending'`, excludes `busyPlayerIds` from all OTHER non-completed courts, increments `reshuffle_nonce`, replaces only this court's match & bench snapshot atomically. | `200`, `400`, `409` |
| `POST` | `/api/sessions/:id/rounds/:roundId/swap` | Host | Reused: asserts `round.status === 'pending'`, computes `busyPlayerIds` from all OTHER non-completed courts and live `freeBench`. Rejects with `409 ROUND_ALREADY_STARTED` if either `playerAId` or `playerBId` is in `busyPlayerIds`. Allows court-internal swap or court-with-`freeBench` swap (including late joiners), updates `matches`, `round_benches`, and `warnings_json` atomically. | `200`, `400`, `409` |
| `POST` | `/api/sessions/:id/rounds/generate` | Host | Returns `400 VALIDATION_ERROR` when `session.perCourtQueue === true` (callers must use `/courts/:courtNumber/next`). | `400` |
| `PATCH` | `/api/matches/:matchId/score` | Host | Reused unchanged: sets `match.status = 'completed'` and (since 1 match/round) sets parent `round.status = 'completed'`. | `200`, `400`, `404` |

### 11.6 Backup v1 Export / Import Compatibility
- **`BackupSessionRow` (`schemaVersion: 1`):** Export includes `per_court_queue: 0 | 1`.
- **Backward-Compatible Import:** `validateBackupEnvelope` and `BackupRepository.importBackupAtomic` treat `s.per_court_queue` as optional (`0 | 1`, defaulting to `0` when omitted), so backups exported before `0002_per_court_queue.sql` restore cleanly with zero errors.

---

## 12. Per-Session Social Share Card (Strava-Style Player Recap)

A **100% client-side** personal session recap generator inspired by Strava's shareable workout cards and transparent photo overlays. Open to **all users (Read-Only players and Host, zero PIN required)** from both active session rankings (`RankingPage.svelte`, "This Session" tab) and archived session details (`HistoryDetailPage.svelte`).

### 12.1 Zero Backend & Zero DB Migration Verification
Both entry screens already hold the complete `SessionSnapshotDto` in client memory (`app.activeSnapshot` on `RankingPage.svelte`, `snapshot` from `GET /api/sessions/:id` on `HistoryDetailPage.svelte`). No new API endpoint, backend change, or SQL migration is required:

| Recap Metric / Field | Existing Source in `SessionSnapshotDto` |
| :--- | :--- |
| Player identity & rank | `players[]` (`id`, `displayName`) + `leaderboard[]` (pre-sorted standings) |
| Session context & duration | `session.title`, `session.startedAt`, `session.endedAt`, `session.format`, `session.scheduleMode`, `session.perCourtQueue`, `session.courtCount` |
| Per-match outcomes, streaks, margins | `rounds[]` (sorted by `roundNumber ASC`) -> `matches[]` (`status === 'completed'`, `teamA`, `teamB`, `teamAScore`, `teamBScore`, `courtNumber`) |
| Best partner (Doubles) | Co-occurrence in `match.teamA` / `match.teamB` across completed matches + `players[]` name lookup |

### 12.2 Module Boundaries & File Layout
```text
src/
├── shared/
│   └── recap/
│       ├── types.ts                 # Pure TS DTOs for recap data, formats, themes & options
│       └── compute.ts               # Pure deterministic computePlayerSessionRecap() & filename sanitizer
└── web/
    └── lib/
        ├── recap/
        │   ├── themes.ts            # 4 editorial styles (Noir Volt, Blaze Heat, Aqua Glass, Broadcast Card)
        │   ├── canvas-renderer.ts   # Pure HTML5 Canvas 2D 9:16 (1080x1920) renderer (Poster + Overlay)
        │   └── export.ts            # canvas.toBlob -> Web Share API (files) + <a download> fallback
        └── components/
            └── ShareRecapSheet.svelte # Mobile-first 9:16 preview & customization sheet (Ranking + HistoryDetail)
```

- **Why `src/shared/recap/` is separate from `src/web/lib/recap/`:** Keeping metric derivation, partner tie-breaking, and vibe badge selection pure TypeScript with zero DOM/Canvas imports enables fast, deterministic Vitest unit tests (`tests/player-recap.test.ts`) without mocking HTML5 Canvas.

### 12.3 Core TypeScript Interfaces (`src/shared/recap/types.ts`)

```ts
export const RECAP_CANVAS_WIDTH = 1080;
export const RECAP_CANVAS_HEIGHT = 1920; // Strictly 9:16 full-screen (IG Story / WA Status)

export type RecapOutcome = 'W' | 'L' | 'D';

export type RecapVibeKey =
  | 'mvp'
  | 'hot_streak'
  | 'clutch'
  | 'smash_machine'
  | 'iron_lung'
  | 'point_hunter'
  | 'cardio_enjoyer';

export type RecapStyleId = 'noir_volt' | 'blaze_heat' | 'aqua_glass' | 'broadcast_card';
export type RecapBackgroundMode = 'poster' | 'overlay';

export interface RecapMatchItem {
  matchNumber: number; // 1-based chronological index for this player
  roundNumber: number;
  courtNumber: number;
  outcome: RecapOutcome;
  pointsFor: number;
  pointsAgainst: number;
  margin: number; // pointsFor - pointsAgainst
  partnerId: string | null; // null in Singles
}

export interface RecapPartnerHighlight {
  sessionPlayerId: string;
  displayName: string;
  games: number;
  wins: number;
  winRatePct: number; // integer 0..100
  pointDiff: number;
}

export interface RecapMatchHighlight {
  pointsFor: number;
  pointsAgainst: number;
  margin: number;
  roundNumber: number;
  courtNumber: number;
}

export interface PlayerSessionRecap {
  sessionPlayerId: string;
  displayName: string;
  rank: number | null;              // 1..N (standard competition ranking); null if 0 completed matches
  totalRankedPlayers: number;       // count of players in session with >= 1 completed match
  sessionTitle: string;
  sessionDateIso: string;           // session.startedAt
  durationMinutes: number | null;   // derived from endedAt - startedAt; null if session still active
  format: SessionFormat;
  scheduleMode: ScheduleMode;
  perCourtQueue: boolean;
  courtCount: number;

  // Hero stats (Strava Distance / Pace / Elevation equivalents)
  gamesPlayed: number;
  wins: number;
  losses: number;
  draws: number;
  winRatePct: number;               // Math.round((wins / gamesPlayed) * 100), 0 if gamesPlayed === 0
  pointsFor: number;
  pointsAgainst: number;
  pointDiff: number;
  avgPointsPerMatch: number;        // 1-decimal rounded (e.g. 19.4)
  americanoPoints: number | null;   // populated only when scheduleMode === 'americano'

  // Form & Streaks
  matches: RecapMatchItem[];        // chronological order with exact scores
  longestWinStreak: number;
  currentStreak: { type: RecapOutcome; count: number } | null;

  // Playful Highlights
  bestPartner: RecapPartnerHighlight | null;
  biggestWin: RecapMatchHighlight | null;
  clutchestWin: RecapMatchHighlight | null;
  vibeKey: RecapVibeKey | null;     // null only when gamesPlayed === 0
}

export interface ShareCardOptions {
  style: RecapStyleId;              // 'noir_volt' | 'blaze_heat' | 'aqua_glass' | 'broadcast_card'
  background: RecapBackgroundMode;  // 'poster' (full 9:16) | 'overlay' (transparent 9:16 PNG)
  locale: 'id' | 'en';
}
```

### 12.4 Deterministic Computation Rules (`computePlayerSessionRecap`)

1. **Chronological Match Extraction:**
   - Sort `snapshot.rounds` by `roundNumber ASC`, and within each round sort `matches` by `courtNumber ASC`. This produces true chronological order for `round_by_round`, `full_schedule`, `americano`, and `per_court_queue` sessions alike.
   - Include only matches where `status === 'completed' && teamAScore !== null && teamBScore !== null` and `sessionPlayerId` is present in `teamA` or `teamB`.
   - Outcome: `pointsFor > pointsAgainst` -> `'W'`, `pointsFor < pointsAgainst` -> `'L'`, equal -> `'D'`.
2. **Leaderboard Rank (Tie-Safe Standard Competition Ranking):**
   - Scan `snapshot.leaderboard` (which contains all players with `>= 1` completed match).
   - Two consecutive entries share the same rank when their sorting keys are equal (`americanoPoints`, `pointDiff`, `wins` in Americano; `wins`, `pointDiff`, `pointsFor` in standard modes). Otherwise `rank = index + 1`.
   - `totalRankedPlayers = snapshot.leaderboard.length`. If the player has `gamesPlayed === 0`, `rank = null`.
3. **Session Duration:**
   - If `session.endedAt` is non-null and `Date.parse(endedAt) > Date.parse(startedAt)`, set `durationMinutes = Math.max(1, Math.round((endMs - startMs) / 60000))`.
   - Otherwise `durationMinutes = null` (omitted on the card so active sessions never display drifting or misleading durations).
4. **Best Partner Tie-Breaking (Doubles Only):**
   - If `session.format === 'singles'`, return `null`.
   - Otherwise aggregate all completed matches by teammate `partnerId` (`>= 1` match together). Sort candidates by:
     1. `wins` DESC
     2. `winRatePct` DESC
     3. `pointDiff` DESC
     4. `games` DESC
     5. `displayName.localeCompare(...)` ASC (deterministic final tie-breaker)
5. **Biggest Win & Clutchest Win:**
   - `biggestWin`: completed `'W'` with highest `margin` (tie-break: higher `pointsFor`, then latest `roundNumber`).
   - `clutchestWin`: completed `'W'` with `1 <= margin <= 2` and lowest `margin` (tie-break: higher `pointsFor` so `22-20`/`30-29` beats `21-19`, then latest `roundNumber`); `null` if none.
6. **Playful Vibe Badge Priority Tree (`vibeKey`):**
   Evaluated strictly top-to-bottom for any player with `gamesPlayed >= 1` (first match wins; mapped to bilingual ID/EN labels via i18n):
   1. `mvp`: `rank === 1 && gamesPlayed >= 2`
   2. `hot_streak`: `longestWinStreak >= 3`
   3. `clutch`: `clutchestWin !== null && wins >= 1`
   4. `smash_machine`: `winRatePct >= 65 && pointDiff >= 10`
   5. `iron_lung`: `gamesPlayed >= maxGamesPlayedInSession && gamesPlayed >= 4` (where `maxGamesPlayedInSession` is `max(entry.gamesPlayed)` across `snapshot.leaderboard`)
   6. `point_hunter`: `avgPointsPerMatch >= 18 || (scheduleMode === 'americano' && (americanoPoints ?? 0) >= 50)`
   7. `cardio_enjoyer`: universal playful fallback for any remaining player with `gamesPlayed >= 1`

### 12.5 Canvas 2D Rendering Pipeline & Strict CSP Compliance

All images are rendered natively with the **HTML5 Canvas 2D API** (no `html2canvas`, no SVG `foreignObject`, no external CDNs).

#### Canvas Output Specs & Visual Variants
All exports use **full-screen `9:16` (`1080 × 1920`)** exclusively for Instagram Stories & WhatsApp Status, with IG/WA safe zones (`y = 0..200px` top and `y = 1700..1920px` bottom clear of OS/app chrome).

| Background Mode | Internal Pixel Size | Background | Available Styles (`RecapStyleId`) |
| :--- | :--- | :--- | :--- |
| `poster` | `1080 × 1920` (`9:16`) | Full editorial/athletic background per style | `noir_volt`, `blaze_heat`, `aqua_glass`, `broadcast_card` |
| `overlay` | `1080 × 1920` (`9:16`) | True alpha `rgba(0,0,0,0)` (`ctx.clearRect`) for court photos | `noir_volt`, `blaze_heat`, `aqua_glass`, `broadcast_card` |

#### Strict CSP Verification (Zero CSP Changes Required)
Current production CSP (`src/server/entry-worker.ts` & `src/server/entry-node.ts`):
```text
default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'
```

- **Preview Without `blob:` in `img-src`:** `ShareRecapSheet.svelte` renders the live preview **directly onto a responsive `9:16` `<canvas>` element** (CSS-scaled to fit mobile viewport, backed by a checkerboard pattern CSS background behind `<canvas>` when `background === 'overlay'` so transparency is visually obvious). Because no `<img>` ever loads a `blob:` URL, `img-src 'self' data:` requires **zero loosening**.
- **Local Font Readiness (`font-src 'self'`):** Before drawing, `canvas-renderer.ts` awaits `document.fonts.ready` (and optionally `document.fonts.load('800 64px "Plus Jakarta Sans"')` inside `try/catch`) so the locally hosted `/assets/*.woff2` `Plus Jakarta Sans` font renders crisply, falling back safely to `system-ui, -apple-system, sans-serif` if unavailable.
- **Export Pipeline (`src/web/lib/recap/export.ts`):**
  1. Render onto an offscreen full-resolution `<canvas>` (`1080×1920`).
  2. Call `canvas.toBlob(cb, 'image/png')` to produce a lossless PNG `Blob` (preserving full alpha channel for `overlay`).
  3. Wrap in `new File([blob], filename, { type: 'image/png' })`.
  4. **Primary Share (Mobile):** Check `typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })`. If true, call `await navigator.share({ files: [file], title, text })`. Catch `DOMException` with `name === 'AbortError'` silently (user dismissed share sheet — no error toast).
  5. **Fallback Download (Desktop / Unsupported Browsers):** Create temporary `const url = URL.createObjectURL(blob)`, trigger `<a href={url} download={filename}>`, and release memory via `setTimeout(() => URL.revokeObjectURL(url), 1000)`.
- **Safe Filename Sanitization (`sanitizeRecapFilename`):** Normalize NFKD, strip diacritics, lowercase, replace non-`[a-z0-9]` runs with `-`, trim leading/trailing hyphens, cap slug length at 40 chars, producing `brm-recap-<player-slug>-<style>-<background>.png` (fallback slug `'player'` if empty).
- **Canvas Text Safety:** Every dynamic string (`displayName`, `sessionTitle`, `bestPartner.displayName`) passes through a `fitCanvasText(ctx, text, maxWidth)` helper (single-line ellipsis `…` for player/partner names, max 2-line wrap + ellipsis for long session titles up to 100 chars).

### 12.6 User & Rendering Sequence Flow

```mermaid
sequenceDiagram
    actor U as Player / Host (No PIN)
    participant UI as Ranking / HistoryDetail
    participant S as ShareRecapSheet
    participant COMP as computePlayerSessionRecap()
    participant CAN as Canvas 2D Renderer
    participant EXP as Web Share / Download

    U->>UI: Tap Share icon on player row
    UI->>S: Open sheet(snapshot, sessionPlayerId)
    S->>COMP: Derive PlayerSessionRecap (pure TS)
    COMP-->>S: Stats, form strip, highlights, vibeKey
    S->>CAN: await document.fonts.ready + draw(previewCanvas, options)
    CAN-->>U: Live preview (Poster 9:16 / 4:5 or Transparent Sticker)

    opt Customize Card
        U->>S: Switch Format / Poster Theme / Sticker Ink
        S->>CAN: Re-draw previewCanvas immediately
    end

    U->>S: Tap "Share" or "Save PNG"
    S->>CAN: Render full-res offscreen canvas (1080x1920 or 1080x1350)
    CAN->>EXP: canvas.toBlob('image/png')
    alt Web Share API supports files (iOS/Android)
        EXP->>U: Native OS Share Sheet (IG Story / WA / TikTok)
    else Desktop / Fallback
        EXP->>U: Direct PNG download + revokeObjectURL
    end
```

### 12.7 Edge Cases & QA Testability Checklist
- **Zero Completed Matches:** Player with `gamesPlayed === 0` yields `rank: null`, `vibeKey: null`; UI disables the Share button or shows a friendly bilingual empty state ("Play at least 1 scored match to unlock recap").
- **Tied Leaderboard Ranks:** Two players with identical `wins`, `pointDiff`, and `pointsFor` both receive the same `rank` (e.g., both `#1`), and the next player receives `#3`.
- **Draws (`teamAScore === teamBScore`):** Counted in `draws` and shown as `'D'` in the match form strip without incrementing `wins` or `losses`, and resets win streak cleanly.
- **Very Long Names (60-char player / 100-char session title):** Canvas text helper truncates/wraps cleanly with zero overflow or clipped overlap across `9:16`, `4:5`, and `sticker`.
- **Singles vs. Doubles:** `bestPartner` is `null` in Singles and omitted from the card layout without leaving an awkward blank gap.
- **Americano vs. Standard Mode:** Americano displays `americanoPoints` as a hero metric alongside games/win rate; standard modes display `W-L` record, `winRatePct`, and `pointDiff`.
- **Per-Court Queue Ordering:** Chronological form strip (`matches[]`) orders strictly by `roundNumber ASC, courtNumber ASC` and never duplicates matches.
- **Sticker True Transparency:** Exported `sticker` PNG verified to have alpha `0` on corner background pixels (`rgba(0,0,0,0)`).
- **Strict CSP Zero Violations:** Opening `ShareRecapSheet`, toggling all formats/themes, and triggering download emits `0` console/CSP errors under `img-src 'self' data:` and `font-src 'self'`.

---

## 13. Multiple Payment Accounts for Cost Splitter (`ZAY-54`)

Allows the Host to save reusable club/treasurer **bank accounts and e-wallets** once (e.g., BCA, Mandiri, BNI, BRI, SeaBank, GoPay, OVO, DANA, ShopeePay) and select which accounts apply to each session's Cost Splitter and **Copy Summary** text. 100% manual transfer info copy (zero payment gateway, zero monetization, MIT open-source).

### 13.1 Strict Privacy & Fail-Closed Security Model (Host PIN Required ONLY)
Because session URLs are publicly shareable read-only links, bank account numbers and e-wallet phone numbers are treated as **Host-only PII**:
1. **Zero Public Exposure:** Neither `GET /api/sessions/:id` nor `GET /api/sessions/:id/expense` may ever return payment account numbers, holder names, or selected payment account IDs (keeping public `ETag`/`304` responses completely PII-free).
2. **Dedicated Host-Gated Endpoints Only:** Every route that reads or mutates payment accounts is protected by `deps.hostGuard` (returning `401 UNAUTHORIZED` when unauthenticated, or `503 HOST_PIN_NOT_CONFIGURED` if `HOST_PIN` is unset) and emits `Cache-Control: no-store`.
3. **Backup Export Auth Verified:** `GET /api/backup/export` (`src/server/routes/backup.routes.ts`) is **already gated by `deps.hostGuard`** with `Cache-Control: no-store`, so including payment accounts in Backup v1 exports never exposes PII publicly.
4. **Client-Side Hygiene:** The Svelte frontend fetches payment accounts only when `app.isHost === true`, clears in-memory payment account state immediately upon `POST /api/auth/lock`, never renders transfer details in Read-Only mode, and omits the transfer block from Read-Only **Copy Summary**.

### 13.2 Database Migration (`migrations/0003_payment_accounts.sql`)
Additive, idempotent, and compatible with both **Cloudflare D1** and **VPS SQLite 3 (`better-sqlite3` WAL)** with zero table rebuilds:

```sql
-- 0003_payment_accounts.sql
-- Adds Host-only reusable payment accounts (bank/e-wallet) and per-session selection

ALTER TABLE sessions
  ADD COLUMN payment_accounts_customized INTEGER NOT NULL DEFAULT 0
  CHECK (payment_accounts_customized IN (0, 1));

CREATE TABLE IF NOT EXISTS payment_accounts (
    id TEXT PRIMARY KEY,
    account_type TEXT NOT NULL CHECK (account_type IN ('bank', 'ewallet')),
    provider_name TEXT NOT NULL CHECK (length(trim(provider_name)) BETWEEN 1 AND 40),
    account_number TEXT NOT NULL CHECK (length(trim(account_number)) BETWEEN 1 AND 40),
    account_holder TEXT NOT NULL CHECK (length(trim(account_holder)) BETWEEN 1 AND 80),
    notes TEXT NOT NULL DEFAULT '' CHECK (length(notes) <= 120),
    is_default INTEGER NOT NULL DEFAULT 1 CHECK (is_default IN (0, 1)),
    sort_order INTEGER NOT NULL DEFAULT 0 CHECK (sort_order >= 0),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_payment_accounts_order
  ON payment_accounts(sort_order ASC, created_at ASC);

CREATE TABLE IF NOT EXISTS session_payment_accounts (
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    payment_account_id TEXT NOT NULL REFERENCES payment_accounts(id) ON DELETE CASCADE,
    sort_order INTEGER NOT NULL DEFAULT 0 CHECK (sort_order >= 0),
    created_at TEXT NOT NULL,
    PRIMARY KEY (session_id, payment_account_id)
);
CREATE INDEX IF NOT EXISTS idx_session_payment_accounts_session
  ON session_payment_accounts(session_id, sort_order ASC);
```

#### Default vs. Explicit Override (Including Explicit 0-Account Selection)
- **Brand-New / Uncustomized Session (`sessions.payment_accounts_customized = 0`):**
  - `GET /api/sessions/:id/expense/payment-accounts` resolves `selectedAccounts` automatically from `payment_accounts WHERE is_default = 1 ORDER BY sort_order ASC, created_at ASC` and returns `usesDefaultFallback: true`.
- **Customized Session (`sessions.payment_accounts_customized = 1`):**
  - Set atomically when the Host saves `PUT /api/sessions/:id/expense/payment-accounts`.
  - Resolves `selectedAccounts` strictly from `session_payment_accounts` joined with `payment_accounts` (ordered by `session_payment_accounts.sort_order ASC`).
  - If the Host submits `{ accountIds: [] }`, `payment_accounts_customized` becomes `1` and `session_payment_accounts` has 0 rows for that session, so the session explicitly resolves to **0 accounts** (`usesDefaultFallback: false`, `selectedAccounts: []`) rather than falling back to defaults.
- **Why link to `sessions(id)` instead of `session_expenses(id)`:** The Host can pick transfer accounts on a session before `session_expenses` is saved, and `ON DELETE CASCADE` cleans up both session deletion and account deletion automatically.

### 13.3 Entity Relationship Diagram

```mermaid
erDiagram
    sessions ||--o{ session_payment_accounts : selects
    payment_accounts ||--o{ session_payment_accounts : included_in

    sessions {
        text id PK
        integer payment_accounts_customized
    }

    payment_accounts {
        text id PK
        text account_type
        text provider_name
        text account_number
        text account_holder
        text notes
        integer is_default
        integer sort_order
        text created_at
        text updated_at
    }

    session_payment_accounts {
        text session_id FK
        text payment_account_id FK
        integer sort_order
        text created_at
    }
```

### 13.4 Host-Only Privacy Boundary Sequence Flow

```mermaid
sequenceDiagram
    actor RO as Read-Only Player
    actor H as Unlocked Host
    participant FE as CostSplitterPage
    participant API as Hono API (hostGuard)
    participant DB as SQLite / D1

    RO->>FE: Open /cost/:sessionId (No PIN)
    FE->>API: GET /api/sessions/:id/expense (Public)
    API->>DB: Read session_expenses + participants only
    API-->>FE: 200 OK (Zero payment account fields)
    RO->>FE: Tap "Copy Summary"
    FE-->>RO: Copies split totals (Transfer section omitted)

    opt Direct unauthenticated probe
        RO->>API: GET /api/payment-accounts or /expense/payment-accounts
        API-->>RO: 401 UNAUTHORIZED (Fail-closed)
    end

    H->>FE: Unlock Host PIN -> Open /cost/:sessionId
    FE->>API: GET /api/sessions/:id/expense/payment-accounts (Cookie)
    API->>DB: Resolve defaults or session_payment_accounts
    API-->>FE: 200 OK (Cache-Control: no-store) { selectedAccounts, allAccounts }
    H->>FE: Toggle treasurer accounts -> Save
    FE->>API: PUT /api/sessions/:id/expense/payment-accounts { accountIds }
    API->>DB: batch(DELETE old, INSERT new, SET payment_accounts_customized=1)
    API-->>FE: 200 OK { selectedAccounts }
    H->>FE: Tap "Copy Summary"
    FE-->>H: Copies split totals + selected Bank/E-Wallet accounts
```

### 13.5 Host-Only HTTP API Contracts & TypeScript DTOs

#### TypeScript DTOs (`src/shared/types.ts`)
```ts
export type PaymentAccountType = 'bank' | 'ewallet';

export interface PaymentAccountDto {
  id: string;
  accountType: PaymentAccountType;
  providerName: string;   // e.g., "BCA", "Mandiri", "GoPay", "DANA" (1..40 chars)
  accountNumber: string;  // digits/alphanumeric/spaces/hyphens (1..40 chars)
  accountHolder: string;  // e.g., "Budi Santoso" (1..80 chars)
  notes: string;          // optional short hint (0..120 chars)
  isDefault: boolean;     // auto-included on uncustomized sessions
  sortOrder: number;      // non-negative integer
  createdAt: string;
  updatedAt: string;
}

export interface CreatePaymentAccountInput {
  accountType: PaymentAccountType;
  providerName: string;
  accountNumber: string;
  accountHolder: string;
  notes?: string;
  isDefault?: boolean;    // default true
  sortOrder?: number;     // default max(sort_order) + 1
}

export interface UpdatePaymentAccountInput {
  accountType?: PaymentAccountType;
  providerName?: string;
  accountNumber?: string;
  accountHolder?: string;
  notes?: string;
  isDefault?: boolean;
  sortOrder?: number;
}

export interface SessionPaymentAccountsResponse {
  sessionId: string;
  usesDefaultFallback: boolean;      // true when payment_accounts_customized === 0
  selectedAccountIds: string[];      // ordered selected IDs
  selectedAccounts: PaymentAccountDto[];
  allAccounts: PaymentAccountDto[];  // full saved list for Host checkboxes
}

export interface SetSessionPaymentAccountsInput {
  accountIds: string[];              // deduplicated ordered IDs; [] = explicitly 0 accounts
}
```

#### Endpoint Catalog (100% `hostGuard` Enforced)
| Method | Path | Access | Request / Behavior | Headers / Status Codes |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/payment-accounts` | **Host** | Lists all saved accounts ordered by `sort_order ASC, created_at ASC`. Returns `{ accounts: PaymentAccountDto[] }`. | `Cache-Control: no-store`; `200`, `401`, `503` |
| `POST` | `/api/payment-accounts` | **Host** | Validates `CreatePaymentAccountInput` and enforces max **20** saved accounts. Inserts and returns `{ account }`. | `201`, `400`, `401`, `503` |
| `PATCH` | `/api/payment-accounts/:accountId` | **Host** | Validates `UpdatePaymentAccountInput`. Updates fields & `updated_at`, returns `{ account }`. | `200`, `400`, `401`, `404`, `503` |
| `DELETE` | `/api/payment-accounts/:accountId` | **Host** | Deletes account (cascades from `session_payment_accounts`). | `204`, `401`, `404`, `503` |
| `GET` | `/api/sessions/:id/expense/payment-accounts` | **Host** | Verifies session exists (`404` if not), resolves default vs customized selection, returns `SessionPaymentAccountsResponse`. | `Cache-Control: no-store`; `200`, `401`, `404`, `503` |
| `PUT` | `/api/sessions/:id/expense/payment-accounts` | **Host** | Accepts `{ accountIds: string[] }` (deduplicates while preserving order; verifies every ID exists in `payment_accounts`, else `400 VALIDATION_ERROR`). Atomically via `db.batch()`: deletes old `session_payment_accounts`, inserts new rows with `sort_order = index`, sets `sessions.payment_accounts_customized = 1` and `updated_at`. Returns `SessionPaymentAccountsResponse`. | `Cache-Control: no-store`; `200`, `400`, `401`, `404`, `503` |

#### Validation Rules (`src/shared/validation.ts`)
- `accountType`: strictly `'bank' | 'ewallet'`.
- `providerName`: trimmed string, `1..40` chars, no control characters (`\r`, `\n`).
- `accountNumber`: trimmed string, `1..40` chars, allowed charset `/^[A-Za-z0-9\s\-+().]+$/` (supports bank account numbers, virtual accounts, and e-wallet phone numbers cleanly without injection/newline spoofing in Copy Summary).
- `accountHolder`: trimmed string, `1..80` chars, no control characters.
- `notes`: trimmed string, `0..120` chars, no control characters.
- Max saved accounts cap: `20` (`400 VALIDATION_ERROR` if creating a 21st account).

### 13.6 Backup v1 Export & Import Compatibility
- **Auth Guard:** `GET /api/backup/export` and `POST /api/backup/import` remain strictly gated by `deps.hostGuard` (`Cache-Control: no-store`).
- **Envelope (`schemaVersion: 1`, backward-compatible):**
  - Add optional `payment_accounts_customized?: 0 | 1` to `BackupSessionRow` (defaults to `0` on import when absent).
  - Add optional `paymentAccounts?: BackupPaymentAccountRow[]` and `sessionPaymentAccounts?: BackupSessionPaymentAccountRow[]` to `BackupDataV1` (both default to `[]` on import when absent in older v1 backup files).
- **Atomic Import Order (`BackupRepository.importBackupAtomic`):**
  - **Delete (reverse FK):** `session_payment_accounts`, `payment_accounts` alongside existing child-to-parent deletes.
  - **Insert (forward FK):** Insert `payment_accounts` before `session_payment_accounts`, and insert `session_payment_accounts` after both `sessions` and `payment_accounts`.
  - **Referential Validation (`validateBackupEnvelope`):** Every `session_payment_accounts.session_id` must exist in `data.sessions`, and every `session_payment_accounts.payment_account_id` must exist in `data.paymentAccounts`; reject malformed or oversized (`> 20` accounts) payloads with `400 BACKUP_INVALID` before mutating the DB.

---

## 14. CourtMatch Multi-Sport Architecture — Badminton + Padel (`ZAY-65`)

Extends the application (rebranded in the UI as **CourtMatch**, while keeping the GitHub repo slug and production Cloudflare Workers URL unchanged to preserve shared `/leaderboard/:clubId` links) into a multi-sport racket platform supporting **Badminton** and **Padel** (both **Social Padel** and **Tournament Padel** scoring), **Mexicano** matchmaking, per-club `default_sport`, sport-filtered leaderboards/history, and 100% backward-compatible Backup v1 files.

### 14.1 Architectural Principles & Non-Breaking Constraints
1. **Zero Table Rebuilds on Cloudflare D1 / SQLite:** Because `session_players`, `rounds`, `session_expenses`, and `session_payment_accounts` reference `sessions(id) ON DELETE CASCADE`—and Cloudflare D1 does not honor `PRAGMA foreign_keys = OFF` inside migration transactions—`migrations/0004_multi_sport_padel.sql` MUST be **100% additive** (`ALTER TABLE ... ADD COLUMN` + `CREATE INDEX IF NOT EXISTS`). Never `DROP TABLE sessions`.
2. **Legacy `schedule_mode` CHECK Compatibility (`is_mexicano`):** `0001_initial_schema.sql` enforces `CHECK (schedule_mode IN ('round_by_round', 'full_schedule', 'americano'))`. Following the exact additive pattern established by `0002_per_court_queue.sql`, Mexicano is persisted as `schedule_mode = 'americano'` + `is_mexicano = 1`, and projected cleanly as `scheduleMode: 'mexicano'` across all TypeScript DTOs, API payloads, matchmaking, and UI layers.
3. **Adaptive Cost Splitter Without Column Renames:** `session_expenses.shuttlecock_mode`, `shuttlecock_qty`, and `shuttlecock_unit_price` remain untouched in SQLite/D1 and Backup v1. The frontend maps labels dynamically from `session.sport` (`badminton` → Shuttlecock / pcs or tube; `padel` → Padel Balls / pcs or can, with `extra_fee` usable for racket rental).
4. **Zero Regression to Host-Only Privacy:** All 6 payment-account endpoints and `/api/backup/*` remain strictly gated by `deps.hostGuard` + `Cache-Control: no-store`. Public GETs (`/api/clubs`, `/api/sessions`, `/api/sessions/:id`, `/api/stats/leaderboard`) never leak payment-account fields.

### 14.2 Database Migration (`migrations/0004_multi_sport_padel.sql`)

Compatible with both **Cloudflare D1** and **VPS SQLite 3 (`better-sqlite3` WAL)**:

```sql
-- 0004_multi_sport_padel.sql
-- Adds multi-sport support (Badminton + Padel), Mexicano mode, Social & Tournament Padel scoring.
-- Strictly additive (zero table rebuilds) for safe D1 + SQLite WAL upgrades.

ALTER TABLE clubs
  ADD COLUMN default_sport TEXT NOT NULL DEFAULT 'badminton'
  CHECK (default_sport IN ('badminton', 'padel'));

ALTER TABLE sessions
  ADD COLUMN sport TEXT NOT NULL DEFAULT 'badminton'
  CHECK (sport IN ('badminton', 'padel'));

ALTER TABLE sessions
  ADD COLUMN is_mexicano INTEGER NOT NULL DEFAULT 0
  CHECK (is_mexicano IN (0, 1));

ALTER TABLE sessions
  ADD COLUMN scoring_mode TEXT NOT NULL DEFAULT 'badminton_rally'
  CHECK (scoring_mode IN ('badminton_rally', 'padel_social', 'padel_tournament'));

ALTER TABLE sessions
  ADD COLUMN scoring_config_json TEXT NOT NULL DEFAULT '{}';

ALTER TABLE matches
  ADD COLUMN score_detail_json TEXT;

CREATE INDEX IF NOT EXISTS idx_sessions_club_sport
  ON sessions(club_id, sport, started_at DESC);

CREATE INDEX IF NOT EXISTS idx_sessions_sport_date
  ON sessions(sport, started_at DESC);
```

#### Column Semantics & Existing Data Defaults
- All pre-existing `clubs` automatically receive `default_sport = 'badminton'`.
- All pre-existing `sessions` automatically receive `sport = 'badminton'`, `is_mexicano = 0`, `scoring_mode = 'badminton_rally'`, `scoring_config_json = '{}'`.
- All pre-existing `matches` have `score_detail_json = NULL`.
- **Compact `matches.team_a_score` / `matches.team_b_score` Invariant (Always Populated):**
  - `badminton_rally` & `padel_social`: stores match points (`0..99`).
  - `padel_tournament` (`one_set` or `short_set`): stores **games won in Set 1** (`0..7`, e.g., `6`–`4`, `7`–`6`, `5`–`4`).
  - `padel_tournament` (`best_of_3`): stores **sets won** (`0..2`, e.g., `2`–`0`, `2`–`1`), while full per-set scores (`6-4, 3-6, 10-7`) and live game/point state live in `score_detail_json`.
  - In every scoring mode, once `match.status === 'completed'`, `team_a_score > team_b_score` always means Team A won, `team_b_score > team_a_score` always means Team B won, and `team_a_score === team_b_score` (allowed only in `padel_social` when `allowDraws` is true, or `americano`/`mexicano` point ties) means a Draw.

### 14.3 Multi-Sport Data Flow & Entity Diagram

```mermaid
erDiagram
    clubs ||--o{ sessions : hosts
    sessions ||--o{ rounds : has
    rounds ||--o{ matches : contains

    clubs {
        text id PK
        text name
        text default_currency
        text default_sport "badminton | padel"
    }

    sessions {
        text id PK
        text club_id FK
        text sport "badminton | padel"
        text schedule_mode "round_by_round | full_schedule | americano"
        integer is_mexicano "0 | 1 (projects scheduleMode='mexicano')"
        text scoring_mode "badminton_rally | padel_social | padel_tournament"
        text scoring_config_json "JSON config (<= 512 bytes)"
        integer target_score
        integer per_court_queue
    }

    matches {
        text id PK
        text round_id FK
        integer team_a_score "points | set1 games | sets won"
        integer team_b_score "points | set1 games | sets won"
        text score_detail_json "NULL or TournamentScoreDetail JSON (<= 8192 bytes)"
        text status "pending | completed"
    }
```

```mermaid
flowchart LR
    Club["Club (defaultSport)"] --> Setup["New Session Setup<br/>(pre-selects sport, override allowed)"]
    Setup --> Reg["src/shared/sports.ts<br/>SportConfig Registry"]
    Reg --> MM["Matchmaking Engine<br/>(Round / Queue / Full / Americano / Mexicano)"]
    Reg --> Score["Scoring Engine<br/>(Rally / Social Padel / padel-tourney.ts)"]
    Score --> DB["SQLite / D1<br/>(matches.team_*_score + score_detail_json)"]
    DB --> Stats["StatsRepository<br/>(Session & Sport-Filtered All-Time Leaderboard)"]
    DB --> Recap["ShareRecapSheet 9:16<br/>(Sport-aware labels & badges)"]
```

### 14.4 Centralized `src/shared/sports.ts` & TypeScript DTO Contracts

#### Core Types (`src/shared/types.ts`)
```ts
export type Sport = 'badminton' | 'padel';
export type ScheduleMode = 'round_by_round' | 'full_schedule' | 'americano' | 'mexicano';
export type ScoringMode = 'badminton_rally' | 'padel_social' | 'padel_tournament';
export type PadelDeuceRule = 'golden_point' | 'advantage';
export type PadelMatchFormat = 'one_set' | 'short_set' | 'best_of_3';

export interface BadmintonRallyConfig {
  // Uses session.targetScore (default 21; presets 15, 21, 30)
}

export interface PadelSocialConfig {
  allowDraws: boolean;      // default true (clean draws on even totals like 12-12, 16-16)
  autoComplement: boolean;  // default true when americano/mexicano (UI auto-fills B = target - A)
}

export interface PadelTournamentConfig {
  matchFormat: PadelMatchFormat; // default 'one_set' ('one_set' | 'short_set' | 'best_of_3')
  deuceRule: PadelDeuceRule;     // default 'golden_point' ('golden_point' | 'advantage')
  superTiebreakSet3: boolean;    // default true (10-pt super tiebreak for Set 3 in best_of_3)
}

export type ScoringConfig =
  | BadmintonRallyConfig
  | PadelSocialConfig
  | PadelTournamentConfig;

export interface TournamentSetScore {
  setNumber: 1 | 2 | 3;
  gamesA: number;             // 0..7 (for super tiebreak set 3: 1 or 0 for set/game tally)
  gamesB: number;             // 0..7
  tiebreakA: number | null;   // non-null when decided by 7-pt tiebreak or 10-pt super tiebreak
  tiebreakB: number | null;
  isSuperTiebreak: boolean;   // true only for Set 3 10-pt super tiebreak
  isComplete: boolean;
  winner: 'A' | 'B' | null;
}

export type PadelPointDisplay = '0' | '15' | '30' | '40' | 'AD';

export interface TournamentGameState {
  isTiebreak: boolean;        // true during 7-pt tiebreak or 10-pt super tiebreak
  isSuperTiebreak: boolean;
  pointsA: number;            // raw point counter (0,1,2,3+ in regular game; 0..N in tiebreak)
  pointsB: number;
  displayA: string;           // '0'|'15'|'30'|'40'|'AD' in regular game, or stringified int in TB
  displayB: string;
}

export interface TournamentScoreDetail {
  version: 1;
  entryMode: 'live' | 'quick';
  sets: TournamentSetScore[];             // length 1..3
  currentGame: TournamentGameState | null; // null when isComplete === true or entryMode === 'quick'
  isComplete: boolean;
  winner: 'A' | 'B' | null;
  pointHistory?: Array<'A' | 'B'>;        // present in 'live' mode for undo; max 300 entries
}

export interface QuickSetInput {
  gamesA: number;
  gamesB: number;
  tiebreakA?: number | null;
  tiebreakB?: number | null;
  isSuperTiebreak?: boolean;
}
```

#### Registry (`src/shared/sports.ts`)
Single source of truth imported by Frontend, Backend routes, Validation, and Recap:

| Field | `badminton` | `padel` |
| :--- | :--- | :--- |
| `defaultFormat` | `'doubles'` | `'doubles'` |
| `defaultScheduleMode` | `'round_by_round'` | `'americano'` |
| `allowedScheduleModes` | `['round_by_round', 'full_schedule', 'americano', 'mexicano']` | `['round_by_round', 'full_schedule', 'americano', 'mexicano']` |
| `defaultScoringMode` | `'badminton_rally'` | `'padel_social'` |
| `allowedScoringModes` | `['badminton_rally']` | `['padel_social', 'padel_tournament']` |
| `defaultTargetScore` | `21` | `24` (Social Padel; ignored by `padel_tournament`, stored as `6` or `4` for display reference) |
| `targetScorePresets` | `[15, 21, 30]` | `[16, 21, 24, 32]` (Social Padel) |
| `consumableUnitKey` | `'expense.shuttle_unit'` | `'expense.padel_ball_unit'` |
| `consumablePackKey` | `'expense.shuttle_tube'` | `'expense.padel_ball_can'` |

#### Updated DTO Additions (`src/shared/types.ts`)
- `ClubDto`: add `defaultSport: Sport;` (`CreateClubInput` / `UpdateClubInput`: optional `defaultSport?: Sport`).
- `SessionDto`: add `sport: Sport; scoringMode: ScoringMode; scoringConfig: ScoringConfig;`.
- `MatchDto`: add `scoreDetail: TournamentScoreDetail | null;`.
- `SessionLeaderboardEntry`: add `draws: number;` and optional Tournament Padel columns `setsWon?: number; setsLost?: number; setDiff?: number; gamesWon?: number; gamesLost?: number; gameDiff?: number;`.
- `AllTimeLeaderboardEntry`: add `draws: number;` and optional `setsWon?: number; setsLost?: number; setDiff?: number; gamesWon?: number; gamesLost?: number; gameDiff?: number;`.

#### Security & Validation Bounds (`src/shared/validation.ts`, audited in `ZAY-69`)
- **Sport / Scoring Cross-Field Invariants:**
  - `sport === 'badminton'` ⇒ `scoringMode` MUST be `'badminton_rally'`.
  - `sport === 'padel'` ⇒ `scoringMode` MUST be `'padel_social'` or `'padel_tournament'`.
  - `scheduleMode === 'mexicano'` ⇒ `format` MUST be `'doubles'`, `perCourtQueue` MUST be `false` (reject `singles` or `perCourtQueue: true` with `400 VALIDATION_ERROR`).
- **Strict JSON Payload Caps & Prototype-Pollution Defense:**
  - `scoring_config_json` serialized size `<= 512` bytes; parsed via explicit key allowlist only (never `Object.assign` raw user objects; reject `__proto__`, `constructor`, `prototype`).
  - `score_detail_json` serialized size `<= 8192` bytes; `sets.length` in `1..3`; `pointHistory.length <= 300`; every `pointHistory[i]` strictly `'A' | 'B'`.
  - Tiebreak point bounds: integers `0..99`.
  - Query parameters `sport` strictly `'badminton' | 'padel' | 'all'`; any other value returns `400 VALIDATION_ERROR`.

### 14.5 Tournament Padel Scoring State Machine (`src/shared/scoring/padel-tourney.ts`)

Pure, deterministic TypeScript module with zero I/O so Frontend live-court UI and Backend validation compute identical outcomes.

#### State Transition Diagram

```mermaid
stateDiagram-v2
    [*] --> RegularGame: Start Set (0-0)

    state RegularGame {
        [*] --> Points: 0 -> 15 -> 30 -> 40
        Points --> Deuce: Both reach 40 (3-3)
        Deuce --> GameWon: golden_point (next point wins)
        Deuce --> Advantage: advantage rule (AD-40 / 40-AD)
        Advantage --> Deuce: Trailing team scores
        Advantage --> GameWon: Leading team scores
        Points --> GameWon: 40-0 / 40-15 / 40-30 + point
    }

    GameWon --> SetCheck: Increment set gamesA or gamesB
    SetCheck --> RegularGame: Set not decided & not tied at tiebreak threshold
    SetCheck --> Tiebreak7: 6-6 (one_set/best_of_3) or 4-4 (short_set)

    state Tiebreak7 {
        [*] --> TBPoints: First to >= 7, win by 2
        TBPoints --> SetWon: Winner takes set (7-6 or 5-4)
    }

    SetCheck --> SetWon: >= targetGames (6 or 4) AND lead >= 2
    SetWon --> MatchComplete: Reached setsToWin (1 or 2)
    SetWon --> SuperTiebreak10: best_of_3 tied 1-1 AND superTiebreakSet3=true
    SetWon --> RegularGame: best_of_3 next regular set

    state SuperTiebreak10 {
        [*] --> STBPoints: First to >= 10, win by 2
        STBPoints --> MatchComplete: Set 3 recorded (1-0 game, exact TB pts)
    }

    MatchComplete --> [*]
```

#### Exported Pure Functions
1. `createInitialTournamentScore(config: PadelTournamentConfig): TournamentScoreDetail`
   - Initializes Set 1 (`gamesA: 0, gamesB: 0, isComplete: false`) and `currentGame` (`0-0`, `isTiebreak: false`), `entryMode: 'live'`, `pointHistory: []`.
2. `applyPoint(state: TournamentScoreDetail, config: PadelTournamentConfig, side: 'A' | 'B'): TournamentScoreDetail`
   - No-op (throws `AppError(400, 'VALIDATION_ERROR')` on backend, disabled in UI) if `state.isComplete === true` or `(state.pointHistory?.length ?? 0) >= 300`.
   - Advances regular game (`0 -> 15 -> 30 -> 40`, applying `golden_point` or `advantage` at `3-3`), 7-point Tiebreak (`>= 7` and `diff >= 2`), or 10-point Super Tiebreak (`>= 10` and `diff >= 2`).
   - Appends `side` to `pointHistory`.
   - When a set finishes: marks `set.isComplete = true`, `set.winner = 'A' | 'B'`. If sets won reaches `setsToWin` (`1` for `one_set`/`short_set`, `2` for `best_of_3`), sets `isComplete = true`, `winner`, `currentGame = null`.
   - For Set 3 Super Tiebreak (`superTiebreakSet3 === true`): stores `gamesA: winner === 'A' ? 1 : 0`, `gamesB: winner === 'B' ? 1 : 0`, `tiebreakA`, `tiebreakB`, `isSuperTiebreak: true` (official FIP/ATP convention: Super Tiebreak counts as **1 set** and **1 game** for Game Diff, while displaying exact tiebreak score e.g. `10-7`).
3. `undoPoint(state: TournamentScoreDetail, config: PadelTournamentConfig): TournamentScoreDetail`
   - Replays `pointHistory.slice(0, -1)` from `createInitialTournamentScore(config)`. Replaying guarantees 100% deterministic rollback across game, tiebreak, and set boundaries without inverse-state edge bugs.
4. `parseQuickSetScores(sets: QuickSetInput[], config: PadelTournamentConfig): TournamentScoreDetail`
   - Validates quick-entry final set scores against `config`:
     - `one_set`: exactly 1 set; valid regular scores `6-0..6-4`, `7-5`, or tiebreak `7-6` (with valid optional `tiebreakA`/`tiebreakB` if provided, winning side `>= 7` & `diff >= 2`).
     - `short_set`: exactly 1 set; valid regular scores `4-0..4-2`, `5-3`, or tiebreak `5-4` (optional 7-pt tiebreak scores).
     - `best_of_3`: 2 sets (`2-0`) or 3 sets (`2-1`). Sets 1–2 follow `one_set` rules; Set 3 (required iff 1-1 after Set 2, forbidden if 2-0) follows either Super Tiebreak (`tiebreakA`/`tiebreakB` with winner `>= 10` & `diff >= 2`, normalized to `gamesA/B = 1/0` or `0/1`) when `superTiebreakSet3 === true`, or standard `one_set` rules when `false`.
   - Returns `TournamentScoreDetail` with `entryMode: 'quick'`, `currentGame: null`, `isComplete: true`, `winner`.
5. `validateTournamentScoreDetail(raw: unknown, config: PadelTournamentConfig): TournamentScoreDetail`
   - Backend trust boundary: if `entryMode === 'live'`, **replays `pointHistory` server-side** via `applyPoint` and verifies the resulting state matches (or replaces derived fields with) the canonical state, preventing forged/impossible live scores. If `entryMode === 'quick'`, validates every set through `parseQuickSetScores`.
6. `computeMatchOutcome(detail: TournamentScoreDetail, config: PadelTournamentConfig)`
   - Returns `{ isComplete, winner, summaryScoreA, summaryScoreB, setsA, setsB, gamesA, gamesB }`:
     - `one_set` / `short_set`: `summaryScoreA = sets[0].gamesA`, `summaryScoreB = sets[0].gamesB`.
     - `best_of_3`: `summaryScoreA = setsA` (`0..2`), `summaryScoreB = setsB` (`0..2`).

### 14.6 Mexicano Matchmaking Specification (`src/shared/matchmaking/engine.ts`)

Mexicano (`scheduleMode === 'mexicano'`) is a **dynamic, standings-driven Doubles (`2v2`)** mode available for both Padel and Badminton (first-class for Padel):

- **Generation Semantics:** Always generates **1 round at a time** via `POST /api/sessions/:id/rounds/next` (never pre-generated like `full_schedule`), because Round `N` pairings depend on live standings after Rounds `1..N-1`.
- **Round 1 (`priorRounds.length === 0`):** Delegates to existing balanced/random draw (`generateNextRound`) honoring `skillBalancing`, `genderRule`, `fairBenchRotation`, and deterministic PRNG (`hashSeed(sessionId, 1, reshuffleNonce)`).
- **Round 2+ Algorithm (`generateMexicanoRound`):**
  1. **Active Pool & Court Count:** Filter `players` to `status === 'active'` (excludes `resting` and `left`). Compute `activeCourts = Math.min(config.courtCount, Math.floor(active.length / 4))`; if `activeCourts === 0`, throw `400 INSUFFICIENT_PLAYERS`. `courtSlots = activeCourts * 4`.
  2. **Step 1 — Fair Bench Rotation First (when `active.length > courtSlots`):**
     - Reuse existing `buildHistory` metrics so benched players and late joiners (`consecutiveSitOuts = 1`) are protected from sitting out twice in a row.
     - Rank active players for court eligibility by:
       1. `consecutiveSitOuts` DESC (if `fairBenchRotation` is enabled)
       2. `effectiveGames = actualGamesPlayed + joinPlayOffset` ASC
       3. Deterministic seeded PRNG tiebreaker (`hashSeed(sessionId, roundNumber, reshuffleNonce)`)
     - Take the first `courtSlots` players as `courtPool`; remaining active players go to `bench`.
  3. **Step 2 — Sort `courtPool` by Live Session Standings:**
     - Build live standings map from all `completed` matches in `priorRounds` (players with 0 completed matches start at `0` for all stats):
       - **Points-based (`padel_social` / `badminton_rally`):** `pointsFor (americanoPoints)` DESC → `pointDiff` DESC → `wins` DESC → `draws` DESC → `skillLevel` DESC → seeded tiebreaker (when `reshuffleNonce > 0`) → `id` ASC.
       - **Tournament Padel (`padel_tournament`):** `wins` DESC → `setDiff` DESC → `gameDiff` DESC → `gamesWon` DESC → `skillLevel` DESC → seeded tiebreaker (when `reshuffleNonce > 0`) → `id` ASC.
  4. **Step 3 — Slice into Courts & Pair (`#1+#4 vs #2+#3`):**
     - Partition sorted `courtPool` into groups of 4: Court 1 = `[p0, p1, p2, p3]`, Court 2 = `[p4, p5, p6, p7]`, etc.
     - **Default Pairing:** `teamA = [p0, p3]`, `teamB = [p1, p2]` (`#1 + #4 vs #2 + #3`). This is the canonical balanced Mexicano pairing (rank sums `1+4 = 5` vs `2+3 = 5`), keeping every court competitive without snowballing `#1+#2`.
     - **Consecutive-Partner Anti-Repeat Swap (`avoidRepeats === true`):** If `lastRoundPartners` contains `pairKey(p0, p3)` OR `pairKey(p1, p2)`, check alternate balanced pairing `#1 + #3 vs #2 + #4` (`teamA = [p0, p2]`, `teamB = [p1, p3]`). If the alternate has fewer consecutive partner repeats (ideally 0), select it.
     - **Pre-Start Reshuffle (`reshuffleNonce > 0`):** Re-rolls equal-standing tiebreaks in Step 1/Step 2 and flips odd `reshuffleNonce` courts between `#1+#4 vs #2+#3` and `#1+#3 vs #2+#4` so Host reshuffles always produce a meaningful variation while preserving skill-tier courts.
- **Edge Cases:**
  - **Unscored matches before generating next round:** Allowed (consistent with Round-by-Round); unscored matches simply contribute `0` to live standings until scored.
  - **Dropouts (`left`) / Resting (`resting`):** Excluded before Step 1; historical points stay on the leaderboard.
  - **Late joiners:** Guaranteed a court slot on arrival round via `consecutiveSitOuts = 1`, seeded into the sorted court pool at `0` points (sorted by `skillLevel DESC` among `0`-point players).

### 14.7 Standings, Draws & Tiebreaker Rules (`StatsRepository`)

| Session Type | Primary Sort | Tiebreaker 2 | Tiebreaker 3 | Tiebreaker 4 | Final Deterministic |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `americano` / `mexicano` (Points: `padel_social`, `badminton_rally`) | `americanoPoints` (`pointsFor`) DESC | `pointDiff` DESC | `wins` DESC | `draws` DESC | `displayName` ASC |
| `padel_social` (`round_by_round` / `full_schedule` / `per_court_queue`) | `wins` DESC | `draws` DESC | `pointDiff` DESC | `pointsFor` DESC | `displayName` ASC |
| `padel_tournament` (any `scheduleMode`) | `wins` DESC | `setDiff` DESC | `gameDiff` DESC | `gamesWon` DESC | `displayName` ASC |
| `badminton_rally` (`round_by_round` / `full_schedule` / `per_court_queue`) | `wins` DESC | `pointDiff` DESC | `pointsFor` DESC | — | `displayName` ASC |

- **Draws (`team_a_score === team_b_score`):** Counted in `draws` (`CASE WHEN m.team_a_score = m.team_b_score THEN 1 ELSE 0 END`), never increment `wins` or `losses`. `winPct` remains `Math.round((wins / games) * 100)` (or `0` when `games === 0`).
- **All-Time Leaderboard (`GET /api/stats/leaderboard`):** When `sport === 'padel'`, aggregates `draws`, `setsWon`, `setsLost`, `setDiff`, `gamesWon`, `gamesLost`, `gameDiff` across completed Padel matches (parsing `score_detail_json` for `padel_tournament` matches; `0` set/game deltas for `padel_social`).

### 14.8 Updated HTTP API Contracts

All endpoints preserve existing `hostGuard` boundaries and public read-only guarantees:

| Method | Path | Access | Changes for Multi-Sport |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/clubs` | **Host** | Accepts optional `defaultSport?: 'badminton' \| 'padel'` (default `'badminton'`). Returns `ClubDto` with `defaultSport`. |
| `PATCH` | `/api/clubs/:clubId` | **Host** | Accepts optional `defaultSport?: 'badminton' \| 'padel'`. |
| `POST` | `/api/sessions` | **Host** | Accepts optional `sport` (defaults to `club.defaultSport` if `clubId` set, else `'badminton'`), `scoringMode` (defaults from `SportConfig`), `scoringConfig` (merged with sport defaults), and `scheduleMode: 'mexicano'`. Validates cross-field invariants (`400 VALIDATION_ERROR`). |
| `PATCH` | `/api/matches/:matchId/score` | **Host** | Polymorphic by `session.scoringMode`:<br/>• `badminton_rally`: `{ teamAScore, teamBScore, allowAmericanoOverride? }` (existing behavior; ties allowed if `mexicano`).<br/>• `padel_social`: `{ teamAScore, teamBScore, allowAmericanoOverride? }` — enforces sum `=== targetScore` in `americano`/`mexicano` (unless override), **allows draws** when `scoringConfig.allowDraws === true`.<br/>• `padel_tournament`: accepts `{ scoreDetail: TournamentScoreDetail }` (live point-by-point, supports in-progress saves where `isComplete === false` keeping `match.status = 'pending'`) **OR** `{ quickSets: QuickSetInput[] }` (final set entry, sets `match.status = 'completed'`). Server validates & derives canonical `teamAScore`, `teamBScore`, `scoreDetail`, `roundStatus`, and `leaderboard`. |
| `GET` | `/api/sessions` | **Public** | Adds optional query param `sport=badminton\|padel\|all` (default `'all'`). Filters `sessions.sport = ?` when not `'all'`. |
| `GET` | `/api/stats/leaderboard` | **Public** | Adds optional query param `sport=badminton\|padel\|all` (default `'all'`). Returns `{ sport, format, clubId, leaderboard }`. |

#### Example Payloads

**1. Create Tournament Padel Session (`POST /api/sessions`):**
```json
{
  "clubId": "club_padel_01",
  "title": "Friday Night Padel Tourney",
  "sport": "padel",
  "format": "doubles",
  "scheduleMode": "mexicano",
  "scoringMode": "padel_tournament",
  "scoringConfig": {
    "matchFormat": "one_set",
    "deuceRule": "golden_point",
    "superTiebreakSet3": true
  },
  "courtCount": 2,
  "players": [
    { "playerId": "p1" }, { "playerId": "p2" },
    { "playerId": "p3" }, { "playerId": "p4" },
    { "playerId": "p5" }, { "playerId": "p6" },
    { "playerId": "p7" }, { "playerId": "p8" }
  ]
}
```

**2. Quick Set Entry (`PATCH /api/matches/:matchId/score` on `padel_tournament`):**
```json
{
  "quickSets": [
    { "gamesA": 6, "gamesB": 4 },
    { "gamesA": 3, "gamesB": 6 },
    { "gamesA": 1, "gamesB": 0, "tiebreakA": 10, "tiebreakB": 7, "isSuperTiebreak": true }
  ]
}
```

**3. Live Point-by-Point Update (`PATCH /api/matches/:matchId/score` on `padel_tournament`):**
```json
{
  "scoreDetail": {
    "version": 1,
    "entryMode": "live",
    "sets": [
      {
        "setNumber": 1,
        "gamesA": 3,
        "gamesB": 2,
        "tiebreakA": null,
        "tiebreakB": null,
        "isSuperTiebreak": false,
        "isComplete": false,
        "winner": null
      }
    ],
    "currentGame": {
      "isTiebreak": false,
      "isSuperTiebreak": false,
      "pointsA": 3,
      "pointsB": 2,
      "displayA": "40",
      "displayB": "30"
    },
    "isComplete": false,
    "winner": null,
    "pointHistory": ["A", "B", "A", "B", "A"]
  }
}
```

### 14.9 Backup v1 Export & Import Backward Compatibility
- **Auth & Privacy:** `GET /api/backup/export` and `POST /api/backup/import` stay strictly gated by `deps.hostGuard` + `Cache-Control: no-store`.
- **Envelope (`schemaVersion: 1`):**
  - Export sets `app: 'courtmatch'`.
  - Import (`validateBackupEnvelope`) accepts **both** `app: 'badminton-random-match'` and `app: 'courtmatch'` so every historical backup file imports cleanly.
- **Optional Fields with Safe Defaults on Import:**
  - `BackupClubRow`: `default_sport?: Sport` → defaults to `'badminton'`.
  - `BackupSessionRow`:
    - `sport?: Sport` → defaults to `'badminton'`.
    - `is_mexicano?: 0 | 1` → defaults to `0` (also if an imported row has `schedule_mode: 'mexicano'`, normalize to `schedule_mode = 'americano'` + `is_mexicano = 1`).
    - `scoring_mode?: ScoringMode` → defaults to `'badminton_rally'`.
    - `scoring_config_json?: string` → defaults to `'{}'`; validated via `validateScoringConfig`.
  - `BackupMatchRow`:
    - `score_detail_json?: string | null` → defaults to `null`; if non-null, validated against the parent session's `scoring_mode` / `scoring_config_json` before mutating the DB (`400 BACKUP_INVALID` on malformed JSON or oversized payload).

### 14.10 Share Activity Recap (`src/shared/recap/`) Multi-Sport Adaptation
- Zero backend changes required; `computePlayerSessionRecap(snapshot, sessionPlayerId)` reads `snapshot.session.sport`, `scoringMode`, and `match.scoreDetail`:
  - Renders sport-aware header pill (`Badminton` vs `Padel`) and **CourtMatch** brand watermark.
  - Displays `draws` cleanly when `draws > 0` (e.g., `3W–1D–1L`).
  - For `padel_tournament`, `clutchestWin` recognizes tiebreak sets (`7-6` / `5-4`) or 2-game set margins (`7-5`, `6-4`), and match form chips display compact set scores (`6-4` or `2-1`).
  - Export filename slug updates to `courtmatch-recap-<player-slug>-<style>-<background>.png`.




