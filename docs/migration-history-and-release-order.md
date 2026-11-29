# Database migration history and release order

## Production ledger observed 29 November 2026

The Render PostgreSQL `schema_migrations` table was queried read-only. These exact filenames are recorded as applied, in application timestamp order:

| Applied at (UTC) | Migration filename |
|---|---|
| 2026-11-22 17:34 | `001_create_customers.sql` |
| 2026-11-22 17:34 | `002_create_auth_tables.sql` |
| 2026-11-22 17:34 | `003_create_booking_tables.sql` |
| 2026-11-22 17:34 | `004_create_payment_tables.sql` |
| 2026-11-22 18:18 | `005_create_account_activation_tokens.sql` |
| 2026-11-24 03:56 | `006_frontdesk_billing_gst.sql` |
| 2026-11-24 03:56 | `021_marketing_leads.sql` |
| 2026-11-24 03:56 | `022_phase1_front_desk_operations.sql` |
| 2026-11-24 03:56 | `023_phase2_financial_operations.sql` |
| 2026-11-24 03:56 | `024_phase3_customer_crm_loyalty_marketing.sql` |
| 2026-11-24 03:56 | `025_phase4_inventory_suppliers_workforce.sql` |
| 2026-11-24 03:56 | `026_consolidated_commercial_completion.sql` |
| 2026-11-24 06:47 | `027_messaging_payroll_localization.sql` |
| 2026-11-24 06:47 | `028_customer_contact.sql` |
| 2026-11-24 06:47 | `029_reminder_processing.sql` |
| 2026-11-24 17:36 | `030_growth_queue_privacy.sql` |
| 2026-11-24 17:49 | `031_retention_queue_deposits_privacy.sql` |
| 2026-11-25 14:43 | `032_customer_barber_admin_suite.sql` |
| 2026-11-25 14:43 | `033_customer_preferences_demo_profiles.sql` |
| 2026-11-25 14:43 | `034_totp_replay_protection.sql` |
| 2026-11-27 16:17 | `033_subscription_trial_lifecycle.sql` |
| 2026-11-27 16:17 | `035_subscription_billing_ledger.sql` |
| 2026-11-27 16:17 | `035_subscription_webhook_safety.sql` |
| 2026-11-27 16:17 | `035_whatsapp_ai_receptionist.sql` |

At the time of this read, `036_booking_deposit_refund_safety.sql` and `037_launch_entitlements_shop_admin.sql` were **not** recorded as applied.

## Filename rules

- The migration runner sorts filenames lexicographically and records the complete filename plus SHA-256 checksum in `schema_migrations`.
- Duplicate numeric prefixes `033` and `035` are existing history, not a reason to rename files.
- Never rename an applied migration. Never edit a migration after it has been applied; create a new, higher-numbered migration instead.
- New migration files must use the next unused prefix. The current additions are `036_...` and `037_...`.
- The `033_subscription_trial_lifecycle.sql` entry was introduced and applied after `034_totp_replay_protection.sql` in the live history. Do not attempt to rewrite this historic order; the runner skips filenames already recorded.

## Required release sequence

1. Take a verified backup of the current production database.
2. Restore it into an isolated database using `npm run db:restore:test`.
3. Run `npm run db:migrate` against the restored copy, never against production during the dry run.
4. Inspect the 036 deposit backfill preview/results. The source now limits deposit backfills to future `BOOKED`/`CONFIRMED` appointments; completed and past appointments are excluded.
5. Run `scripts/preview-migration-036.sh` against the restored copy before applying 036; review the proposed row counts and sample deposit values. Then verify the 037 legacy-policy trigger, shop/platform-admin membership migrations, and barber-limit column.
6. Run `npm run test:postgres` and the documented booking/payment smoke tests against that isolated database.
7. Record the backup checksum, restored DB identifier, migration output, test run and reviewer sign-off before scheduling production migration.

The current PR does not take a production backup, restore a database, apply migrations to Render, or deploy the app.
