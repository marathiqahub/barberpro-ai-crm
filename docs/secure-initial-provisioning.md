# Secure initial workspace provisioning

This one-time bootstrap creates the initial BarberPro administrator, barber, shop and staff membership in one database transaction. It does not set or disclose user passwords.

## Configure

Set `OPERATOR_PROVISIONING_SECRET` in Render to a cryptographically random value of at least 32 bytes (for example, generate one locally with `openssl rand -base64 48`). Store it only in Render's secret environment settings. Do not commit it, paste it into chat, or put it in a URL.

## Bootstrap

After the release and migration 005 are live, send an HTTPS POST to:

`/api/operator/bootstrap`

Include header `x-operator-secret: YOUR_SECRET` and a JSON body containing the owner-supplied identities and shop details:

```json
{
  "admin": { "name": "Shop Owner", "email": "owner@example.com" },
  "barber": { "name": "Barber Name", "email": "barber@example.com" },
  "shop": {
    "name": "Shop Name",
    "slug": "shop-name",
    "address": "Shop address",
    "timezone": "Asia/Kolkata"
  }
}
```

Use real, unique account email addresses and a unique URL-safe shop slug. The timezone must be a valid IANA timezone. The operation is available only while no ADMIN user exists. It provisions the submitted ADMIN and BARBER identities, the submitted shop profile, and the barber's active staff membership.

The response contains two random, single-use activation tokens. They are stored in the database only as SHA-256 hashes and expire after 48 hours. The plaintext tokens are returned once only; share each token privately with its intended account holder. Do not save them in logs, tickets, source control, or shared chat.

## Activate

Each user submits their own token and a new password (12–128 characters) to `POST /api/operator/activate` with JSON:

```json
{ "token": "THE_PRIVATE_ONE_TIME_TOKEN", "password": "A_NEW_UNIQUE_PASSWORD" }
```

Successful activation consumes the token and enables that account. The user can then sign in at the normal login endpoint. An activation token cannot be reused. If a token expires, an operator must securely rotate/reissue it using a future administrative workflow; do not reactivate accounts by setting passwords manually in SQL.

## Security notes

- Public registration remains CUSTOMER-only.
- The bootstrap route returns 404 when the operator secret is missing, too short, or incorrect.
- The bootstrap is deliberately one-time: it refuses to run once any ADMIN exists.
- Never send the operator secret or either activation token through public channels.
