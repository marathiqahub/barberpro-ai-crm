-- Explicit campaign delivery tracking and provider template identifiers.
ALTER TABLE shop_marketing_campaigns
  ADD COLUMN IF NOT EXISTS provider_template_name VARCHAR(160),
  ADD COLUMN IF NOT EXISTS sent_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS sending_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS shop_marketing_campaign_deliveries (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  campaign_id BIGINT NOT NULL REFERENCES shop_marketing_campaigns(id) ON DELETE CASCADE,
  shop_id BIGINT NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  customer_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  destination VARCHAR(254) NOT NULL,
  status VARCHAR(12) NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING','SENT','FAILED')),
  provider VARCHAR(20),
  provider_reference VARCHAR(200),
  error_message VARCHAR(500),
  attempted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(campaign_id,customer_id)
);
CREATE INDEX IF NOT EXISTS shop_marketing_campaign_deliveries_status_idx
  ON shop_marketing_campaign_deliveries(campaign_id,status);
