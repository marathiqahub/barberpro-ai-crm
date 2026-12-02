-- Configurable shop-local quiet hours for all queued customer communications.
ALTER TABLE shop_messaging_settings
  ADD COLUMN IF NOT EXISTS quiet_hours_start TIME,
  ADD COLUMN IF NOT EXISTS quiet_hours_end TIME;

ALTER TABLE shop_messaging_settings
  DROP CONSTRAINT IF EXISTS shop_messaging_quiet_hours_pair_check;
ALTER TABLE shop_messaging_settings
  ADD CONSTRAINT shop_messaging_quiet_hours_pair_check
  CHECK (
    (quiet_hours_start IS NULL AND quiet_hours_end IS NULL)
    OR
    (quiet_hours_start IS NOT NULL AND quiet_hours_end IS NOT NULL
      AND quiet_hours_start <> quiet_hours_end)
  );
