# Production monitoring, backups and monthly recovery drill

## Health checks

The web service exposes:
- `GET /health/live` — process liveness.
- `GET /health/ready` — readiness, including a database connectivity check; returns 503 while shutting down or when PostgreSQL is unavailable.

The Render Blueprint uses `/health/ready` as its health-check path. Configure an external uptime monitor to request this endpoint every 1 minute and alert on two consecutive non-2xx responses. Add a second check for the public booking page and a synthetic staging booking flow; do not create real customer bookings as a probe.

## Error monitoring

The Express error handler logs request failures without returning internal details. Fatal uncaught exceptions and unhandled promise rejections are logged and trigger a graceful server/pool shutdown with a non-zero exit so the platform can restart the process.

Before paid launch:
- Enable Render deploy-failure and service-restart notifications.
- Configure an error-tracking provider (for example Sentry) for server-side exceptions; store its DSN only in Render secrets and verify a test event reaches the project.
- Alert on HTTP 5xx rate, repeated process restarts, database connection exhaustion, CPU/memory pressure and failed Cron runs.
- Never send passwords, session tokens, raw payment credentials, customer photos or full request bodies to error tracking.

## Backups

The repository provides:
- `npm run db:backup` — creates a custom-format `pg_dump` file and SHA-256 checksum.
- `npm run db:restore:test` — verifies the checksum and restores into a separate `RESTORE_DATABASE_URL`.

Keep backup artifacts in encrypted, access-controlled storage outside the web service filesystem. Render ephemeral service disks are not a backup destination. Confirm the selected PostgreSQL plan's automated backup/PITR availability and retention in the Render dashboard; do not assume it is enabled.

## Monthly restore drill

Run this checklist once per month and after major schema changes:
1. Select the latest known-good backup and verify its SHA-256 checksum.
2. Restore it into an isolated temporary PostgreSQL database; never use the production connection string as `RESTORE_DATABASE_URL`.
3. Run `scripts/preview-migration-036.sh` against the isolated restored copy and review the read-only backfill counts/sample rows before applying migration 036.
4. Run `npm run db:migrate` against the isolated restored copy only if the drill is intended to validate pending migrations; preserve a pre-migration copy for comparison.
5. Start a staging app against the restored database.
6. Verify shop/admin membership, customer/barber login, upcoming appointments, queue, deposits, invoices and payment/refund references.
7. Run `npm run test:postgres` and the release smoke tests.
8. Record restore duration, backup age, restore target, operator, test result and any data-loss window.
9. Delete the temporary restore only after evidence is saved.

The current Render web and PostgreSQL resources are on the Free plan, and the reminder Cron is a paid Starter service in the Blueprint. No paid resource or plan is changed by this PR. Cost approval and a successful restore drill remain launch gates.
