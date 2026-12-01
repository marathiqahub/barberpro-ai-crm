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

-- Preserve the deposit amount for appointments created under the legacy policy table.
UPDATE appointments a
SET deposit_due_paise=LEAST(ROUND(sv.price*100)::bigint,
  CASE WHEN bp.deposit_type='PERCENT' THEN ROUND(sv.price*100*bp.deposit_value/10000)::bigint
       ELSE bp.deposit_value END),
  updated_at=NOW()
FROM services sv
JOIN shop_booking_policies bp ON bp.shop_id=sv.shop_id AND bp.deposit_enabled=TRUE
WHERE a.service_id=sv.id AND a.shop_id=sv.shop_id
  AND a.deposit_due_paise=0
  AND a.status IN ('BOOKED','CONFIRMED')
  AND a.starts_at>=NOW();

-- Carry forward deposits already captured through the legacy extra-payment ledger.
UPDATE appointments a
SET deposit_paid_paise=LEAST(a.deposit_due_paise,GREATEST(a.deposit_paid_paise,paid.amount_paise)),
    updated_at=NOW()
FROM (
  SELECT appointment_id,SUM(amount_paise)::bigint amount_paise
  FROM appointment_extra_payments
  WHERE payment_type='DEPOSIT' AND status='PAID'
  GROUP BY appointment_id
) paid
WHERE a.id=paid.appointment_id AND a.deposit_due_paise>0
  AND a.status IN ('BOOKED','CONFIRMED') AND a.starts_at>=NOW();

ALTER TABLE payment_refunds
  ADD COLUMN IF NOT EXISTS idempotency_key VARCHAR(128);

CREATE UNIQUE INDEX IF NOT EXISTS payment_refunds_payment_idempotency_unique_idx
  ON payment_refunds(payment_id,idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS payment_refunds_pending_payment_idx
  ON payment_refunds(payment_id,created_at)
  WHERE status='PENDING';
