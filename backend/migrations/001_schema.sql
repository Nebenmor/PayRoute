-- PayRoute Schema Migration
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ── CURRENCIES ───────────────────────────────────────────────
CREATE TABLE currencies (
  code           VARCHAR(3) PRIMARY KEY,
  name           VARCHAR(100) NOT NULL,
  decimal_places INT NOT NULL DEFAULT 2,
  is_active      BOOLEAN NOT NULL DEFAULT TRUE
);

INSERT INTO currencies (code, name) VALUES
  ('NGN', 'Nigerian Naira'),
  ('USD', 'US Dollar'),
  ('GBP', 'British Pound'),
  ('EUR', 'Euro'),
  ('KES', 'Kenyan Shilling'),
  ('GHS', 'Ghanaian Cedi');

-- ── ACCOUNTS ─────────────────────────────────────────────────
CREATE TABLE accounts (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_name   VARCHAR(255) NOT NULL,
  owner_email  VARCHAR(255) NOT NULL UNIQUE,
  account_type VARCHAR(50)  NOT NULL DEFAULT 'business',
  is_active    BOOLEAN NOT NULL DEFAULT TRUE,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- One row per account per currency. Balance stored in minor units
-- (kobo for NGN, cents for USD) to avoid floating-point errors.
CREATE TABLE account_balances (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id    UUID NOT NULL REFERENCES accounts(id),
  currency_code VARCHAR(3)  NOT NULL REFERENCES currencies(code),
  balance       BIGINT NOT NULL DEFAULT 0 CHECK (balance >= 0),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (account_id, currency_code)
);

-- ── FX QUOTES ────────────────────────────────────────────────
CREATE TABLE fx_quotes (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_currency VARCHAR(3) NOT NULL REFERENCES currencies(code),
  dest_currency   VARCHAR(3) NOT NULL REFERENCES currencies(code),
  rate            NUMERIC(20,8) NOT NULL,
  source_amount   BIGINT NOT NULL,
  dest_amount     BIGINT NOT NULL,
  expires_at      TIMESTAMPTZ NOT NULL,
  used_at         TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (source_currency <> dest_currency)
);

-- ── IDEMPOTENCY KEYS ─────────────────────────────────────────
CREATE TABLE idempotency_keys (
  key             VARCHAR(255) PRIMARY KEY,
  response_status INT   NOT NULL,
  response_body   JSONB NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ── TRANSACTIONS ─────────────────────────────────────────────
CREATE TYPE transaction_status AS ENUM (
  'initiated', 'processing', 'completed', 'failed', 'reversed'
);

CREATE TABLE transactions (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reference            VARCHAR(50) NOT NULL UNIQUE,
  idempotency_key      VARCHAR(255) REFERENCES idempotency_keys(key),
  sender_account_id    UUID NOT NULL REFERENCES accounts(id),
  recipient_name       VARCHAR(255) NOT NULL,
  recipient_account_no VARCHAR(100) NOT NULL,
  recipient_country    VARCHAR(2)   NOT NULL,
  recipient_account_id UUID REFERENCES accounts(id),
  source_currency      VARCHAR(3)   NOT NULL REFERENCES currencies(code),
  dest_currency        VARCHAR(3)   NOT NULL REFERENCES currencies(code),
  source_amount        BIGINT NOT NULL CHECK (source_amount > 0),
  dest_amount          BIGINT NOT NULL CHECK (dest_amount > 0),
  fx_rate              NUMERIC(20,8),
  fx_quote_id          UUID REFERENCES fx_quotes(id),
  status               transaction_status NOT NULL DEFAULT 'initiated',
  provider_reference   VARCHAR(255),
  completed_at         TIMESTAMPTZ,
  failed_at            TIMESTAMPTZ,
  reversed_at          TIMESTAMPTZ,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (source_currency <> dest_currency)
);

CREATE INDEX idx_transactions_sender  ON transactions(sender_account_id);
CREATE INDEX idx_transactions_status  ON transactions(status);
CREATE INDEX idx_transactions_created ON transactions(created_at DESC);
CREATE INDEX idx_transactions_provref ON transactions(provider_reference);

-- ── STATUS HISTORY ───────────────────────────────────────────
CREATE TABLE transaction_status_history (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  transaction_id UUID NOT NULL REFERENCES transactions(id),
  from_status    transaction_status,
  to_status      transaction_status NOT NULL,
  reason         TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_history_txn ON transaction_status_history(transaction_id);

-- ── LEDGER ENTRIES ───────────────────────────────────────────
-- Double-entry: every payment produces a paired debit + credit.
-- entry_group ties each pair together for auditability.
CREATE TYPE ledger_entry_type AS ENUM ('debit', 'credit');

CREATE TABLE ledger_entries (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  transaction_id UUID NOT NULL REFERENCES transactions(id),
  account_id     UUID NOT NULL REFERENCES accounts(id),
  currency_code  VARCHAR(3) NOT NULL REFERENCES currencies(code),
  entry_type     ledger_entry_type NOT NULL,
  amount         BIGINT NOT NULL CHECK (amount > 0),
  balance_before BIGINT NOT NULL,
  balance_after  BIGINT NOT NULL,
  description    TEXT NOT NULL,
  entry_group    UUID NOT NULL DEFAULT gen_random_uuid(),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_ledger_txn     ON ledger_entries(transaction_id);
CREATE INDEX idx_ledger_account ON ledger_entries(account_id, created_at DESC);

-- ── WEBHOOK EVENTS ───────────────────────────────────────────
CREATE TYPE webhook_status AS ENUM ('received','processed','failed','ignored');

CREATE TABLE webhook_events (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_event_id VARCHAR(255),
  raw_headers       JSONB NOT NULL,
  raw_body          TEXT  NOT NULL,
  signature_valid   BOOLEAN,
  processing_status webhook_status NOT NULL DEFAULT 'received',
  processing_error  TEXT,
  transaction_id    UUID REFERENCES transactions(id),
  processed_at      TIMESTAMPTZ,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (provider_event_id)
);

CREATE INDEX idx_webhook_txn ON webhook_events(transaction_id);