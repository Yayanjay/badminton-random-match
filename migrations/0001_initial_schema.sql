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
