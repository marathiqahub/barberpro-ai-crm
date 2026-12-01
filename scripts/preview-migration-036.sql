-- Read-only preview of the two data backfills in migration 036.
-- Run only against a restored backup using scripts/preview-migration-036.sh.

WITH proposed_deposits AS (
  SELECT a.id,a.shop_id,a.starts_at,a.status,a.deposit_due_paise AS current_due_paise,
    CASE WHEN a.deposit_due_paise=0 AND a.status IN ('BOOKED','CONFIRMED') AND a.starts_at>=NOW()
              AND COALESCE(bp.deposit_enabled,FALSE)=TRUE
      THEN LEAST(ROUND(sv.price*100)::bigint,
        CASE WHEN bp.deposit_type='PERCENT'
          THEN ROUND(sv.price*100*bp.deposit_value/10000)::bigint
          ELSE bp.deposit_value END)
      ELSE a.deposit_due_paise END AS proposed_due_paise
  FROM appointments a
  LEFT JOIN services sv ON sv.id=a.service_id AND sv.shop_id=a.shop_id
  LEFT JOIN shop_booking_policies bp ON bp.shop_id=a.shop_id
)
SELECT COUNT(*)::bigint AS future_bookings_missing_deposit_due
FROM proposed_deposits
WHERE current_due_paise=0 AND proposed_due_paise>0
  AND status IN ('BOOKED','CONFIRMED') AND starts_at>=NOW();

WITH proposed_deposits AS (
  SELECT a.id,a.shop_id,a.starts_at,a.status,a.deposit_due_paise AS current_due_paise,
    CASE WHEN a.deposit_due_paise=0 AND a.status IN ('BOOKED','CONFIRMED') AND a.starts_at>=NOW()
              AND COALESCE(bp.deposit_enabled,FALSE)=TRUE
      THEN LEAST(ROUND(sv.price*100)::bigint,
        CASE WHEN bp.deposit_type='PERCENT'
          THEN ROUND(sv.price*100*bp.deposit_value/10000)::bigint
          ELSE bp.deposit_value END)
      ELSE a.deposit_due_paise END AS proposed_due_paise
  FROM appointments a
  LEFT JOIN services sv ON sv.id=a.service_id AND sv.shop_id=a.shop_id
  LEFT JOIN shop_booking_policies bp ON bp.shop_id=a.shop_id
)
SELECT id AS appointment_id,shop_id,starts_at,status,current_due_paise,proposed_due_paise
FROM proposed_deposits
WHERE current_due_paise=0 AND proposed_due_paise>0
  AND status IN ('BOOKED','CONFIRMED') AND starts_at>=NOW()
ORDER BY starts_at
LIMIT 100;

WITH proposed_deposits AS (
  SELECT a.id,a.shop_id,a.starts_at,a.status,a.deposit_paid_paise,
    CASE WHEN a.deposit_due_paise=0 AND a.status IN ('BOOKED','CONFIRMED') AND a.starts_at>=NOW()
              AND COALESCE(bp.deposit_enabled,FALSE)=TRUE
      THEN LEAST(ROUND(sv.price*100)::bigint,
        CASE WHEN bp.deposit_type='PERCENT'
          THEN ROUND(sv.price*100*bp.deposit_value/10000)::bigint
          ELSE bp.deposit_value END)
      ELSE a.deposit_due_paise END AS proposed_due_paise
  FROM appointments a
  LEFT JOIN services sv ON sv.id=a.service_id AND sv.shop_id=a.shop_id
  LEFT JOIN shop_booking_policies bp ON bp.shop_id=a.shop_id
), legacy_paid AS (
  SELECT appointment_id,SUM(amount_paise)::bigint amount_paise
  FROM appointment_extra_payments
  WHERE payment_type='DEPOSIT' AND status='PAID'
  GROUP BY appointment_id
)
SELECT COUNT(*)::bigint AS future_bookings_with_legacy_paid_deposit,
       COALESCE(SUM(LEAST(p.proposed_due_paise,GREATEST(p.deposit_paid_paise,l.amount_paise))),0)::bigint
         AS proposed_total_deposit_paid_paise
FROM proposed_deposits p
JOIN legacy_paid l ON l.appointment_id=p.id
WHERE p.proposed_due_paise>0
  AND p.status IN ('BOOKED','CONFIRMED') AND p.starts_at>=NOW();
