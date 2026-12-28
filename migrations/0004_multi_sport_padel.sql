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
