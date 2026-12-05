# BarberPro Android app and Google Play release

The app in `android/` is a Trusted Web Activity: it opens `https://<your host>/app` full screen using the browser on the phone. Web deployments update the app without a new store release. Package name: `ai.barberpro.app` (it cannot be changed after the first upload).

## 1. Choose the production hostname
Use an HTTPS domain you control that serves the workspace. In GitHub: Settings → Secrets and variables → Actions → Variables → `BARBERPRO_HOST` (for example `app.yourdomain.in`, no `https://`). Without it, CI builds a debug APK pointing at a placeholder that will not load.

## 2. Create the upload key (once, on your own computer)

    keytool -genkeypair -v -keystore upload.jks -alias upload -keyalg RSA -keysize 2048 -validity 10000
    base64 -w0 upload.jks      # macOS: base64 -i upload.jks

Add Actions **secrets** `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`. Keep a private backup. Never commit the keystore.

## 3. Build
Actions → Android build → Run workflow (on `main`). Download `barberpro-android-release` and upload the `.aab` to Play Console.

## 4. Link the site and the app
In Play Console → App integrity, copy the **app signing key** SHA-256 fingerprint. Set `ANDROID_CERT_SHA256` on the web service (add the upload key fingerprint too, comma separated, for locally installed builds). Check `https://<host>/.well-known/assetlinks.json`. Until it verifies, the app shows a browser address bar.

## 5. Store listing
Graphics are in `android/play-listing/` (replace with your own branding if wanted). Add at least two phone screenshots from the real app.

- Short description: Book appointments, follow the queue and manage your barber shop.
- Full description: BarberPro brings customers, barbers and shop owners into one workspace: appointment booking, queue, deposits, reminders and shop management.

## 6. Resolve before submitting
- **Privacy policy:** publish one at a public URL. None is included.
- **Account deletion:** Play requires apps with sign-up to offer deletion from inside the app and from a web link. Confirm the existing data-rights request covers every account.
- **Subscriptions:** Play's payments policy generally requires Play Billing for digital subscriptions sold in an app. Haircuts and deposits are real-world services, but shop-owner SaaS plans paid through Razorpay need a policy review (or must not be sold inside the app).
- **Data safety form and content rating:** declare what the app and its providers collect.
- **Reviewer access:** provide a test login that works without a one-time code.
- **Testing:** new personal developer accounts must run a closed test (12 testers for 14 days) before production access.
- Test sign-in, booking, UPI and card payment, logo upload and the back button on a real phone.

Policies change; confirm each item in Play Console.
