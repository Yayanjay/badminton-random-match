-- 0002_per_court_queue.sql
-- Adds optional independent per-court queue mode for 2+ court sessions
ALTER TABLE sessions
  ADD COLUMN per_court_queue INTEGER NOT NULL DEFAULT 0 CHECK (per_court_queue IN (0, 1));
