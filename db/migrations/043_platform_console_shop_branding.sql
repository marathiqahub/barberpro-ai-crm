-- Platform admin console (shop suspension, audit trail) and per-shop branding.

ALTER TABLE shops
  ADD COLUMN IF NOT EXISTS platform_suspended_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS platform_suspension_reason VARCHAR(500),
  ADD COLUMN IF NOT EXISTS active_before_suspension BOOLEAN;

-- A suspended shop stays inactive even if a shop admin sets is_active=TRUE,
-- so every existing is_active check also enforces platform suspension.
CREATE OR REPLACE FUNCTION enforce_platform_shop_suspension()
RETURNS TRIGGER LANGUAGE plpgsql AS $body$
BEGIN
  IF NEW.platform_suspended_at IS NOT NULL THEN
    NEW.is_active := FALSE;
  END IF;
  RETURN NEW;
END
$body$;

DROP TRIGGER IF EXISTS shops_platform_suspension ON shops;
CREATE TRIGGER shops_platform_suspension
BEFORE INSERT OR UPDATE ON shops
FOR EACH ROW EXECUTE FUNCTION enforce_platform_shop_suspension();

CREATE TABLE IF NOT EXISTS platform_audit_events (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
  action VARCHAR(60) NOT NULL,
  target_type VARCHAR(30) NOT NULL,
  target_id BIGINT NOT NULL,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS platform_audit_events_created_idx ON platform_audit_events(created_at DESC);

-- Images are stored in PostgreSQL because the web service filesystem is not durable.
CREATE TABLE IF NOT EXISTS shop_logos (
  shop_id BIGINT PRIMARY KEY REFERENCES shops(id) ON DELETE CASCADE,
  image BYTEA NOT NULL CHECK (octet_length(image) <= 524288),
  mime VARCHAR(20) NOT NULL CHECK (mime IN ('image/png','image/jpeg','image/webp')),
  updated_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS shop_backgrounds (
  shop_id BIGINT NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  audience VARCHAR(10) NOT NULL CHECK (audience IN ('CUSTOMER','BARBER','ADMIN')),
  kind VARCHAR(10) NOT NULL CHECK (kind IN ('COLOR','GRADIENT','IMAGE')),
  color CHAR(7) CHECK (color ~ '^#[0-9a-f]{6}$'),
  color2 CHAR(7) CHECK (color2 ~ '^#[0-9a-f]{6}$'),
  image BYTEA CHECK (octet_length(image) <= 2097152),
  mime VARCHAR(20) CHECK (mime IN ('image/png','image/jpeg','image/webp')),
  wash SMALLINT NOT NULL DEFAULT 70 CHECK (wash BETWEEN 0 AND 95),
  updated_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (shop_id, audience),
  CHECK ((kind='COLOR' AND color IS NOT NULL)
      OR (kind='GRADIENT' AND color IS NOT NULL AND color2 IS NOT NULL)
      OR (kind='IMAGE' AND image IS NOT NULL AND mime IS NOT NULL))
);
