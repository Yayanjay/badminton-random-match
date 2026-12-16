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
