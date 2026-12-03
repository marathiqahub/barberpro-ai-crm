# Shop white-label branding

Shop admins can customize the appearance shared by their shop's customer, barber, front-desk and shop-admin workspaces. The platform administrator console remains BarberPro-branded.

## Shop admin workflow

1. Sign in with an ADMIN account that has an active membership in the shop.
2. Open the shop admin workspace and expand **Shop branding** near the bottom of the admin dashboard.
3. Select the shop to customize.
4. Upload or remove the shop logo (PNG, JPEG or WebP, maximum 512 KB).
5. Choose a solid colour, gradient or uploaded image for the workspace background. Uploaded backgrounds support PNG, JPEG or WebP up to 2 MB.
6. Set the background and accent colours, then save the appearance.

The selected shop's branding is loaded in the customer booking workspace when the customer chooses that shop, in the barber workspace for the selected work shop, and in the front-desk workspace for the selected shop. The shop admin workspace uses the selected shop's branding while editing it.

## Storage and API

Migration: `038_shop_branding.sql`.

- `GET /api/shops/:shopId/branding` returns safe public theme metadata for an active shop.
- `GET /api/shops/:shopId/branding/assets/:asset` serves the stored logo or background image.
- `PUT /api/admin/shops/:shopId/branding` saves the background mode and validated colours.
- `POST /api/admin/shops/:shopId/branding/logo` and `POST /api/admin/shops/:shopId/branding/background` upload image data.
- `DELETE /api/admin/shops/:shopId/branding/logo` and `DELETE /api/admin/shops/:shopId/branding/background` remove the selected image.

The write routes require an authenticated ADMIN user and an active `shop_admin_members` membership for the exact shop. Images are stored as bytea in PostgreSQL, not on the ephemeral application filesystem. SVG is not accepted; uploads are limited by MIME, file signature and size. Colour values are strict six-digit hex values and arbitrary CSS/URLs are not accepted.

## Operational note

Database migration 038 must be applied by the normal deployment migration process before the UI is used. PostgreSQL image storage is suitable for small shop assets; for high-volume deployments, moving binary assets to a managed object-storage service with private write permissions and public cacheable delivery is a future scaling improvement.
