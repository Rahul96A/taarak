# Backend deployment (Google Cloud)

To run it on Azure's free tier instead, see [DEPLOY-AZURE.md](DEPLOY-AZURE.md).

The API is a stateless Node 24 container (`backend/Dockerfile`). The reference setup is:

| Piece | Service |
|---|---|
| API | Cloud Run, region `asia-south1` (Mumbai) |
| Database | Cloud SQL for PostgreSQL 16, private IP |
| PDF storage | Private Cloud Storage bucket. Uniform access, public access prevention on, no public URLs. |
| Secrets | Secret Manager |
| Play purchase events (RTDN) | Pub/Sub topic with an authenticated push subscription to `/v1/billing/rtdn` |
| Refund reconciliation | Cloud Scheduler calls `/internal/jobs/reconcile` every 6 hours with OIDC |

Replace the `<…>` placeholders throughout.

## 1. Project and service accounts

```sh
PROJECT=<gcp-project-id>
REGION=asia-south1
gcloud config set project $PROJECT
gcloud services enable run.googleapis.com sqladmin.googleapis.com secretmanager.googleapis.com \
  pubsub.googleapis.com cloudscheduler.googleapis.com artifactregistry.googleapis.com \
  androidpublisher.googleapis.com

# Runtime identity of the API
gcloud iam service-accounts create taarak-api
API_SA=taarak-api@$PROJECT.iam.gserviceaccount.com

# Identity that Pub/Sub push and Cloud Scheduler use to call the API
gcloud iam service-accounts create taarak-push
PUSH_SA=taarak-push@$PROJECT.iam.gserviceaccount.com
```

**Play Developer API access.** In Play Console go to *Users and permissions → Invite new users* and add `$API_SA`. Give it access to the Taarak app with these permissions:

- *View financial data, orders, and cancellation survey responses*
- *Manage orders and subscriptions*

The API uses them to call `purchases.products.get`, `purchases.products.consume`, `voidedpurchases.list` and `orders.refund`. On Cloud Run the attached service account is used, so leave `PLAY_SERVICE_ACCOUNT_KEY_FILE` unset and no JSON key is created.

## 2. Database

```sh
gcloud sql instances create taarak-db --database-version=POSTGRES_16 --region=$REGION \
  --tier=db-custom-1-3840 --network=default --no-assign-ip --backup --enable-point-in-time-recovery
gcloud sql databases create taarak --instance=taarak-db
gcloud sql users create taarak --instance=taarak-db --password="$(openssl rand -base64 30)"
```

The `DATABASE_URL` secret then holds `postgres://taarak:<password>@<private-ip>:5432/taarak?sslmode=require`.

## 3. Private PDF bucket

```sh
gcloud storage buckets create gs://<bucket> --location=$REGION --uniform-bucket-level-access \
  --public-access-prevention
gcloud storage buckets add-iam-policy-binding gs://<bucket> \
  --member=serviceAccount:$API_SA --role=roles/storage.objectAdmin
```

PDFs are written under `reports/<userId>/<kundaliId>/…`. Only the API reads them, and it streams a file only to the signed-in owner of a report that has an active unlock. The bucket never hands out signed or public URLs. Deleting an account deletes the user's whole prefix.

## 4. Secrets

Generate each secret once and store it in Secret Manager. Never put secrets in env files, CI logs or the repo.

```sh
printf '%s' "$(openssl rand -base64 48)" | gcloud secrets create JWT_SECRET --data-file=-
printf '%s' "$(openssl rand -base64 32)" | gcloud secrets create DATA_ENCRYPTION_KEY --data-file=-
printf '%s' "$(openssl rand -base64 48)" | gcloud secrets create ACCOUNT_ID_HMAC_SECRET --data-file=-
printf '%s' 'postgres://…'              | gcloud secrets create DATABASE_URL --data-file=-
for s in JWT_SECRET DATA_ENCRYPTION_KEY ACCOUNT_ID_HMAC_SECRET DATABASE_URL; do
  gcloud secrets add-iam-policy-binding $s --member=serviceAccount:$API_SA --role=roles/secretmanager.secretAccessor
done
```

> `DATA_ENCRYPTION_KEY` encrypts stored purchase tokens and chat messages. `ACCOUNT_ID_HMAC_SECRET` derives the `obfuscatedAccountId` attached to Play purchases. If either is lost or rotated without a migration, stored chats can't be read and pending purchases can't be matched to users. Back both up securely.

## 5. Build and deploy

```sh
gcloud artifacts repositories create taarak --repository-format=docker --location=$REGION
IMAGE=$REGION-docker.pkg.dev/$PROJECT/taarak/api:$(git rev-parse --short HEAD)
gcloud builds submit backend --tag $IMAGE

gcloud run deploy taarak-api --image=$IMAGE --region=$REGION --service-account=$API_SA \
  --network=default --subnet=default --vpc-egress=private-ranges-only \
  --allow-unauthenticated --min-instances=0 --max-instances=10 --memory=1Gi --cpu=1 \
  --set-secrets=JWT_SECRET=JWT_SECRET:latest,DATA_ENCRYPTION_KEY=DATA_ENCRYPTION_KEY:latest,ACCOUNT_ID_HMAC_SECRET=ACCOUNT_ID_HMAC_SECRET:latest,DATABASE_URL=DATABASE_URL:latest \
  --set-env-vars=NODE_ENV=production,LOG_LEVEL=info,PLAY_MODE=google,PLAY_PACKAGE_NAME=app.taarak.kundali,PLAY_PRODUCT_ID=kundali_pdf_export,STORAGE_MODE=gcs,GCS_BUCKET=<bucket>,PUBLIC_BASE_URL=https://api.<your-domain>,GOOGLE_OAUTH_CLIENT_IDS=<web-client-id>.apps.googleusercontent.com,MODERATOR_EMAILS=<moderator@your-domain>,PUSH_AUDIENCE=https://api.<your-domain>,PUSH_SERVICE_ACCOUNT_EMAIL=$PUSH_SA
```

`--allow-unauthenticated` only means that Cloud Run IAM lets requests through. Every `/v1` endpoint except `/v1/config` and the `/v1/auth/*` sign-in endpoints needs a Taarak access token. The public `/account-deletion` page and `/healthz` also need no token. `/v1/billing/rtdn` and `/internal/jobs/*` need a Google OIDC token issued to `$PUSH_SA` for `PUSH_AUDIENCE`.

Map `api.<your-domain>` to the service with `gcloud run domain-mappings create` or a load balancer. The Android release build reads it from `TAARAK_API_BASE_URL`.

In production the server refuses to start if any of these hold:

- dev login is enabled
- the fake Play mode is selected
- PGlite is configured
- local storage is configured
- the push audience or the OAuth client IDs are missing

## 6. Migrations and city data

Run migrations as a one-off Cloud Run job before routing traffic to a new revision:

```sh
gcloud run jobs create taarak-migrate --image=$IMAGE --region=$REGION --service-account=$API_SA \
  --network=default --subnet=default --vpc-egress=private-ranges-only \
  --set-secrets=DATABASE_URL=DATABASE_URL:latest,JWT_SECRET=JWT_SECRET:latest,DATA_ENCRYPTION_KEY=DATA_ENCRYPTION_KEY:latest,ACCOUNT_ID_HMAC_SECRET=ACCOUNT_ID_HMAC_SECRET:latest \
  --command=node --args=dist/src/db/migrate-cli.js
gcloud run jobs execute taarak-migrate --region=$REGION --wait
```

To load the birthplace database (GeoNames `cities1000`, CC BY 4.0), download these three files from <https://download.geonames.org/export/dump/> into a folder:

- `cities1000.zip`
- `admin1CodesASCII.txt`
- `countryInfo.txt`

Then run the importer once from a machine that can reach the database, for example through the Cloud SQL Auth Proxy. It is idempotent and refreshes the tables:

```sh
cd backend && npm ci && npm run build
DATABASE_URL=postgres://… node dist/scripts/import-geonames.js --dir <folder>
```

## 7. Real-time developer notifications (pending payments and refunds)

```sh
gcloud pubsub topics create play-rtdn
# Allow Google Play to publish to the topic
gcloud pubsub topics add-iam-policy-binding play-rtdn \
  --member=serviceAccount:google-play-developer-notifications@system.gserviceaccount.com --role=roles/pubsub.publisher
gcloud pubsub subscriptions create play-rtdn-push --topic=play-rtdn \
  --push-endpoint=https://api.<your-domain>/v1/billing/rtdn \
  --push-auth-service-account=$PUSH_SA --push-auth-token-audience=https://api.<your-domain> \
  --ack-deadline=30 --min-retry-delay=10s --max-retry-delay=600s
```

Then in Play Console go to *Monetize with Play → Monetization setup → Real-time developer notifications*:

- Topic name: `projects/<gcp-project-id>/topics/play-rtdn`
- Notification content: *All notifications*. This includes voided purchases, which revoke refunded reports.
- Click *Send test notification* to check the endpoint.

## 8. Reconciliation job

This is a safety net for missed notifications. It lists voided purchases from the last 30 days and revokes their unlocks. It also re-checks purchases still pending or not yet consumed.

```sh
gcloud scheduler jobs create http taarak-reconcile --location=$REGION --schedule="0 */6 * * *" \
  --uri=https://api.<your-domain>/internal/jobs/reconcile --http-method=POST \
  --oidc-service-account-email=$PUSH_SA --oidc-token-audience=https://api.<your-domain>
```

## 9. Logging rules

The logger (pino) has an allow-list of request fields. It records the request id, method, route pattern (never the concrete URL), status and latency. Error logs carry the error code and stack frames, never the message text.

Names, birth dates, times, places, emails, chat text, purchase tokens, auth headers and keys are redacted, and a test checks this (`test/api.test.ts`, "keeps sensitive values out of logs").

Don't add `console.log` calls or raise `LOG_LEVEL` to `debug` in production.

## 10. Running locally

```sh
cd backend
npm ci
# Local dev: embedded Postgres (PGlite), fake Play, dev sign-in
export DATABASE_URL=pglite:.data/devdb JWT_SECRET=$(openssl rand -base64 48) \
  DATA_ENCRYPTION_KEY=$(openssl rand -base64 32) ACCOUNT_ID_HMAC_SECRET=$(openssl rand -base64 48) \
  PLAY_MODE=fake DEV_LOGIN_ENABLED=true MODERATOR_EMAILS=mod@example.test
npx tsx scripts/import-geonames.ts --dir .data/geonames   # once
npm run dev
```
