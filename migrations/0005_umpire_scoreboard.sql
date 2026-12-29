-- 0005_umpire_scoreboard.sql
-- Adds session-scoped Umpire PIN support (Option A: 1 PIN per active session).

ALTER TABLE sessions
  ADD COLUMN umpire_pin_hash TEXT;

ALTER TABLE sessions
  ADD COLUMN umpire_pin_salt TEXT;

ALTER TABLE sessions
  ADD COLUMN umpire_pin_version INTEGER NOT NULL DEFAULT 0
  CHECK (umpire_pin_version >= 0);
