# PR #88 functionality integrated on current main

This branch layers the useful PR #88 capabilities onto the existing platform-admin and shop-branding implementation. It does not replace the existing /api/platform-admin or shared /api/*/branding contracts.

## Added platform controls

- Creating a shop and assigning an existing active ADMIN as owner, or creating a pending owner account with a one-time activation token.
- Suspending and reactivating shops with a required suspension reason. A database trigger keeps suspended shops inactive even if a shop-level admin attempts to reactivate them.
- Listing users and enabling/disabling accounts. Disabling revokes active refresh tokens. Platform admins and accounts awaiting activation cannot be disabled through this control.
- Granting and revoking platform-admin access. Self-revocation and removal of the last platform administrator are blocked.
- Updating marketing lead statuses.
- Viewing platform audit events for supported mutations.
- Editing plan barber limits and feature entitlements using the existing subscription-plan update endpoint. A limit below current active barber counts is rejected by the existing subscription API.

## Audience-specific branding

The existing shop_branding table, logo storage and legacy shared appearance endpoints remain in place. Migration 043 adds shop_branding_audience_backgrounds for independent CUSTOMER, BARBER and ADMIN backgrounds. If an audience override is absent, the existing shared background is used. Shop logos remain shared and continue to use the existing upload and asset endpoints.

Supported background types are COLOR, GRADIENT and IMAGE. Images are limited to PNG/JPEG/WebP and 2 MB; wash is constrained to 0–95. Shop admins can edit the three audience backgrounds from the existing workspace. The workspace loads the correct background based on the signed-in role and selected shop.

## Security and data isolation

- Platform routes retain the existing authenticate, requireRole('ADMIN') and explicit platform-admin membership middleware.
- Branding writes retain the existing shop-admin membership middleware and shop scope.
- Public branding reads only return data for active shops.
- Data-rights request updates remain constrained to a shop-admin membership for the request's shop.
- Existing logo and shared branding endpoints are not renamed or removed.

## Release notes

1. Apply the new migration with the existing npm run db:migrate release step.
2. The initial platform administrator continues to be provisioned through the existing operator-protected /api/operator/platform-admins endpoint.
3. For a newly created shop owner, the platform console displays a one-time activation token. Share it privately with that owner; do not put it in public support tickets or logs.
4. This PR does not deploy the application or run paid Render infrastructure changes.