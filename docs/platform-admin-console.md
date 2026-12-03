# Platform administrator console

The dedicated platform console is served at `/platform-admin.html`. Sign in through the normal BarberPro workspace first, then open the console with an account that has an active `platform_admin_members` row. A global `ADMIN` role or shop-admin membership alone is not sufficient.

## Console capabilities

- Global platform KPIs: shops, active users/barbers, appointments, current subscriptions, trials and current-month captured subscription revenue.
- Platform-wide shop directory with active staff/service/appointment counts and the latest subscription/plan.
- Activate or deactivate a shop. This changes the shop's `is_active` flag; it does not cancel or alter its subscription.
- Subscription status breakdown and recent subscription history.
- Subscription plan catalogue with price, billing period, barber capacity, active state and subscription count.

The shop list is capped at 250 rows and the subscription history at 200 rows for the initial console release.

## Platform API

All endpoints require an authenticated `ADMIN` user with an active `platform_admin_members` record:

- `GET /api/platform-admin/dashboard`
- `GET /api/platform-admin/shops`
- `GET /api/platform-admin/subscriptions`
- `GET /api/platform-admin/plans`
- `PATCH /api/platform-admin/shops/:shopId/status` with `{ "isActive": true | false }`

The console intentionally uses a dedicated platform-admin API rather than broadening shop-admin endpoints. Shop-scoped admin routes remain scoped to explicit `shop_admin_members` memberships. Platform administrator provisioning remains restricted to the operator-secret-protected `POST /api/operator/platform-admins` endpoint.

## Security notes

- The platform API performs its own authentication, role check and active platform-membership check on every request.
- The browser never receives operator provisioning secrets or Razorpay credentials.
- Shop activation/deactivation is an explicit action with a confirmation prompt.
- This first release is an operations overview and basic shop lifecycle console. It does not expose customer PII, payment-provider secrets, arbitrary SQL, user role assignment, or destructive subscription controls.
