-- Shop-controlled automation is opt-in. Existing shops retain their current behavior.
ALTER TABLE shop_booking_policies
  ADD COLUMN IF NOT EXISTS no_show_auto_mark_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS no_show_grace_minutes SMALLINT NOT NULL DEFAULT 15;

ALTER TABLE shop_booking_policies
  DROP CONSTRAINT IF EXISTS shop_booking_policies_no_show_grace_check;
ALTER TABLE shop_booking_policies
  ADD CONSTRAINT shop_booking_policies_no_show_grace_check
  CHECK (no_show_grace_minutes BETWEEN 0 AND 240);

ALTER TABLE appointments
  ADD COLUMN IF NOT EXISTS loyalty_discount_paise BIGINT NOT NULL DEFAULT 0
    CHECK (loyalty_discount_paise >= 0),
  ADD COLUMN IF NOT EXISTS loyalty_points_redeemed INTEGER NOT NULL DEFAULT 0
    CHECK (loyalty_points_redeemed >= 0);

ALTER TABLE shop_loyalty_transactions
  ADD COLUMN IF NOT EXISTS payment_id BIGINT REFERENCES payments(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS appointment_id BIGINT REFERENCES appointments(id) ON DELETE SET NULL;

CREATE UNIQUE INDEX IF NOT EXISTS shop_loyalty_transactions_payment_unique_idx
  ON shop_loyalty_transactions(payment_id) WHERE payment_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS shop_loyalty_transactions_redemption_unique_idx
  ON shop_loyalty_transactions(shop_id,reference)
  WHERE transaction_type='REDEEM' AND reference IS NOT NULL;

CREATE TABLE IF NOT EXISTS shop_loyalty_settings (
  shop_id BIGINT PRIMARY KEY REFERENCES shops(id) ON DELETE CASCADE,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  points_per_100_rupees INTEGER NOT NULL DEFAULT 1
    CHECK (points_per_100_rupees BETWEEN 0 AND 10000),
  redeem_paise_per_point INTEGER NOT NULL DEFAULT 100
    CHECK (redeem_paise_per_point BETWEEN 0 AND 100000),
  max_redemption_percent SMALLINT NOT NULL DEFAULT 50
    CHECK (max_redemption_percent BETWEEN 1 AND 100),
  updated_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
