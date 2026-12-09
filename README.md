# Taarak – Kundali & Astrology (तारक)

An Android app for India. It makes free Vedic birth charts in English and Hindi, sells a ₹100 PDF report per chart through Google Play, and offers consultations with astrologers by booked text chat.

```
apps/mobile/   React Native 0.88.2 app (strict TypeScript, New Architecture, Hermes)
  specs/        TurboModule specs: Play Billing, private files, platform (Keystore, Google sign-in)
  android/      Native Kotlin modules, Gradle build (qa / release), icons
backend/        Fastify 5 API on Node 24 (strict TypeScript), PostgreSQL, Play Developer API
  migrations/   SQL migrations
  src/astro/    Chart engine (astronomy-engine, Lahiri ayanamsa)
  src/billing/  Purchase verification, unlocks, RTDN, refunds, reconciliation
  src/pdf/      PDF renderer (pdfkit + Noto Sans / Noto Sans Devanagari)
docs/           DEPLOY, RELEASE (signing), PLAY_CONSOLE (product + testing), ACCURACY
store/          Listing copy (en, hi), privacy policy, Data safety answers, graphics, screenshots
tools/          Icon and store-graphic generator
```

## Try the demo

Download the APK from [Releases](../../releases/latest) and install it on an Android 7.0+ phone (allow installs from your browser or file manager when Android asks). Tap **Try the demo**.

- It talks to a demo server on Azure. Each phone gets its own random test account, so testers can't see each other's Kundalis.
- The ₹100 PDF purchase is **simulated**: no Google Play, no money charged. The test build shows a "TEST BILLING" label.
- Signing out starts a new demo account, and demo data may be reset at any time. Use sample birth details.

This is a test build (`app.taarak.kundali.qa`), separate from the Play Store version. The server setup is in [docs/DEPLOY-AZURE.md](docs/DEPLOY-AZURE.md), with `PLAY_MODE=fake` and `DEMO_LOGIN_ENABLED=true`.

## Requirements

- Node 24.20, npm 11
- JDK 17
- Android SDK: platform 36, build-tools 36.1.0, NDK 28.2.13676358, CMake 3.22.1

Every dependency is pinned to an exact version, and both `package-lock.json` files are committed. Use `npm ci`.

## Run locally

Backend: embedded PostgreSQL (PGlite), test Play API and dev sign-in. Fetching the GeoNames files is covered in [docs/DEPLOY.md §10](docs/DEPLOY.md#10-running-locally).

```sh
cd backend && npm ci
cp .env.example .env.dev      # then fill in the three generated secrets
npx tsx --env-file=.env.dev scripts/import-geonames.ts --dir .data/geonames   # once
npx tsx --env-file=.env.dev src/server.ts                    # listens on :8787
```

App: the QA build talks to the host machine as seen from the Android emulator (`10.0.2.2`):

```sh
cd apps/mobile && npm ci
cd android && ./gradlew assembleQa -PTAARAK_QA_BILLING_MODE=fake -PTAARAK_QA_API_BASE_URL=http://10.0.2.2:8787
adb install -r app/build/outputs/apk/qa/app-qa.apk
```

Emulator acceptance run (test billing):

```sh
python tools/qa/seed.py
python tools/qa/accept.py
python tools/qa/check16k.py <apk>
```

## Tests

```sh
cd backend && npm run typecheck && npm test        # API, billing state machine, chart accuracy, log redaction
cd apps/mobile && npm run typecheck && npx jest    # date/time parsing, purchase flow, shared chart code
```

## How the ₹100 PDF purchase works

1. Before opening the Play sheet, the app calls `POST /v1/billing/prepare`. The server refuses if the report is already unlocked or pending. Otherwise it returns `obfuscatedAccountId` (an HMAC of the user id) and `obfuscatedProfileId` (the Kundali id). Both are attached to the Play purchase.
2. After Play reports a purchase, the app sends the token to `POST /v1/billing/verify`. The server:
   - calls `purchases.products.get`;
   - checks the product, the account and the Kundali;
   - **in one transaction**, saves the purchase (keyed by token hash) and the unlock (one active unlock per Kundali);
   - only then consumes the purchase through the Play Developer API.

   A second purchase for an already-unlocked report is recorded as a duplicate and refunded automatically.
3. Retries are safe:
   - Taps are de-duplicated in the app.
   - Verification is idempotent per token.
   - On every launch and return to the foreground, the app re-sends unconsumed purchases (`queryPurchasesAsync`). This covers an app killed right after payment, pending payments that later complete, and reinstalls.
4. The PDF comes from the saved chart JSON and is stored privately. `GET /v1/kundalis/:id/pdf` returns 404 to anyone but the owner, and 402 until the report is unlocked. Downloads write to a temporary `.part` file and are checked for length, so an interrupted download can be retried for free.
5. Refunds and voided purchases come in through real-time developer notifications (Pub/Sub push, verified with OIDC) and a reconciliation job every 6 hours. Either one revokes the unlock.

## Docs

- [docs/DEPLOY.md](docs/DEPLOY.md): Cloud Run, Cloud SQL, private bucket, secrets, RTDN, reconcile job, migrations
- [docs/DEPLOY-AZURE.md](docs/DEPLOY-AZURE.md): Azure free tier: Container Apps, PostgreSQL flexible server, private Blob container, scheduled reconcile job
- [docs/RELEASE.md](docs/RELEASE.md): building, upload-key signing, target API and 16 KB checks
- [docs/PLAY_CONSOLE.md](docs/PLAY_CONSOLE.md): `kundali_pdf_export` product, license testers, acceptance test
- [docs/LAUNCH.md](docs/LAUNCH.md): what is live in production and the remaining Play Store steps, in order
- [docs/ACCURACY.md](docs/ACCURACY.md): ephemeris, ayanamsa, comparison with Swiss Ephemeris

## Licences and attributions

- astronomy-engine: MIT
- GeoNames data: CC BY 4.0. Attribution is shown on the app's Profile screen.
- Noto fonts: SIL OFL 1.1 (`backend/assets/fonts/OFL.txt`)
