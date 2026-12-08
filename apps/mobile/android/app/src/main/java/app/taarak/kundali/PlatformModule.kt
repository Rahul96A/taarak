package app.taarak.kundali

import android.content.Context
import android.os.CancellationSignal
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import androidx.credentials.ClearCredentialStateRequest
import androidx.credentials.CredentialManager
import androidx.credentials.CredentialManagerCallback
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import androidx.credentials.GetCredentialResponse
import androidx.credentials.exceptions.ClearCredentialException
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialException
import app.taarak.kundali.specs.NativeTaarakPlatformSpec
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.WritableMap
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import java.security.KeyStore
import java.util.concurrent.Executors
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** Build configuration, preferences, Keystore-backed secret storage and Google sign-in. */
class PlatformModule(private val ctx: ReactApplicationContext) : NativeTaarakPlatformSpec(ctx) {

  companion object {
    const val NAME = "TaarakPlatform"
    private const val KEY_ALIAS = "taarak_secure_v1"
  }

  private val prefs = ctx.getSharedPreferences("taarak_prefs", Context.MODE_PRIVATE)
  private val secure = ctx.getSharedPreferences("taarak_secure", Context.MODE_PRIVATE)
  private val executor = Executors.newSingleThreadExecutor()

  override fun getName(): String = NAME

  override fun getConfig(): WritableMap = Arguments.createMap().apply {
    putString("apiBaseUrl", BuildConfig.API_BASE_URL)
    putString("billingMode", BuildConfig.BILLING_MODE)
    putString("googleWebClientId", BuildConfig.GOOGLE_WEB_CLIENT_ID)
    putBoolean("devLogin", BuildConfig.DEV_LOGIN)
    putString("versionName", BuildConfig.VERSION_NAME)
    putString("buildType", BuildConfig.BUILD_TYPE)
  }

  override fun getPref(key: String, promise: Promise) {
    promise.resolve(prefs.getString(key, "") ?: "")
  }

  override fun setPref(key: String, value: String, promise: Promise) {
    prefs.edit().putString(key, value).apply()
    promise.resolve(null)
  }

  private fun key(): SecretKey {
    val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    (ks.getEntry(KEY_ALIAS, null) as? KeyStore.SecretKeyEntry)?.let { return it.secretKey }
    val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
    gen.init(
      KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
        .setKeySize(256)
        .build(),
    )
    return gen.generateKey()
  }

  override fun secureGet(k: String, promise: Promise) {
    executor.execute {
      try {
        val stored = secure.getString(k, null)
        if (stored == null) {
          promise.resolve("")
          return@execute
        }
        val raw = Base64.decode(stored, Base64.NO_WRAP)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, raw, 0, 12))
        promise.resolve(String(cipher.doFinal(raw, 12, raw.size - 12), Charsets.UTF_8))
      } catch (e: Exception) {
        // Key invalidated (e.g. restored backup on a new device): drop the value.
        secure.edit().remove(k).apply()
        promise.resolve("")
      }
    }
  }

  override fun secureSet(k: String, value: String, promise: Promise) {
    executor.execute {
      try {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key())
        val out = cipher.iv + cipher.doFinal(value.toByteArray(Charsets.UTF_8))
        secure.edit().putString(k, Base64.encodeToString(out, Base64.NO_WRAP)).apply()
        promise.resolve(null)
      } catch (e: Exception) {
        promise.reject("secure_store", e.javaClass.simpleName)
      }
    }
  }

  override fun secureDelete(k: String, promise: Promise) {
    secure.edit().remove(k).apply()
    promise.resolve(null)
  }

  override fun googleSignIn(webClientId: String, promise: Promise) {
    val activity = ctx.currentActivity
    if (activity == null || webClientId.isBlank()) {
      promise.reject("unavailable", "Google sign-in is not configured")
      return
    }
    val request = GetCredentialRequest.Builder()
      .addCredentialOption(GetSignInWithGoogleOption.Builder(webClientId).build())
      .build()
    CredentialManager.create(activity).getCredentialAsync(
      activity, request, CancellationSignal(), executor,
      object : CredentialManagerCallback<GetCredentialResponse, GetCredentialException> {
        override fun onResult(result: GetCredentialResponse) {
          val c = result.credential
          if (c is CustomCredential && c.type == GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL) {
            promise.resolve(GoogleIdTokenCredential.createFrom(c.data).idToken)
          } else {
            promise.reject("unexpected_credential", "Unexpected credential type")
          }
        }

        override fun onError(e: GetCredentialException) {
          if (e is GetCredentialCancellationException) promise.reject("canceled", "canceled")
          else promise.reject("sign_in_failed", e.type)
        }
      },
    )
  }

  override fun googleSignOut(promise: Promise) {
    CredentialManager.create(ctx).clearCredentialStateAsync(
      ClearCredentialStateRequest(), CancellationSignal(), executor,
      object : CredentialManagerCallback<Void?, ClearCredentialException> {
        override fun onResult(result: Void?) = promise.resolve(null)
        override fun onError(e: ClearCredentialException) = promise.resolve(null)
      },
    )
  }
}
