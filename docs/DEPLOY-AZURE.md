# Backend deployment (Azure, free tier)

This guide runs the Taarak API on Azure at no cost for light traffic, using the commands of PowerShell on Windows. The Google Cloud guide ([DEPLOY.md](DEPLOY.md)) describes the same backend on Cloud Run.

## What is free, and for how long

| Piece | Azure service | Free allowance | After the free period |
|---|---|---|---|
| API | Container Apps, Consumption plan, scales to zero | Always free each month: 180,000 vCPU-seconds, 360,000 GiB-seconds, 2 million requests. With 0.25 vCPU and 0.5 GiB that is about 200 active hours a month. | Billed only above the grant |
| Migrations, city import, reconcile every 6 h | Container Apps jobs | Same monthly grant | Same |
| Database | Azure Database for PostgreSQL flexible server, Burstable B1ms, 32 GB | 12 months on a new Azure free account: 750 h/month, 32 GB storage, 32 GB backup | Pay-as-you-go. Check the price for Central India in the Azure pricing calculator; budget roughly US$15–20 a month. |
| PDF reports | Blob Storage, private container | 12 months: 5 GB LRS hot | A few rupees a month at this size |
| Container image | GitHub Container Registry | Free | Free |
| Logs | Log Analytics (created with the environment) | 5 GB ingested per month | Per GB above that |
| Play notifications | Google Cloud Pub/Sub (required by Google Play; there is no Azure option) | Pub/Sub free tier; RTDN traffic is tiny | Free at this volume |

Sources: [Container Apps billing](https://learn.microsoft.com/azure/container-apps/billing), [PostgreSQL on an Azure free account](https://learn.microsoft.com/azure/postgresql/flexible-server/how-to-deploy-on-azure-free-account), [Azure free services](https://azure.microsoft.com/pricing/free-services/). Free allowances change; check them when you sign up.

**Trade-offs of the free setup**

- **Cold starts.** The API scales to zero after about 5 minutes without requests. The first request after that takes a few seconds while a replica starts. Purchases are not affected: the app retries verification, and the server never loses an unlock. If cold starts bother users, set `--min-replicas 1`. That uses about 650,000 vCPU-seconds a month, above the free grant, so it is billed.
- **Database network.** The database accepts connections only from Azure services, over TLS with a 32-character password. A private network (VNet) is safer but adds a paid private DNS zone and more setup.

## 0. Before you start

1. Create an [Azure free account](https://azure.microsoft.com/free). It needs a card for identity checks; the free services above aren't charged.
2. Install the [Azure CLI](https://learn.microsoft.com/cli/azure/install-azure-cli-windows), then run:

```powershell
az login
```
```powershell
az extension add --name containerapp --upgrade
```
```powershell
az provider register --namespace Microsoft.App; az provider register --namespace Microsoft.OperationalInsights; az provider register --namespace Microsoft.DBforPostgreSQL; az provider register --namespace Microsoft.Storage
```

3. Put the repository on GitHub. Under *Actions*, run the **backend-image** workflow, or push a tag such as `api-v1.0.0`. It publishes `ghcr.io/<your-github-user>/taarak-api:1.0.0`.
4. Create a GitHub personal access token (classic) with only the `read:packages` scope. Azure uses it to pull the private image.

## 1. Names and secrets for this session

Run these in one PowerShell window and keep it open. Change the two `<unique>` parts; storage account names are 3–24 lowercase letters and digits, and both names must be unique across Azure.

```powershell
$RG = "taarak-rg"; $LOC = "centralindia"; $ENVN = "taarak-env"; $APP = "taarak-api"
$PG = "taarak-pg-<unique>"; $ST = "taarakreports<unique>"
$IMAGE = "ghcr.io/<your-github-user>/taarak-api:1.0.0"; $GHUSER = "<your-github-user>"
$GHTOKEN = [Net.NetworkCredential]::new('', (Read-Host "GitHub read:packages token" -AsSecureString)).Password
function New-Secret([int]$Bytes) { $b = New-Object byte[] $Bytes; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); [Convert]::ToBase64String($b) }
$PGPW = (New-Secret 32) -replace '[+/=]', ''
$JWT = New-Secret 48; $DEK = New-Secret 32; $HMAC = New-Secret 48
```

Save `$PGPW`, `$JWT`, `$DEK` and `$HMAC` in your password manager. `$DEK` encrypts purchase tokens and chat messages in the database; **if you lose it, they can't be decrypted**.

If the database step fails with `SkuNotAvailable` (B1ms not offered to your subscription in Central India), create only the database in `southindia`: run the `az postgres flexible-server create` command below with `-l southindia`. The API can stay in Central India.

## 2. Resource group, database and storage

```powershell
az group create -n $RG -l $LOC
```

```powershell
az postgres flexible-server create -g $RG -n $PG -l $LOC --tier Burstable --sku-name Standard_B1ms --storage-size 32 --version 17 --admin-user taarakadmin --admin-password $PGPW --public-access 0.0.0.0 --backup-retention 7 --yes
```

`--public-access 0.0.0.0` adds the firewall rule that admits only Azure services. Then create the database:

```powershell
az postgres flexible-server db create -g $RG --server-name $PG --name taarak
```
```powershell
$DBURL = "postgres://taarakadmin:$PGPW@$PG.postgres.database.azure.com:5432/taarak?sslmode=verify-full"
```

Storage for the PDFs. Public blob access is turned off for the whole account, so a report can only be fetched through the API, which checks the owner:

```powershell
az storage account create -g $RG -n $ST -l $LOC --sku Standard_LRS --kind StorageV2 --min-tls-version TLS1_2 --allow-blob-public-access false --https-only true
```
```powershell
$STCONN = az storage account show-connection-string -g $RG -n $ST --query connectionString -o tsv
```
```powershell
az storage container create -n reports --connection-string $STCONN --public-access off
```

## 3. Container Apps environment and the API address

```powershell
az containerapp env create -g $RG -n $ENVN -l $LOC
```
```powershell
$FQDN = "$APP." + (az containerapp env show -g $RG -n $ENVN --query properties.defaultDomain -o tsv); $API = "https://$FQDN"; $API
```

`$API` is the address the app and Google will call, for example `https://taarak-api.happyriver-1234.centralindia.azurecontainerapps.io`. You can add your own domain later with a free managed certificate (see section 8).

## 4. Google side: Play access and payment notifications

Google Play only sends payment notifications through Google Cloud Pub/Sub, and only a Google service account can call the Play Developer API. You can do this part in [Google Cloud Shell](https://shell.cloud.google.com) in the browser.

1. Create a Google Cloud project and link a billing account. Pub/Sub requires one; this traffic stays within its free tier.
2. In Cloud Shell:

```sh
PROJECT=<gcp-project-id>
API_URL=<the $API value from step 3>
gcloud config set project $PROJECT
gcloud services enable androidpublisher.googleapis.com pubsub.googleapis.com iam.googleapis.com
gcloud iam service-accounts create taarak-play
gcloud iam service-accounts create taarak-push
gcloud iam service-accounts keys create taarak-play.json --iam-account=taarak-play@$PROJECT.iam.gserviceaccount.com
gcloud pubsub topics create play-rtdn
gcloud pubsub topics add-iam-policy-binding play-rtdn \
  --member=serviceAccount:google-play-developer-notifications@system.gserviceaccount.com --role=roles/pubsub.publisher
gcloud pubsub subscriptions create play-rtdn-push --topic=play-rtdn \
  --push-endpoint=$API_URL/v1/billing/rtdn \
  --push-auth-service-account=taarak-push@$PROJECT.iam.gserviceaccount.com --push-auth-token-audience=$API_URL \
  --ack-deadline=30 --min-retry-delay=10s --max-retry-delay=600s
```

   Download `taarak-play.json` from Cloud Shell (*More → Download*), save it as `C:\secure\taarak-play.json`, then delete it from Cloud Shell. If key creation is refused, your Google organization blocks service-account keys (`iam.disableServiceAccountKeyCreation`); an organization admin can grant an exception for this project.

3. In Play Console, go to *Users and permissions → Invite new users*. Invite `taarak-play@<gcp-project-id>.iam.gserviceaccount.com` to the Taarak app with *View financial data, orders, and cancellation survey responses* and *Manage orders and subscriptions*.
4. In *Monetize with Play → Monetization setup → Real-time developer notifications*, set the topic to `projects/<gcp-project-id>/topics/play-rtdn` and choose *All notifications*. Wait until the API is running (step 6) before you click *Send test notification*.

Back in PowerShell:

```powershell
$PLAYKEY = [Convert]::ToBase64String([IO.File]::ReadAllBytes("C:\secure\taarak-play.json")); $PUSHSA = "taarak-push@<gcp-project-id>.iam.gserviceaccount.com"
```

## 5. Settings shared by the API and the jobs

Fill in your Google web OAuth client ID ([RELEASE.md](RELEASE.md) explains the OAuth clients) and the moderator email addresses:

```powershell
$SECRETS = @("database-url=$DBURL", "jwt-secret=$JWT", "data-key=$DEK", "hmac-secret=$HMAC", "storage-conn=$STCONN", "play-key=$PLAYKEY")
$ENVS = @("NODE_ENV=production", "LOG_LEVEL=info", "PLAY_MODE=google", "PLAY_PACKAGE_NAME=app.taarak.kundali", "PLAY_PRODUCT_ID=kundali_pdf_export",
  "STORAGE_MODE=azure", "AZURE_STORAGE_CONTAINER=reports", "PUBLIC_BASE_URL=$API", "PUSH_AUDIENCE=$API", "PUSH_SERVICE_ACCOUNT_EMAIL=$PUSHSA",
  "GOOGLE_OAUTH_CLIENT_IDS=<web-client-id>.apps.googleusercontent.com", "MODERATOR_EMAILS=<moderator@your-domain>",
  "DATABASE_URL=secretref:database-url", "JWT_SECRET=secretref:jwt-secret", "DATA_ENCRYPTION_KEY=secretref:data-key",
  "ACCOUNT_ID_HMAC_SECRET=secretref:hmac-secret", "AZURE_STORAGE_CONNECTION_STRING=secretref:storage-conn", "PLAY_SERVICE_ACCOUNT_KEY_B64=secretref:play-key")
$REG = @("--registry-server", "ghcr.io", "--registry-username", $GHUSER, "--registry-password", $GHTOKEN)
```

Secrets are stored as Container Apps secrets and reach the container only as environment variables. The API never logs them; a configuration error names the variable, not its value.

## 6. Create the database tables, import cities, start the API

Migrations job (run it again after every release that adds a migration):

```powershell
az containerapp job create -g $RG -n taarak-migrate --environment $ENVN --trigger-type Manual --replica-timeout 1800 --replica-retry-limit 0 --parallelism 1 --replica-completion-count 1 --image $IMAGE @REG --cpu 0.25 --memory 0.5Gi --secrets @SECRETS --env-vars @ENVS --command node --args dist/src/db/migrate-cli.js
```
```powershell
az containerapp job start -g $RG -n taarak-migrate
```

City data (GeoNames, about 170,000 places, once). It downloads the files from download.geonames.org and takes 10–30 minutes:

```powershell
az containerapp job create -g $RG -n taarak-import-cities --environment $ENVN --trigger-type Manual --replica-timeout 7200 --replica-retry-limit 0 --parallelism 1 --replica-completion-count 1 --image $IMAGE @REG --cpu 0.5 --memory 1Gi --secrets @SECRETS --env-vars @ENVS --command node --args dist/scripts/import-geonames.js
```
```powershell
az containerapp job start -g $RG -n taarak-import-cities
```

Check that both jobs show `Succeeded`:

```powershell
az containerapp job execution list -g $RG -n taarak-migrate -o table; az containerapp job execution list -g $RG -n taarak-import-cities -o table
```

The API:

```powershell
az containerapp create -g $RG -n $APP --environment $ENVN --image $IMAGE @REG --target-port 8080 --ingress external --min-replicas 0 --max-replicas 2 --cpu 0.25 --memory 0.5Gi --secrets @SECRETS --env-vars @ENVS
```
```powershell
Invoke-RestMethod "$API/healthz"
```

It should return `ok : True`. Then click *Send test notification* in Play Console (step 4.4).

## 7. Reconcile job every 6 hours

This pass applies refunds that Play reports, consumes purchases whose consume call failed, and settles pending payments in case a notification was missed. The schedule is in UTC.

```powershell
az containerapp job create -g $RG -n taarak-reconcile --environment $ENVN --trigger-type Schedule --cron-expression "0 */6 * * *" --replica-timeout 900 --replica-retry-limit 1 --parallelism 1 --replica-completion-count 1 --image $IMAGE @REG --cpu 0.25 --memory 0.5Gi --secrets @SECRETS --env-vars @ENVS --command node --args dist/scripts/reconcile.js
```

## 8. Point the app at the API

Rebuild the release AAB with `-PTAARAK_API_BASE_URL=$API` (see [RELEASE.md](RELEASE.md)).

Optional: use your own domain, such as `api.your-domain.in`. Add the DNS records that `az containerapp hostname add` asks for, then bind it with a free managed certificate:

```powershell
az containerapp hostname add -g $RG -n $APP --hostname api.<your-domain>
```
```powershell
az containerapp hostname bind -g $RG -n $APP --hostname api.<your-domain> --environment $ENVN --validation-method CNAME
```

If you switch domains, update `PUBLIC_BASE_URL` and `PUSH_AUDIENCE`, update the Pub/Sub subscription's endpoint and audience, and rebuild the app with the new address.

## 9. Updating

Publish a new image tag with the workflow, run the migrations job with the new image, then update the API and the reconcile job:

```powershell
$IMAGE = "ghcr.io/<your-github-user>/taarak-api:1.0.1"
```
```powershell
az containerapp job update -g $RG -n taarak-migrate --image $IMAGE; az containerapp job start -g $RG -n taarak-migrate
```
```powershell
az containerapp update -g $RG -n $APP --image $IMAGE; az containerapp job update -g $RG -n taarak-reconcile --image $IMAGE
```

## 10. Logs, cost alerts and deletion

- Logs: `az containerapp logs show -g $RG -n $APP --follow`. They contain route patterns, status codes and IDs, never birth details, chat text, purchase tokens or keys.
- Set a budget alert so nothing is charged without warning: Azure portal → *Cost Management → Budgets*, for example ₹500 a month with an email at 50%.
- Database backups are kept for 7 days. Before the 12 free months end, either keep paying for B1ms or move the database elsewhere with `pg_dump`.
- To remove everything: `az group delete -n $RG`. This permanently deletes the database and every stored PDF.
