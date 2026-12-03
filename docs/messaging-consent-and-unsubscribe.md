# Messaging consent, STOP and unsubscribe

## Durable opt-out behavior

Migration `041_message_opt_outs.sql` creates shop-scoped opt-out records keyed by channel and normalized destination. A STOP/unsubscribe request is stored even if the customer has no prior consent row. Reminder and campaign send paths check the durable opt-out registry before calling a provider.

An explicit customer consent update can clear an opt-out for that same shop, channel and destination. Opt-outs do not cross shops or channels.

## SMS STOP webhook

Configure the Twilio incoming-message webhook to:

```
POST https://YOUR_APP_HOST/api/webhooks/sms
```

Twilio request signature validation is required. Set `TWILIO_AUTH_TOKEN` on the web service and configure the shop's `sms_from` value in messaging settings so the incoming `To` number maps to the correct shop.

The endpoint recognizes STOP, STOPALL, UNSUBSCRIBE, CANCEL, END and QUIT. It stores the SMS opt-out and cancels pending SMS reminders for that shop and destination. START and UNSTOP clear the opt-out and restore consent only when the sender can be mapped to an existing customer account. Non-keyword inbound SMS messages do not trigger unsolicited replies.

## WhatsApp STOP

The existing Meta webhook recognizes STOP, STOPALL, UNSUBSCRIBE, CANCEL, END and QUIT. It stores a shop-scoped WhatsApp opt-out even when no consent row exists, cancels pending WhatsApp reminders, and prevents bot or human replies after the opt-out. The unsubscribe confirmation is the only outbound response to the STOP command.

## Email unsubscribe

Set these web-service environment variables in Render:

- `APP_BASE_URL`: the public application origin, e.g. `https://app.example.com`
- `MESSAGE_UNSUBSCRIBE_SECRET`: a long, random secret used to sign expiring unsubscribe tokens

The Render Blueprint declares both values as manual environment variables (`sync: false`). Do not place the signing secret in source control.

Email marketing campaigns include a signed unsubscribe link and `List-Unsubscribe` headers. The confirmation page requires a user click; one-click POST requests are also supported. The endpoint records the email opt-out and cancels pending marketing email reminders for that shop and address.

## Quiet hours

The reminder worker defers pending EMAIL, SMS and WHATSAPP reminders according to each shop's timezone. Campaign sends are rejected while the shop is in its configured quiet window. Overnight windows are supported. A partial messaging-settings update that omits quiet-hour fields preserves the existing values.

Deploy and configure the application only after reviewing the PR, CI, provider webhooks and Render environment variables. No provider credential or live messaging configuration is changed by this code change.
