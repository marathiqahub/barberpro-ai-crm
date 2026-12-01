ALTER TABLE shop_reschedule_policies
  ADD COLUMN IF NOT EXISTS free_reschedule_enabled BOOLEAN NOT NULL DEFAULT TRUE;
