# Render production cost and availability gate

## Current Blueprint behavior

The Render Blueprint intentionally remains unchanged on the web and database free plans. This PR does not upgrade either resource, change the live service, or create a new Render resource.

Free resources are not an acceptable production availability guarantee:
- A free web service may spin down while idle, so the first customer request can be delayed by cold start.
- A free PostgreSQL database is temporary and has an expiry limit. It must not be the only store for paying shops, bookings, invoices, or payment history.
- A paid Cron service is declared in `render.yaml`; syncing the Blueprint may create a recurring charge for that service.

## Required owner decision before commercial launch

1. Approve a paid web-service plan with always-on availability.
2. Approve a paid PostgreSQL plan with durable storage and backups.
3. Separately approve the Cron service plan and its recurring charge.
4. Confirm the monthly total in the Render Dashboard before applying any Blueprint changes.
5. Take a database backup and complete a restore drill before migrating a live production database.
6. Verify the live web service, database, and reminder Cron after the plan change.

Do not apply a Blueprint sync, plan change, database replacement, or deployment as part of this PR. The existing live database and customer records must be preserved. The exact plans and prices should be selected in the Render Dashboard at the time of approval because pricing and regional availability can change.

## Launch gate

Commercial launch must remain blocked while the production database is on a temporary free plan or the web service is allowed to sleep. A code merge alone does not remove these platform limits.
