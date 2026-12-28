CREATE TABLE IF NOT EXISTS pionex_state (
  id integer PRIMARY KEY CHECK (id = 1),
  document jsonb NOT NULL
);
INSERT INTO pionex_state (id, document) VALUES
  (1, '{"orders":[],"paper":{},"previews":{},"liquidity":{}}') ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS pionex_order_keys (
  id text PRIMARY KEY,
  owner_uid text NOT NULL,
  mode text NOT NULL CHECK (mode IN ('PAPER', 'LIVE')),
  idempotency_key text NOT NULL,
  client_order_id text NOT NULL UNIQUE,
  UNIQUE (owner_uid, mode, idempotency_key)
);
CREATE TABLE IF NOT EXISTS pionex_audit (
  sequence bigserial PRIMARY KEY,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  event jsonb NOT NULL
);
