-- Read-only preview of the two data backfills in migration 036.
-- Run only against a restored backup using scripts/preview-migration-036.sh.

SELECT COUNT(*)::bigint AS future_bookings_missing_deposit_due
FROM appointments a
JOIN services sv ON sv.id=a.service_id AND sv.shop_id=a.shop_id
JOIN shop_booking_policies bp ON bp.shop_id=a.shop_id AND bp.deposit_enabled=TRUE
WHERE a.deposit_due_paise=0
  AND a.status IN ('BOOKED','CONFIRMED')
  AND a.starts_at>=NOW();

SELECT a.id AS appointment_id,a.shop_id,a.starts_at,a.status,sv.price,
       bp.deposit_type,bp.deposit_value,
       LEAST(ROUND(sv.price*100)::bigint,
         CASE WHEN bp.deposit_type='PERCENT'
           THEN ROUND(sv.price*100*bp.deposit_value/10000)::bigint
           ELSE bp.deposit_value END) AS proposed_deposit_due_paise
FROM appointments a
JOIN services sv ON sv.id=a.service_id AND sv.shop_id=a.shop_id
JOIN shop_booking_policies bp ON bp.shop_id=a.shop_id AND bp.deposit_enabled=TRUE
WHERE a.deposit_due_paise=0
  AND a.status IN ('BOOKED','CONFIRMED')
  AND a.starts_at>=NOW()
ORDER BY a.starts_at
LIMIT 100;

SELECT COUNT(*)::bigint AS future_bookings_with_legacy_paid_deposit
FROM appointments a
JOIN (
  SELECT appointment_id,SUM(amount_paise)::bigint amount_paise
  FROM appointment_extra_payments
  WHERE payment_type='DEPOSIT' AND status='PAID'
  GROUP BY appointment_id
) paid ON paid.appointment_id=a.id
WHERE a.deposit_due_paise>0
  AND a.status IN ('BOOKED','CONFIRMED')
  AND a.starts_at>=NOW();
