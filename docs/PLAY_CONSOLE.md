# Play Console setup and purchase testing

> Launch status and the remaining steps in order: [LAUNCH.md](LAUNCH.md).

## 1. Create the app

1. In Play Console, choose *Create app*. Set the name to **Taarak – Kundali & Astrology**, the default language to English (India) – en-IN, *App*, *Free*, and accept the declarations.
2. Under *Test and release → Internal testing*, upload the signed `app-release.aab` (see [RELEASE.md](RELEASE.md)) and accept Play App Signing.
   - The package name **`app.taarak.kundali`** is now permanent.
   - You can't create in-app products until an AAB that includes the Billing Library has been uploaded. This one does: `com.android.billingclient:billing:8.3.0` adds the `BILLING` permission.
3. Complete *App content*:
   - Privacy policy: `https://rahul96a.github.io/taarak/privacy/` (published from `store/privacy-policy.md` by `.github/workflows/pages.yml`).
   - App access: give the reviewer a test Google account or the steps they need.
   - Ads: **No ads**.
   - Content rating: run the IARC questionnaire. Taarak has user-to-user chat; it has no gambling and no violence.
   - Target audience: **18+**.
   - Data safety: copy the answers from `store/data-safety.md`.
   - Government apps: No.
   - Financial features: None.
   - Health: None.
   - Account deletion URL: `https://taarak-api.salmongrass-d23275af.centralindia.azurecontainerapps.io/account-deletion`.
4. Under *Store presence → Main store listing*, use the copy in `store/listing-en.md`, then add Hindi (hi-IN) from `store/listing-hi.md`. Upload:
   - `store/graphics/play-icon-512.png`
   - `store/graphics/feature-graphic-1024x500.png`
   - the phone screenshots in `store/screenshots/`

## 2. Create the ₹100 product

Go to *Monetize with Play → Products → One-time products → Create one-time product*.

| Field | Value |
|---|---|
| Product ID | `kundali_pdf_export` (exact; you can't change it later) |
| Name | Kundali PDF report |
| Description | Unlocks the detailed PDF of one saved Kundali: download and share it any time, on any device you sign in to. |
| Purchase option | ID `buy`, type **Buy** (not rent) |
| Price | India: **INR 100.00**. Prices in India include taxes. |
| Availability | India. If you add other countries, Play converts the price; the app always shows the price Play returns. |
| Multi-quantity | Off |

Then **Activate** the product.

Play has no "consumable" switch. A product becomes consumable because the backend calls `purchases.products.consume` after it has saved the unlock. Consuming it lets the same user buy the PDF of another Kundali later; each purchase is bound to one Kundali through `obfuscatedProfileId`.

## 3. Connect the backend

- Invite the API's service account and give it the financial-data and order-management permissions ([DEPLOY.md §1](DEPLOY.md#1-project-and-service-accounts)).
- Set up real-time developer notifications on the `play-rtdn` topic ([DEPLOY.md §7](DEPLOY.md#7-real-time-developer-notifications-pending-payments-and-refunds)) and click *Send test notification*.
- In *Monetization setup*, keep **Voided purchases** notifications enabled.

## 4. License testers

1. Open *Settings → License testing*. Add the Gmail addresses of your testers, set *License response* to **RESPOND_NORMALLY**, and save.
2. Open *Internal testing → Testers*. Create an email list with the same accounts, then share the opt-in link. Each tester opens the link, accepts, and installs Taarak from Play.
3. In the Play purchase sheet, license testers see test payment methods instead of real cards:
   - **Test card, always approves**: normal purchase
   - **Test card, always declines**: declined payment
   - **Slow test card, approves after a few minutes**: **pending** payment that then completes
   - **Slow test card, declines after a few minutes**: pending payment that then fails

   Testers aren't charged. Test orders appear in *Order management* marked as test orders.

## 5. Acceptance test with a license tester (owner to run)

Use an Internal-testing install signed in with a license-tester account. The backend must run with `PLAY_MODE=google`.

| # | Step | Expected |
|---|---|---|
| 1 | Sign in. Create **Kundali A** and **Kundali B**. | Both charts open free. Each shows Lagna, Moon sign, Nakshatra and pada, planet positions, D1/D9 charts and dasha. |
| 2 | Open A → *Export PDF*. | The sheet shows the price from Play (₹100.00) and lists what the purchase unlocks. |
| 3 | Tap *Buy*, choose *Test card, always approves*. As soon as Play says payment succeeded, swipe the app away. | Play charges once. |
| 4 | Reopen Taarak and open A. | On reopen, the app sends the purchase to the server, which verifies it and saves the unlock before consuming it. A shows **Download PDF** and **Share PDF**; tapping Download opens the PDF. No second charge. |
| 5 | Uninstall. Reinstall from Play, sign in with the same account and open A. | Download PDF is available with no new purchase; the server restores the unlock for the account. |
| 6 | Open B. | B still shows **₹100.00 · Export PDF**. |
| 7 | Buy B's PDF with *Slow test card, approves after a few minutes*. | B shows *Payment pending* and no download. After a few minutes the server receives the notification, B unlocks, and the purchase is consumed. |
| 8 | In Play Console → *Order management*, find B's test order → *Refund* (tick *Remove entitlement*). | Within minutes (or at the next reconcile job), B returns to ₹100 and the PDF can't be downloaded. |
| 9 | Turn on airplane mode while a download is in progress, then turn it off and tap *Retry download*. | The download completes with no new purchase. |
| 10 | Sign in on a second device with a **different** account. | A doesn't appear. Requesting `/v1/kundalis/<A-id>/pdf` with the second account's token returns 404. |
| 11 | Double-tap *Buy* quickly. | Only one Play sheet opens. |

`tools/qa/accept.py` runs this whole table on an emulator against the backend's test Play API (`PLAY_MODE=fake`). It simulates pending payments and refunds with Play-format RTDN messages. That run checks the app and server logic. Only a run with a license tester on real Google Play checks the Play side: the purchase sheet, test cards, `purchases.products.get`/`consume`, real RTDN delivery, and Order-management refunds. The owner must do that run.

## 6. Going to production

1. Promote the build: Internal → Closed testing (at least 12 testers for 14 days if this is a new personal developer account) → Production.
2. Countries: India.
3. Before release, check that `TAARAK_API_BASE_URL` points at production and that the backend has `NODE_ENV=production`.
