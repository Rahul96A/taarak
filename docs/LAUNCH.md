# Play Store launch: status and remaining steps

_Updated 9 December 2026._

## Already live

| Piece | Where |
|---|---|
| Production API (Azure Container Apps, scales 0–2) | `https://taarak-api.salmongrass-d23275af.centralindia.azurecontainerapps.io` |
| Account deletion page (Play requirement) | `https://taarak-api.salmongrass-d23275af.centralindia.azurecontainerapps.io/account-deletion` |
| Website and privacy policy (GitHub Pages, built from `store/privacy-policy.md`) | `https://rahul96a.github.io/taarak/` and `https://rahul96a.github.io/taarak/privacy/` |
| Google Cloud project | `taarak-prod-dd7214` |
| Play Developer API service account | `taarak-play@taarak-prod-dd7214.iam.gserviceaccount.com` (its key is stored only as an Azure secret and outside the repo) |
| Pub/Sub push service account | `taarak-push@taarak-prod-dd7214.iam.gserviceaccount.com` |

The production API runs with `NODE_ENV=production` and `PLAY_MODE=google`. Dev and demo sign-in are off. Payment notifications without a valid Google token are rejected. Reports go to their own private storage account.

Production has its own Postgres login and database, `taarak_prod`. The demo server now uses a separate `taarak_demo` login. Neither login can connect to the other's database.

Azure jobs:
- `taarak-prod-migrate` and `taarak-prod-import-cities` have run.
- `taarak-prod-reconcile` runs every 6 hours.

The demo server and its APK are unchanged.

## Remaining, in order

### 1. Google sign-in client (blocks the release AAB)

1. Open Google Cloud Console for project `taarak-prod-dd7214`.
2. Go to *Google Auth Platform → Branding*:
   - App name: **Taarak**
   - Support email: your address
   - Home page: `https://rahul96a.github.io/taarak/`
   - Privacy policy: `https://rahul96a.github.io/taarak/privacy/`
3. Under *Audience*, choose **External** and publish the app. The `openid`, `email` and `profile` scopes need no verification.
4. Under *Clients → Create client*, choose **Web application** and name it `Taarak server`. Copy the client ID.
5. Put the client ID in `backend/.env.azure-prod` as `GOOGLE_WEB_CLIENT_ID=…`, then update the API and its jobs:

```powershell
$ID = "<web-client-id>.apps.googleusercontent.com"
az containerapp update -g taarak-demo-rg -n taarak-api --set-env-vars "GOOGLE_OAUTH_CLIENT_IDS=$ID"
foreach ($j in "taarak-prod-migrate","taarak-prod-import-cities","taarak-prod-reconcile") { az containerapp job update -g taarak-demo-rg -n $j --set-env-vars "GOOGLE_OAUTH_CLIENT_IDS=$ID" }
```

### 2. Release AAB pointed at production

Run this from `apps/mobile/android`. To sign during the build, add the upload-key properties from [RELEASE.md](RELEASE.md#2a-sign-during-the-build-recommended).

```powershell
.\gradlew bundleRelease "-PTAARAK_API_BASE_URL=https://taarak-api.salmongrass-d23275af.centralindia.azurecontainerapps.io" "-PTAARAK_GOOGLE_WEB_CLIENT_ID=$ID" -PTAARAK_VERSION_CODE=10 -PTAARAK_VERSION_NAME=1.0.0
```

The output is `app/build/outputs/bundle/release/app-release.aab`.

### 3. Play developer account (owner only)

Sign up at play.google.com/console/signup. You pay a one-time US$25 and Google verifies your identity.

### 4. In Play Console ([PLAY_CONSOLE.md](PLAY_CONSOLE.md) has every field)

1. Create the app and upload the signed AAB to *Internal testing*.
2. Copy the **App signing key SHA-1** from *App integrity*. In the same Google Cloud project, create two **Android** OAuth clients for package `app.taarak.kundali`: one with that SHA-1, one with your upload key's SHA-1.
3. Under *Users and permissions*, invite `taarak-play@taarak-prod-dd7214.iam.gserviceaccount.com` with *View financial data* and *Manage orders and subscriptions*.
4. Create the ₹100 product `kundali_pdf_export`.
5. Fill in the store listing, data safety, content rating and app access. The answers are in `store/`.

### 5. Payment notifications (needs Google Cloud billing)

The project's billing account is closed, and Pub/Sub needs one linked. Once billing is open, run:

```sh
gcloud config set project taarak-prod-dd7214
gcloud services enable pubsub.googleapis.com
gcloud pubsub topics create play-rtdn
gcloud pubsub topics add-iam-policy-binding play-rtdn --member=serviceAccount:google-play-developer-notifications@system.gserviceaccount.com --role=roles/pubsub.publisher
gcloud pubsub subscriptions create play-rtdn-push --topic=play-rtdn \
  --push-endpoint=https://taarak-api.salmongrass-d23275af.centralindia.azurecontainerapps.io/v1/billing/rtdn \
  --push-auth-service-account=taarak-push@taarak-prod-dd7214.iam.gserviceaccount.com \
  --push-auth-token-audience=https://taarak-api.salmongrass-d23275af.centralindia.azurecontainerapps.io \
  --ack-deadline=30 --min-retry-delay=10s --max-retry-delay=600s
```

Then set the topic `projects/taarak-prod-dd7214/topics/play-rtdn` in *Monetization setup*. Until this is done, the 6-hourly reconcile job and the app's *Check again* button resolve pending payments and refunds.

### 6. Publisher details

The privacy policy marks the publisher name, address, contact email and Grievance Officer as *to be completed*. Fill them in `store/privacy-policy.md` and push; the website rebuilds on its own. Then show the contact address on the deletion page:

```powershell
az containerapp update -g taarak-demo-rg -n taarak-api --set-env-vars "PRIVACY_CONTACT_EMAIL=<address>"
```

Use the same address as the listing's contact email in `store/listing-en.md`.

### 7. Closed test, then production

A new personal developer account needs at least 12 testers opted in for 14 days before it can apply for production access. After that, promote the build to Production for India.
