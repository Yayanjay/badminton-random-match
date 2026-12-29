# CourtMatch — Multi-Court Badminton Umpire & Live Scoreboard Architecture Specification

**Status:** Draft for Team Review & Linear Ticket Scoping  
**Scope:** Badminton (`sport = 'badminton'`, `scoringMode = 'badminton_rally'`), Doubles (2v2) & Singles (1v1), Multi-Court (1–6 courts)  
**Auth Model:** Option A — 1 Ephemeral Umpire PIN per Active Session, Cookie-Scoped to `(sessionId, courtNumber, pinVersion)`  
**Deployment Parity:** Cloudflare Workers + D1 & Self-Hosted Node 22 Docker + SQLite 3 (WAL)

---

## 1. Overview & Goals

Enable courtside, landscape full-screen **Tap-to-Score** umpiring and live **Spectator Scoreboard** displays for 1 to 6 simultaneous Badminton courts without granting umpires full `HOST_PIN` privileges.

### Core Capabilities (v1 Badminton)
1. **Multi-Court Independent Operation:** Court 1 Umpire drives Court 1 Scoreboard, Court 2 Umpire drives Court 2 Scoreboard, up to Court 6, while all completed scores automatically flow into the main session leaderboard and shareable `/leaderboard/session/:sessionId` view.
2. **Event-Sourced Tap, Undo & BWF Service Rotation:** Every point tap appends to an ordered rally log (`rallyHistory`). Server and client run the same deterministic replay engine (`badminton-live.ts`) to compute live scores, shuttlecock server indicator, and right/left court box positions—guaranteeing exact, unlimited Undo with zero state drift.
3. **Least-Privilege Umpire PIN (Option A):** Host enables a 4–6 digit temporary Umpire PIN for an active session. An umpire unlocks with that PIN and selects (or opens via court link) their court number; the resulting `HttpOnly` cookie is strictly scoped to that single `(sessionId, courtNumber)` and cannot touch other courts, schedules, players, payment accounts, or backups.
4. **Zero-WebSocket Lightweight Sync:** Public courtside scoreboard displays (`/scoreboard/:sessionId/court/:courtNumber`) poll every 1.5–2 seconds using weak `ETag` (`304 Not Modified`), keeping D1 read costs minimal and maintaining 100% parity with Docker + SQLite.

### Out of Scope for v1 (Deferred to v1.1+)
- Padel tap-to-score full-screen scoreboard (Badminton first; architecture reuses `score_detail_json` so Padel can plug in later).
- Best-of-3 multi-set Badminton scoring (v1 follows the session's single-game `targetScore`, e.g., 15 / 21 / 30, including standard win-by-2 cap at 30 or Americano/Mexicano total-point mode).
- WebSockets / Cloudflare Durable Objects.

---

## 2. System Architecture Topology

```mermaid
flowchart LR
    Host["Host Device (brm_host cookie)"] -->|"1. Enable/Rotate Umpire PIN"| API["Hono API (Workers / Node 22)"]
    Host -->|"Manage Session & Fallback Scoring"| API

    subgraph Court1["Court 1 (Independent)"]
        U1["Umpire 1 (/umpire/:sid/court/1)\nbrm_umpire: sid + court=1"]
        S1["Scoreboard 1 (/scoreboard/:sid/court/1)\nPublic Read-Only"]
    end

    subgraph Court2["Court 2 (Independent)"]
        U2["Umpire 2 (/umpire/:sid/court/2)\nbrm_umpire: sid + court=2"]
        S2["Scoreboard 2 (/scoreboard/:sid/court/2)\nPublic Read-Only"]
    end

    U1 -->|"PATCH live-score / POST finish-live"| API
    U2 -->|"PATCH live-score / POST finish-live"| API
    API -->|"1.5-2s ETag Poll (304/200)"| S1
    API -->|"1.5-2s ETag Poll (304/200)"| S2

    API --> DB[("D1 / SQLite WAL\nsessions + matches.score_detail_json")]
    API --> LB["Live Session Leaderboard\n/leaderboard/session/:sid"]
```

---

## 3. Database Schema (Migration `0005_umpire_scoreboard.sql`)

**100% Additive & Backward-Compatible.** No table rebuilds, no dropped columns, and no edits to existing `CHECK` constraints (safe on both Cloudflare D1 and SQLite WAL).

```sql
-- 0005_umpire_scoreboard.sql
-- Adds session-scoped Umpire PIN support (Option A: 1 PIN per active session).

ALTER TABLE sessions
  ADD COLUMN umpire_pin_hash TEXT;

ALTER TABLE sessions
  ADD COLUMN umpire_pin_salt TEXT;

ALTER TABLE sessions
  ADD COLUMN umpire_pin_version INTEGER NOT NULL DEFAULT 0
  CHECK (umpire_pin_version >= 0);
```

### Key Schema Decisions
- **Why no change to `matches`?** `matches.score_detail_json` already exists from `0004_multi_sport_padel.sql`. While a match is being umpired live, `matches.status` remains `'pending'` (preserving the existing `CHECK (status IN ('pending', 'completed'))` constraint without rebuilding the `matches` table), `team_a_score` / `team_b_score` store the current live points, and `score_detail_json` stores the canonical `BadmintonLiveScoreDetail` JSON payload.
- **Stateless Revocation via `umpire_pin_version`:** Each time the Host generates, rotates, or revokes the Umpire PIN, `umpire_pin_version` increments by 1 (and `umpire_pin_hash` / `umpire_pin_salt` are set to `NULL` on revoke). Every `brm_umpire` cookie embeds `pv` (`pinVersion`), so any rotation, revocation, or `End Session` (`sessions.status = 'completed'`) immediately invalidates all previously issued umpire cookies.
- **Backup Privacy:** `umpire_pin_hash`, `umpire_pin_salt`, and `umpire_pin_version` are **never exported** in `/api/backup/export` (ephemeral session credentials).

### Entity Relationship Diagram

```mermaid
erDiagram
    SESSIONS ||--o{ ROUNDS : contains
    ROUNDS ||--o{ MATCHES : schedules
    SESSIONS {
        text id PK
        text status "active | completed"
        text sport "badminton | padel"
        text format "doubles | singles"
        integer court_count "1..6"
        integer target_score "1..99"
        text umpire_pin_hash "nullable SHA-256 hex"
        text umpire_pin_salt "nullable 16B base64url"
        integer umpire_pin_version "default 0, increments on rotate/revoke"
    }
    MATCHES {
        text id PK
        text round_id FK
        integer court_number "1..6"
        text team_a_p1_id FK
        text team_a_p2_id FK
        text team_b_p1_id FK
        text team_b_p2_id FK
        integer team_a_score "live or final score"
        integer team_b_score "live or final score"
        text status "pending (live) | completed"
        text score_detail_json "BadmintonLiveScoreDetail JSON"
    }
```

---

## 4. Shared Scoring Engine (`src/shared/scoring/badminton-live.ts`)

Both Frontend (instant optimistic rendering) and Backend (authoritative replay & validation) execute the exact same pure TypeScript module.

### Payload Contract (`BadmintonLiveScoreDetail`)
```ts
export interface BadmintonLiveScoreDetail {
  version: 1;
  kind: 'badminton_live';
  /** Player IDs ordered as [rightServiceBox, leftServiceBox] (singles: [p1]) */
  initialTeamA: [string] | [string, string];
  initialTeamB: [string] | [string, string];
  /** Team holding service at 0-0 */
  initialServerTeam: 'A' | 'B';
  /** false = Team A on left screen half; true = Team A on right screen half */
  sidesSwapped: boolean;
  /** Ordered sequence of rally winners; Tap appends, Undo pops */
  rallyHistory: Array<'A' | 'B'>;
  /** Optional match timer timestamps (ms epoch) */
  startedAtMs: number | null;
  endedAtMs: number | null;
  /** Monotonic optimistic-concurrency revision (starts at 0, +1 per saved write) */
  revision: number;
}
```

### Deterministic BWF Service & Court-Side Replay Rules
Given `detail: BadmintonLiveScoreDetail` and match context (`format`, `targetScore`, `scheduleMode`):

1. **Initialization (0–0):**
   - `scoreA = 0`, `scoreB = 0`, `servingTeam = initialServerTeam`.
   - `teamA = { right: initialTeamA[0], left: initialTeamA[1] ?? null }`.
   - `teamB = { right: initialTeamB[0], left: initialTeamB[1] ?? null }`.
2. **For each `winner` in `rallyHistory`:**
   - Increment `scoreA` (if `'A'`) or `scoreB` (if `'B'`).
   - **Doubles (`format === 'doubles'`):**
     - If `winner === servingTeam`: **serving team swaps `right` ↔ `left`** (same server moves to the opposite service box, matching the new even/odd score).
     - If `winner !== servingTeam` (side-out): **neither team swaps positions**; `servingTeam` becomes `winner`.
   - **Singles (`format === 'singles'`):**
     - `servingTeam` becomes `winner`. Both players occupy `right` box when `servingScore % 2 === 0`, or `left` box when `servingScore % 2 === 1`.
3. **Derived UI State (`BadmintonLiveState`):**
   - `serviceCourt`: `servingScore % 2 === 0 ? 'right' : 'left'`.
   - `serverPlayerId`: player of `servingTeam` in `serviceCourt`.
   - `receiverPlayerId`: player of opposing team in `serviceCourt`.
   - `leftTeam`: `sidesSwapped ? 'B' : 'A'`, `rightTeam`: `sidesSwapped ? 'A' : 'B'`.
   - `isTargetReached`:
     - For `americano` / `mexicano`: `scoreA + scoreB >= targetScore`.
     - For standard `round_by_round` / `full_schedule`: `(max(scoreA, scoreB) >= targetScore && Math.abs(scoreA - scoreB) >= 2)` OR `max(scoreA, scoreB) >= Math.min(99, targetScore === 21 ? 30 : targetScore)` (advisory prompt to tap **Finish Match**; Umpire retains full control to Undo if last tap was a mistake).
4. **Manual Adjustments:**
   - **Pre-serve Pair Swap (`↑↓`):** Allowed when `rallyHistory.length === 0` (swaps `initialTeamA[0] ↔ [1]` or `initialTeamB[0] ↔ [1]`) or mid-match only via explicit toggle? **Rule:** `↑↓` on Team A / Team B swaps that team's `initialTeam` order (when at 0–0) so Umpire can set who starts on the right/serving box; at 0–0 Umpire can also toggle `initialServerTeam` (`A ↔ B`).
   - **Swap Court Sides (`↔`):** Toggles `sidesSwapped` at any time (e.g., interval at 11 points or orientation preference); does not alter scores or server.
   - **Validation Bounds:** `rallyHistory.length <= 120`, all player IDs in `initialTeamA` / `initialTeamB` must exactly match the match's assigned `teamA` / `teamB` player IDs (anti-tamper).

---

## 5. Authentication & Security Model (`brm_umpire`)

### Cookie & Key Separation
- **Cookie Name:** `brm_umpire` (separate from `brm_host`).
- **Attributes:** `HttpOnly; SameSite=Lax; Path=/; Max-Age=28800` (8 hours) + `Secure` on HTTPS.
- **HMAC Domain Separation:** Signed with `SHA-256('brm-umpire-cookie-v1:' + (sessionSecret || hostPin))` so a `brm_umpire` cookie can **never** validate as `brm_host` and vice versa.
- **Payload:** `{ v: 1, role: 'umpire', sid: string, court: number, pv: number, exp: number, nonce: string }`.
- **PIN Storage:** `umpire_pin_hash = hex(SHA-256(umpire_pin_salt + ':' + pin))` verified in constant time (`constantTimeEqual`). Minimum 4 digits, maximum 6 digits (`^\d{4,6}$`).
- **Rate Limiting:** `POST /api/sessions/:id/umpire/unlock` enforces `SlidingWindowRateLimiter` (5 failed attempts / 15 min per `clientIp + ':' + sessionId`), returning `429 RATE_LIMITED` + `Retry-After`.

### Role Access Matrix

| Endpoint / Action | Public (No Cookie) | Umpire (`brm_umpire`, Court `k`) | Host (`brm_host`) |
|---|---|---|---|
| `GET /api/sessions/:id/courts/:k/scoreboard` | Allowed (ETag) | Allowed (ETag) | Allowed (ETag) |
| `PATCH /api/matches/:matchId/live-score` (Court `k`, active session) | `401` | Allowed | Allowed |
| `PATCH /api/matches/:matchId/live-score` (Court `j ≠ k` or other session) | `401` | `403 FORBIDDEN` | Allowed |
| `POST /api/matches/:matchId/finish-live` (Court `k`, active session) | `401` | Allowed | Allowed |
| `POST /api/sessions/:id/umpire-pin` (enable/rotate/revoke) | `401` | `401 / 403` | Allowed |
| Reshuffle, swap players, end session, expenses, payment accounts, backup | `401` | `401 / 403` | Allowed |

---

## 6. REST API Contracts

All auth & mutation endpoints send `Cache-Control: no-store`.

### 6.1 Host Manages Session Umpire PIN
- **`POST /api/sessions/:id/umpire-pin`** *(Host Guard)*
  - Request: `{ "enabled": true, "pin": "4821" }` (if `pin` omitted when `enabled: true`, server generates a cryptographically random 4-digit PIN via `crypto.getRandomValues`; if `enabled: false`, revokes PIN).
  - Response `200`:
    ```json
    {
      "enabled": true,
      "pin": "4821",
      "pinVersion": 1
    }
    ```
    *(Plaintext `pin` is only returned in this Host-authenticated response and never stored in plaintext or exposed in public GETs.)*

### 6.2 Umpire Unlock & Lock
- **`POST /api/sessions/:id/umpire/unlock`** *(Public, Rate-Limited)*
  - Request: `{ "pin": "4821", "courtNumber": 1 }`
  - Validations: Session exists, `session.status === 'active'`, `session.sport === 'badminton'`, `umpire_pin_hash` is set, `1 <= courtNumber <= session.courtCount`, constant-time PIN match.
  - Response `200` + `Set-Cookie: brm_umpire=...`:
    ```json
    {
      "isUmpire": true,
      "sessionId": "uuid",
      "courtNumber": 1,
      "pinVersion": 1
    }
    ```
  - Error codes: `400 VALIDATION_ERROR`, `401 INVALID_PIN`, `404 NOT_FOUND`, `409 SESSION_NOT_ACTIVE`, `429 RATE_LIMITED`.

- **`POST /api/sessions/:id/umpire/lock`**
  - Clears `brm_umpire` cookie (`Max-Age=0`), returns `200 { "isUmpire": false }`.

### 6.3 Courtside Scoreboard Feed (Public + ETag)
- **`GET /api/sessions/:id/courts/:courtNumber/scoreboard`** *(Public, Weak ETag)*
  - Picks the active `pending` match on `courtNumber` from the current active round (or the latest `completed` match on that court if waiting for the next match).
  - Response `200` (or `304 Not Modified` on `If-None-Match` hit):
    ```json
    {
      "session": {
        "id": "uuid",
        "title": "Dpro Badminton",
        "status": "active",
        "sport": "badminton",
        "format": "doubles",
        "scheduleMode": "round_by_round",
        "courtCount": 2,
        "targetScore": 21,
        "umpireEnabled": true
      },
      "auth": {
        "isHost": false,
        "isUmpireForCourt": true
      },
      "courtNumber": 1,
      "match": {
        "id": "match-uuid",
        "roundId": "round-uuid",
        "roundNumber": 2,
        "status": "pending",
        "teamA": [{ "id": "sp1", "displayName": "Andi" }, { "id": "sp2", "displayName": "Budi" }],
        "teamB": [{ "id": "sp3", "displayName": "Citra" }, { "id": "sp4", "displayName": "Dina" }],
        "teamAScore": 11,
        "teamBScore": 9,
        "scoreDetail": { "version": 1, "kind": "badminton_live", "...": "..." },
        "liveState": {
          "scoreA": 11,
          "scoreB": 9,
          "servingTeam": "A",
          "serviceCourt": "left",
          "serverPlayerId": "sp2",
          "receiverPlayerId": "sp4",
          "teamAPositions": { "right": "sp1", "left": "sp2" },
          "teamBPositions": { "right": "sp3", "left": "sp4" },
          "leftTeam": "A",
          "rightTeam": "B",
          "isTargetReached": false
        }
      }
    }
    ```

### 6.4 Live Score Tap / Undo / Swap
- **`PATCH /api/matches/:matchId/live-score`** *(Host OR Court-Scoped Umpire)*
  - Request: `{ "detail": BadmintonLiveScoreDetail, "expectedRevision": 14 }`
  - Validations:
    - Match exists, belongs to an active Badminton session, and `match.status === 'pending'`.
    - If caller is Umpire (not Host): `cookie.sid === match.sessionId`, `cookie.court === match.courtNumber`, `cookie.pv === session.umpirePinVersion`.
    - If `expectedRevision` is provided and mismatches current `detail.revision`: returns `409 REVISION_CONFLICT` with current server `match` & `liveState`.
    - Server validates player IDs and replays `rallyHistory` via `replayBadmintonLiveState`.
  - Persistence: Saves `team_a_score`, `team_b_score`, `score_detail_json` (with `revision + 1`), sets `rounds.status = 'in_progress'` if `'pending'`, updates `matches.updated_at` & `sessions.updated_at`.
  - Response `200`: `{ "match": ..., "liveState": ... }`.

### 6.5 Finish Match from Umpire Screen
- **`POST /api/matches/:matchId/finish-live`** *(Host OR Court-Scoped Umpire)*
  - Request: `{ "detail": BadmintonLiveScoreDetail, "allowAmericanoOverride": false }`
  - Replays `detail`, applies the same final-score rules as `PATCH /api/matches/:matchId/score` (no tie in standard Badminton; sum = `targetScore` in Americano/Mexicano unless `allowAmericanoOverride: true`).
  - Marks `matches.status = 'completed'`, updates `rounds.status` (`'completed'` if all sibling matches are completed), recalculates session leaderboard.
  - Response `200`: `{ "match": ..., "roundStatus": ..., "leaderboard": ... }`.

---

## 7. Core Sequence Flow (Tap, Undo, Sync & Finish)

```mermaid
sequenceDiagram
    actor Host
    actor Umpire as Umpire (Court 1)
    participant API as Hono API
    participant DB as D1 / SQLite
    participant TV as Scoreboard TV (Court 1)

    Host->>API: POST /api/sessions/:sid/umpire-pin {enabled: true}
    API->>DB: Store salted hash + umpire_pin_version=1
    API-->>Host: 200 {pin: "4821", pinVersion: 1}

    Umpire->>API: POST /api/sessions/:sid/umpire/unlock {pin: "4821", courtNumber: 1}
    API->>DB: Verify hash & active session
    API-->>Umpire: 200 Set-Cookie: brm_umpire (sid, court=1, pv=1)

    Umpire->>Umpire: Tap Left Half (+1) -> optimistic replay UI
    Umpire->>API: PATCH /api/matches/:mid/live-score {detail, expectedRevision: 0}
    API->>API: Verify brm_umpire scope + replayBadmintonLiveState()
    API->>DB: Update team_a_score, team_b_score, score_detail_json (rev=1)
    API-->>Umpire: 200 {match, liveState}

    TV->>API: GET /api/sessions/:sid/courts/1/scoreboard (If-None-Match)
    API-->>TV: 200 {match, liveState} + new ETag

    Umpire->>Umpire: Tap Undo -> pop last rally + replay
    Umpire->>API: PATCH /api/matches/:mid/live-score {detail, expectedRevision: 1}
    API->>DB: Update scores & score_detail_json (rev=2)
    API-->>Umpire: 200 {match, liveState}

    Umpire->>API: POST /api/matches/:mid/finish-live {detail}
    API->>DB: Mark match completed + update round & leaderboard
    API-->>Umpire: 200 {match, roundStatus, leaderboard}
    TV->>API: GET /api/sessions/:sid/courts/1/scoreboard
    API-->>TV: 200 (Completed banner / auto-loads next match on Court 1)
```

---

## 8. Edge Cases & Concurrency Safeguards

1. **Rapid Double-Tap:** Frontend maintains a single-flight sync queue (`inFlight` + `queuedDetail`) so rapid taps update the screen immediately without dropping rallies or sending overlapping revision numbers.
2. **Host vs. Umpire Simultaneous Edit:** `expectedRevision` returns `409 REVISION_CONFLICT` with the authoritative server payload, allowing the client to smoothly reconcile.
3. **Offline / Weak Wi-Fi at Badminton Hall:** Optimistic state remains usable on the Umpire's phone; a subtle "Syncing / Offline" indicator retries the latest snapshot automatically when connectivity returns.
4. **Match Waiting State (Per-Court Queue / Round-by-Round):** After `finish-live`, if no new match is queued on Court `k` yet, both `/umpire` and `/scoreboard` show the completed score with a "Waiting for next match on Court `k`..." status and automatically switch as soon as the Host generates the next match/round.
5. **Portrait Orientation Guard:** On `/umpire` and `/scoreboard` when `viewportHeight > viewportWidth`, display a clean non-blocking "Rotate to Landscape" prompt (still usable or dismissible if needed, with `>=44px` controls).
6. **Zero Regression on Existing Host Score Entry:** Existing `ScoreEntrySheet.svelte` and `PATCH /api/matches/:matchId/score` remain 100% intact for quick manual score entry by Host.

---

## 9. Proposed Implementation Breakdown & Ownership

| Workstream | Owner | Key Deliverables |
|---|---|---|
| **UI/UX Design Spec** | UI/UX Designer | Landscape full-screen Umpire & Scoreboard layout (Daylight Tournament Court palette, high-contrast left/right tap zones, shuttlecock server indicator, `↑↓` & `↔` controls, Rotate-to-Landscape overlay, Host Umpire PIN modal & court link share sheet). |
| **Backend & Migration** | Backend Architect | `0005_umpire_scoreboard.sql`, `src/shared/scoring/badminton-live.ts`, `brm_umpire` HMAC cookie + rate-limiter, 6 new API endpoints, unit & API integration tests (via `codehop`). |
| **Frontend Routes & Components** | Frontend Developer | `/umpire/:sessionId/court/:courtNumber` & `/scoreboard/:sessionId/court/:courtNumber` routes, single-flight sync queue, Host Umpire PIN setup + per-court quick-launch buttons in `LivePage`, EN/ID i18n parity (via `codehop`). |
| **Security Audit** | Security Specialist | Verify cookie domain separation (`brm_umpire` vs `brm_host`), cross-court/cross-session `403`, PIN rate-limiting & constant-time hash, no PIN leak on public/backup routes, strict CSP & zero `{@html}`. |
| **E2E & Edge QA** | QA Engineer | Multi-court Playwright E2E (Court 1 + Court 2 concurrent scoring, BWF doubles/singles rotation + Undo rollback, cross-court 403, PIN rotation revocation, 360px/landscape viewports) + update `docs/QA_E2E_PLAN.md`. |
