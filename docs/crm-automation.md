# CRM loyalty and no-show automation

## Apply the database migration

Run the normal migration command before deploying the application:

```sh
npm run db:migrate
```

Migration `042_loyalty_and_no_show_automation.sql` adds shop-level loyalty settings, payment-linked ledger references, checkout discounts, and opt-in no-show policy fields.

## Configure automatic loyalty

A shop administrator can read and update the policy:

- `GET /api/admin/shops/:shopId/loyalty-policy`
- `PUT /api/admin/shops/:shopId/loyalty-policy`

Example request:

```json
{
  "enabled": true,
  "pointsPer100Rupees": 1,
  "redeemPaisePerPoint": 100,
  "maxRedemptionPercent": 50
}
```

Points are awarded only after a captured `APPOINTMENT` checkout payment. Booking deposits and no-show fees do not earn points. A unique payment reference prevents duplicate awards if both checkout verification and the provider webhook report the same capture.

Customers can redeem points before checkout:

- `POST /api/customer/appointments/:appointmentId/loyalty-redemption`
- Body: `{"points": 5}`

The API validates the available balance, shop redemption policy, maximum discount percentage, and whether checkout has already been paid. The resulting discount is deducted from the final appointment payment. Each appointment can be redeemed only once.

The shop must explicitly enable loyalty and choose the earn and redemption rates. New shops have loyalty disabled until configured.

## Configure automatic no-show marking

The existing booking-policy endpoint accepts two additional fields:

- `noShowAutoMarkEnabled`: opt-in switch; defaults to `false`
- `noShowGraceMinutes`: grace period after the scheduled start; 0–240 minutes

The existing `noShowFeePaise` field remains the shop-defined fee. When enabled, the processor changes eligible `BOOKED` or `CONFIRMED` appointments to `NO_SHOW` after the grace period and records the fee as due (or `NOT_DUE` when the fee is zero). It also writes an appointment status event and queues a `NO_SHOW_NOTICE` only when the shop has an active matching template and explicit channel consent.

Run the processor with:

```sh
npm run no-shows:process
```

The Render cron Blueprint runs this command after the existing reminder-delivery job. Review the cron plan and schedule before syncing the Blueprint.

**No stored card is charged automatically.** A no-show fee is recorded as due and must be collected through an authorized payment or POS flow. Existing shops remain unaffected until the shop administrator enables automatic no-show marking.
