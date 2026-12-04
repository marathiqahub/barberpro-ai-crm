# Code review, platform console and shop branding

## Added

### Platform console (`/platform`)
Overview metrics, shops (create, search, suspend, reactivate), users (search, disable, enable),
subscription plan limits and features, marketing leads, platform administrators and an audit log.
APIs are under `/api/platform` and need an ADMIN with an active `platform_admin_members` row.
A suspended shop is held inactive by a database trigger, so its owner cannot switch it back on.

Grant the first platform administrator (existing active ADMIN account):

    curl -X POST https://YOUR_HOST/api/operator/platform-admins \
      -H "x-operator-secret: $OPERATOR_PROVISIONING_SECRET" \
      -H "Content-Type: application/json" -d '{"email":"you@example.com"}'

### Shop logo and backgrounds
Shop admins use "Shop branding" on the admin dashboard to add, replace or remove the logo
(PNG/JPEG/WebP, 512 KB) and a colour, gradient or image (2 MB) background for the customer,
barber and admin dashboards. Customers see the branding of the shop selected in the booking form.
Logos and backgrounds are publicly readable. Images are stored in PostgreSQL.

### Deployment
Run `npm run db:migrate` (migration 043).

## Fixed
- Any ADMIN could update another shop's data-rights request (`PATCH /api/admin/data-rights-requests/:id`).
- The platform-admin middleware passed non-ADMIN users through to the next handler.

## Suggested improvements, not changed

### Fix first
1. Dates default from `toISOString()`, which is UTC: in India, before 05:30 the "today" value is yesterday. Use the shop timezone.
2. No `package-lock.json` is committed. Commit one and use `npm ci` in CI and Docker.
3. Docker Compose runs migrations only on an empty volume and does not record them in `schema_migrations`. Run `npm run db:migrate` as a release step instead.
4. The admin dashboard requests `/api/barber/payslips` and gets 403.
5. "Add shop" is shown to every shop admin, but only platform admins may create shops.
6. A platform admin with no shop membership cannot load the `/app` admin dashboard; use `/platform`.
7. The JSON body limit is 6 MB for every route. Keep it small and raise it only for uploads.

### Maintainability
- `public/app.js` packs large views into very long lines. Split by role and add a build and lint step.
- `customerExperienceRoutes.js` and `workspaceRoutes.js` are not referenced by the server or tests; remove if unused.
- Shop authorization depends on path regexes in `server.js`. Declare it on each route instead.
- Migration numbers 033 and 035 repeat. Keep new numbers unique and never rename applied files.

### Product features, in suggested order
1. Self-service password reset.
2. Self-service shop onboarding with trial start.
3. Email delivery of activation links, replacing manual token sharing.
4. Branded public booking page per shop (`/s/<slug>`), reusing logo and background, with a QR code.
5. WhatsApp booking confirmation and one-tap rebooking.
6. Customer ratings shown during barber selection.
7. Installable PWA for barbers with new-booking notifications.
8. Platform console: subscription revenue trend, failed-renewal follow-up and time-limited, audited support access.
9. Shared rate-limit store before running more than one instance.
