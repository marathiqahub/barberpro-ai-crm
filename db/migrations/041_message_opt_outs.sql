-- Durable channel opt-outs are keyed by shop and destination, not by a consent row.
-- This preserves STOP/unsubscribe requests even when the customer has never opted in.
CREATE TABLE IF NOT EXISTS shop_message_opt_outs (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  shop_id BIGINT NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  channel VARCHAR(12) NOT NULL CHECK (channel IN ('EMAIL','SMS','WHATSAPP')),
  destination VARCHAR(254) NOT NULL,
  destination_normalized VARCHAR(254) NOT NULL,
  source VARCHAR(40) NOT NULL,
  opted_out_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (shop_id, channel, destination_normalized)
);

CREATE INDEX IF NOT EXISTS shop_message_opt_outs_lookup_idx
  ON shop_message_opt_outs (shop_id, channel, destination_normalized);
