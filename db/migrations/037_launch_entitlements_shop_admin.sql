-- Launch hardening: explicit barber capacity, shop-scoped administrators,
-- and a compatibility bridge into the canonical booking policy.
-- Never rename earlier migration files: schema_migrations records full filenames.

ALTER TABLE barberpro_subscription_plans
  ADD COLUMN IF NOT EXISTS max_barbers INTEGER;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname='barberpro_subscription_plans_max_barbers_check'
  ) THEN
    ALTER TABLE barberpro_subscription_plans
      ADD CONSTRAINT barberpro_subscription_plans_max_barbers_check
      CHECK (max_barbers IS NULL OR max_barbers BETWEEN 1 AND 500);
  END IF;
END $$;

-- Preserve the limits advertised by the current public pricing page for
-- any matching pre-existing plan rows. Unknown/Enterprise tiers remain
-- unconfigured and fail closed until an operator sets max_barbers explicitly.
UPDATE barberpro_subscription_plans
SET max_barbers=CASE
  WHEN lower(code) LIKE 'solo%' OR lower(name) LIKE 'solo%' THEN 1
  WHEN lower(code) LIKE 'shop%' OR lower(name) LIKE 'shop%' THEN 5
  WHEN lower(code) LIKE 'growth%' OR lower(name) LIKE 'growth%' THEN 10
  ELSE max_barbers END
WHERE max_barbers IS NULL
  AND (lower(code) LIKE 'solo%' OR lower(name) LIKE 'solo%'
    OR lower(code) LIKE 'shop%' OR lower(name) LIKE 'shop%'
    OR lower(code) LIKE 'growth%' OR lower(name) LIKE 'growth%');

CREATE TABLE IF NOT EXISTS platform_admin_members (
  user_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by BIGINT REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS shop_admin_members (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  shop_id BIGINT NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role VARCHAR(20) NOT NULL CHECK (role IN ('SHOP_OWNER','SHOP_ADMIN')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
  UNIQUE(shop_id,user_id)
);
CREATE INDEX IF NOT EXISTS shop_admin_members_user_idx
  ON shop_admin_members(user_id,shop_id) WHERE is_active=TRUE;

-- Existing explicit billing owners/admins are the only safe automatic source
-- for shop-admin membership. Do not grant every legacy ADMIN access to every shop.
INSERT INTO shop_admin_members(shop_id,user_id,role,is_active,created_by)
SELECT bm.shop_id,bm.user_id,
       CASE WHEN bm.role='SHOP_OWNER' THEN 'SHOP_OWNER' ELSE 'SHOP_ADMIN' END,
       TRUE,bm.created_by
FROM shop_billing_members bm
JOIN users u ON u.id=bm.user_id AND u.role='ADMIN'
ON CONFLICT(shop_id,user_id) DO NOTHING;

-- Reconcile existing legacy-form settings into the canonical policy row.
-- The legacy admin form is the historical writer; its deposit and no-show
-- values must win once so booking/checkout/no-show all use the same values.
INSERT INTO shop_booking_policies
  (shop_id,deposit_enabled,deposit_type,deposit_value,cancellation_notice_hours,
   no_show_fee_paise,google_review_url,updated_by,updated_at)
SELECT shop_id,deposits_enabled,deposit_type,
       CASE WHEN deposit_type='PERCENT' THEN deposit_value::bigint*100 ELSE deposit_value::bigint END,
       cancellation_window_hours,no_show_fee_paise,google_review_url,updated_by,NOW()
FROM shop_appointment_policies
ON CONFLICT(shop_id) DO UPDATE SET
  deposit_enabled=EXCLUDED.deposit_enabled,
  deposit_type=EXCLUDED.deposit_type,
  deposit_value=EXCLUDED.deposit_value,
  cancellation_notice_hours=EXCLUDED.cancellation_notice_hours,
  no_show_fee_paise=EXCLUDED.no_show_fee_paise,
  google_review_url=EXCLUDED.google_review_url,
  updated_by=EXCLUDED.updated_by,
  updated_at=NOW();

-- Legacy shop_appointment_policies writes are bridged to the one canonical
-- policy row consumed by booking, checkout and no-show workflows.
CREATE OR REPLACE FUNCTION sync_legacy_shop_appointment_policy()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $body$
BEGIN
  INSERT INTO shop_booking_policies
    (shop_id,deposit_enabled,deposit_type,deposit_value,cancellation_notice_hours,
     no_show_fee_paise,google_review_url,updated_by,updated_at)
  VALUES
    (NEW.shop_id,NEW.deposits_enabled,NEW.deposit_type,
     CASE WHEN NEW.deposit_type='PERCENT' THEN NEW.deposit_value::bigint*100
          ELSE NEW.deposit_value::bigint END,
     NEW.cancellation_window_hours,NEW.no_show_fee_paise,
     NEW.google_review_url,NEW.updated_by,NOW())
  ON CONFLICT(shop_id) DO UPDATE SET
    deposit_enabled=EXCLUDED.deposit_enabled,
    deposit_type=EXCLUDED.deposit_type,
    deposit_value=EXCLUDED.deposit_value,
    cancellation_notice_hours=EXCLUDED.cancellation_notice_hours,
    no_show_fee_paise=EXCLUDED.no_show_fee_paise,
    google_review_url=EXCLUDED.google_review_url,
    updated_by=EXCLUDED.updated_by,
    updated_at=NOW();
  RETURN NEW;
END
$body$;

DROP TRIGGER IF EXISTS shop_appointment_policy_sync ON shop_appointment_policies;
CREATE TRIGGER shop_appointment_policy_sync
AFTER INSERT OR UPDATE OF deposits_enabled,deposit_type,deposit_value,
  cancellation_window_hours,no_show_fee_paise,google_review_url,updated_by
ON shop_appointment_policies
FOR EACH ROW EXECUTE FUNCTION sync_legacy_shop_appointment_policy();
