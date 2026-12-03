-- Per-shop white-label appearance shared by customer, barber and shop-admin workspaces.
CREATE TABLE IF NOT EXISTS shop_branding (
  shop_id BIGINT PRIMARY KEY REFERENCES shops(id) ON DELETE CASCADE,
  logo_data BYTEA,
  logo_mime VARCHAR(40) CHECK (logo_mime IS NULL OR logo_mime IN ('image/png','image/jpeg','image/webp')),
  background_type VARCHAR(12) NOT NULL DEFAULT 'GRADIENT'
    CHECK (background_type IN ('COLOR','GRADIENT','IMAGE')),
  background_color CHAR(7) NOT NULL DEFAULT '#101613'
    CHECK (background_color ~ '^#[0-9A-Fa-f]{6}$'),
  background_secondary CHAR(7) NOT NULL DEFAULT '#233B2D'
    CHECK (background_secondary ~ '^#[0-9A-Fa-f]{6}$'),
  accent_color CHAR(7) NOT NULL DEFAULT '#C4E3A5'
    CHECK (accent_color ~ '^#[0-9A-Fa-f]{6}$'),
  background_data BYTEA,
  background_mime VARCHAR(40) CHECK (background_mime IS NULL OR background_mime IN ('image/png','image/jpeg','image/webp')),
  updated_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK ((logo_data IS NULL) = (logo_mime IS NULL)),
  CHECK ((background_data IS NULL) = (background_mime IS NULL)),
  CHECK (background_type <> 'IMAGE' OR background_data IS NOT NULL)
);
