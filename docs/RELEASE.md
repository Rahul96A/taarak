# Android release: building and signing

Package name: **`app.taarak.kundali`**. You can't change it after the first upload to Play.

| Build | Command (run in `apps/mobile/android`) | Output |
|---|---|---|
| QA APK, real Play Billing | `gradlew assembleQa` | `app/build/outputs/apk/qa/app-qa.apk` |
| QA APK, test billing (no Play) | `gradlew assembleQa -PTAARAK_QA_BILLING_MODE=fake` | same path |
| Release AAB | `gradlew bundleRelease` | `app/build/outputs/bundle/release/app-release.aab` |

Every build setting is read from a Gradle `-P` property or an environment variable of the same name:

| Name | Used by | Default |
|---|---|---|
| `TAARAK_API_BASE_URL` | release | `https://api.taarak.in` |
| `TAARAK_QA_API_BASE_URL` | qa, debug | `http://10.0.2.2:8080` (host machine, seen from the emulator) |
| `TAARAK_QA_BILLING_MODE` | qa | `play`. Set it to `fake` to use the backend's test Play API. |
| `TAARAK_GOOGLE_WEB_CLIENT_ID` | all | empty. This is the **Web** OAuth client ID that Credential Manager requests ID tokens for. |
| `TAARAK_VERSION_CODE` / `TAARAK_VERSION_NAME` | all | `1` / `1.0.0` |
| `TAARAK_UPLOAD_STORE_FILE`, `TAARAK_UPLOAD_STORE_PASSWORD`, `TAARAK_UPLOAD_KEY_ALIAS`, `TAARAK_UPLOAD_KEY_PASSWORD` | release | unset, so the AAB is **unsigned** |

How the QA build differs from release:

- The application id is `app.taarak.kundali.qa`, so QA and release can sit side by side on one device.
- The app is labelled "Taarak QA".
- It is signed with the debug key, so it installs directly.
- Dev sign-in is on.
- Cleartext HTTP is allowed only to `10.0.2.2`, `localhost` and `127.0.0.1`.

The release build has dev sign-in off, cleartext off, and R8 minification with resource shrinking.

## Play App Signing and the upload key

Use Play App Signing. Google keeps the app signing key, and you sign uploads with a separate **upload key** that you can reset if it is lost.

### 1. Create the upload key (owner, once, on a trusted machine)

```sh
keytool -genkeypair -v -storetype PKCS12 -keystore taarak-upload.jks -alias taarak-upload \
  -keyalg RSA -keysize 4096 -validity 10000 \
  -dname "CN=<Owner name>, O=<Company>, L=<City>, C=IN"
```

keytool asks for the password. A PKCS12 keystore has a single password, used for both the store and the key. Keep `taarak-upload.jks` and its passwords in a password manager or secrets vault. **Never commit them**: `.gitignore` excludes `*.jks` and `*.keystore`.

### 2a. Sign during the build (recommended)

Provide the key through build secrets. Don't put passwords on the command line, because they end up in shell history.

PowerShell:

```powershell
$env:TAARAK_UPLOAD_STORE_FILE = "C:\secure\taarak-upload.jks"
$env:TAARAK_UPLOAD_KEY_ALIAS = "taarak-upload"
$pw = [Net.NetworkCredential]::new('', (Read-Host "Keystore password" -AsSecureString)).Password
$env:TAARAK_UPLOAD_STORE_PASSWORD = $pw
$env:TAARAK_UPLOAD_KEY_PASSWORD = $pw   # a PKCS12 keystore uses one password for the store and the key
cd apps\mobile\android; .\gradlew.bat bundleRelease -PTAARAK_VERSION_CODE=1 -PTAARAK_API_BASE_URL=https://api.<your-domain> -PTAARAK_GOOGLE_WEB_CLIENT_ID=<web-client-id>.apps.googleusercontent.com
```

In CI (`.github/workflows/ci.yml`), store these as repository secrets:

- `TAARAK_UPLOAD_KEYSTORE_B64`: the keystore, base64-encoded
- `TAARAK_UPLOAD_STORE_PASSWORD`
- `TAARAK_UPLOAD_KEY_ALIAS`
- `TAARAK_UPLOAD_KEY_PASSWORD`

The workflow decodes the keystore into the runner's temp directory and deletes it afterwards. When the secrets are missing, it uploads an unsigned AAB.

### 2b. Sign an unsigned AAB afterwards

The repository's `app-release.aab` was built without the upload key, because none was available. Sign it with `jarsigner` from JDK 17+. Play accepts jarsigner-signed bundles; `apksigner` is for APKs.

```sh
jarsigner -verbose -sigalg SHA256withRSA -digestalg SHA-256 \
  -keystore taarak-upload.jks app-release.aab taarak-upload
# Prompts for the store and key passwords
jarsigner -verify -verbose -certs app-release.aab
```

`jarsigner -verify` should print `jar verified.` and show your upload certificate.

Upload the signed AAB in Play Console. On the first upload Play asks you to enrol in Play App Signing; accept, and the key you used becomes the upload key.

### 3. Register the signing certificates for Google sign-in

Credential Manager's Google sign-in checks the app's signing certificate. Get the SHA-1 fingerprints you need:

- **App signing key:** Play Console → *Test and release → App integrity → App signing*. This one is used for Play installs, including internal testing.
- **Upload key:** `keytool -list -v -keystore taarak-upload.jks -alias taarak-upload`
- **Debug key (QA builds):** `keytool -list -v -keystore apps/mobile/android/app/debug.keystore -alias androiddebugkey -storepass android`

In Google Cloud Console → *APIs & Services → Credentials*, create:

1. one **Web application** client, whose ID goes in `TAARAK_GOOGLE_WEB_CLIENT_ID` and the backend's `GOOGLE_OAUTH_CLIENT_IDS`;
2. one **Android** client for each SHA-1 above:
   - package `app.taarak.kundali` for the Play signing key and the upload key;
   - package `app.taarak.kundali.qa` for the debug key.

## Play technical requirements (checked December 2026)

| Requirement | This app |
|---|---|
| Target API level: since 31 Aug 2026, new apps and updates must target **Android 16 (API 36)** | `targetSdk 36`, `compileSdk 36` |
| **16 KB memory page size**: apps with native code that target Android 15+ must support 16 KB pages (required since 1 Nov 2025) | NDK r28 links every `.so` with 16 KB `LOAD` alignment. Native libraries are stored uncompressed and page-aligned (`useLegacyPackaging false`). Verification output is below. |
| **Play Billing Library 8+**: required since 31 Aug 2026 | `com.android.billingclient:billing:8.3.0` |
| Min SDK | 24 (Android 7.0) |

### How 16 KB support was checked

```sh
# 1. ELF LOAD segment alignment of every native library (must be 2**14 or larger)
for so in $(unzip -Z1 app-qa.apk 'lib/arm64-v8a/*.so' 'lib/x86_64/*.so'); do
  unzip -p app-qa.apk "$so" > /tmp/lib.so
  llvm-readelf -lW /tmp/lib.so | awk '/LOAD/ {print $NF}' | sort -u | tr '\n' ' '; echo " $so"
done
# 2. Zip alignment of uncompressed .so entries inside the APK
zipalign -c -P 16 -v 4 app-qa.apk
```

`llvm-readelf` comes with the NDK, under `toolchains/llvm/prebuilt/<host>/bin`. `zipalign` comes with build-tools 35+. The results from the build in this repository are in the final report.
