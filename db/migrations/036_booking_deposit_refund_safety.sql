-- Consolidate booking deposits on shop_booking_policies and reserve refund retries.
-- Legacy percentage values are whole percentages (0-100); canonical values are basis points (0-10000).
INSERT INTO shop_booking_policies
  (shop_id,deposit_enabled,deposit_type,deposit_value,cancellation_notice_hours,
   no_show_fee_paise,google_review_url,updated_by,updated_at)
SELECT shop_id,deposits_enabled,deposit_type,
       CASE WHEN deposit_type='PERCENT' THEN deposit_value::bigint*100 ELSE deposit_value::bigint END,
       cancellation_window_hours,no_show_fee_paise,google_review_url,updated_by,updated_at
FROM shop_appointment_policies
ON CONFLICT (shop_id) DO NOTHING;

ALTER TABLE payment_refunds
  ADD COLUMN IF NOT EXISTS idempotency_key VARCHAR(128);

CREATE UNIQUE INDEX IF NOT EXISTS payment_refunds_payment_idempotency_unique_idx
  ON payment_refunds(payment_id,idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS payment_refunds_pending_payment_idx
  ON payment_refunds(payment_id,created_at)
  WHERE status='PENDING';
