# BarberPro launch scope and plan enforcement

## Launch scope

The initial sellable workflow is intentionally limited to:
1. Customer booking and barber availability.
2. Appointment reminders.
3. Booking deposits.
4. Public shop queue and front-desk queue handling.

Do not market payroll, inventory, accounting exports, AI insights, WhatsApp automation, customer photo/consent extensions, or other advanced workflows as launch inclusions until each is enabled by the active plan and verified end-to-end.

## Premium feature flags

The following server-side feature keys are explicit opt-ins. Missing subscription, expired/cancelled subscription, missing plan, or a flag not exactly `true` means denied:

- `REFERENCE_PHOTOS`
- `CHEMICAL_CONSENT`
- `TIPS`
- `WORKFORCE`
- `ACCOUNTING_EXPORT`
- `CUSTOMER_IMPORT`
- `MESSAGING_LOCALIZATION`
- `AI_INSIGHTS`

The feature entitlement API returns an empty entitlement object and `subscriptionActive:false` when no current paid subscription or unexpired trial exists. There is no legacy no-subscription bypass.

## Barber-count enforcement

`barberpro_subscription_plans.max_barbers` is the per-shop active barber limit. Plan creation now requires a value from 1 to 500; plan edits can update it. An active plan with a missing limit is treated as unconfigured and cannot add another barber.

A shop without an active subscription receives one core barber seat so an owner can start with a single-chair workflow. Once a subscription is active, its configured `max_barbers` value applies. The server checks capacity under a shop-row lock before inserting a staff membership. Starting a paid/trial subscription also verifies that the current active barber count fits the selected plan; plan-limit changes are serialized against staff additions and cannot lower a live plan below the subscribed shops' current active staff count.

The public pricing page currently advertises Solo (1 barber), Shop (up to 5), and Growth (up to 10). Configure those values explicitly in the plan records before selling those tiers. Enterprise capacity must be set explicitly during plan setup; it is not assumed to be unlimited.

## Shop administrator scope

A user with the global `ADMIN` role is not automatically an administrator of every shop. Shop management requires an active `shop_admin_members` row for the requested shop. Bootstrap/provisioning creates explicit owner memberships. Existing accounts can be assigned using the operator-secret-only `POST /api/operator/admin-memberships` endpoint after the owner has mapped each administrator to the correct shop. Platform-wide actions (plan administration, creating shops, platform leads and trial maintenance) additionally require `platform_admin_members`; assign that separately using the operator-secret-only `POST /api/operator/platform-admins` endpoint.

Billing endpoints separately require a `shop_billing_members` record. A global ADMIN role alone does not bypass billing membership checks.

## Canonical booking policy

`shop_booking_policies` is the canonical source for deposit, cancellation and no-show values. The legacy `shop_appointment_policies` table is bridged by a database trigger so old writers are reflected in the canonical row. New UI/API work should write only the canonical table. Percentage values in the canonical table are basis points; legacy whole-percent values are converted to basis points by the bridge.

The 036 migration backfill changes only future `BOOKED`/`CONFIRMED` appointments with no stored deposit amount. It does not update `COMPLETED` or past appointments.
