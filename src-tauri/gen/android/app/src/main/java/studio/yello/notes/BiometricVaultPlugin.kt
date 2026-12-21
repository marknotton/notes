package studio.yello.notes

import android.app.Activity
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import android.security.keystore.StrongBoxUnavailableException
import android.util.Base64
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_STRONG
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.security.KeyStore
import javax.crypto.AEADBadTagException
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

@InvokeArg
class EnrollArgs {
  var secret: String = ""
  var aad: String = ""
  var title: String = "Unlock Notes"
  var subtitle: String? = null
}

@InvokeArg
class UnlockArgs {
  var iv: String = ""
  var ct: String = ""
  var aad: String = ""
  var title: String = "Unlock Notes"
  var subtitle: String? = null
}

/**
 * Releases a secret only after a fingerprint or face scan, and the scan is
 * enforced by the Android Keystore, not by the page.
 *
 * `enroll` makes an AES-256-GCM key in the Keystore that needs biometric
 * authentication for every use (strong biometrics only, and it's discarded if
 * a new fingerprint or face is added), encrypts the secret with it and hands
 * back the ciphertext. `unlock` can only decrypt it after a successful scan.
 * The key never leaves the secure hardware, so the stored ciphertext is
 * useless without this phone and a matching biometric.
 *
 * Every answer is `{ ok: true, … }` or `{ ok: false, code, message }`
 * (codes: cancelled, invalidated, missing, lockout, unavailable, failed).
 */
@TauriPlugin
class BiometricVaultPlugin(private val activity: Activity) : Plugin(activity) {
  companion object {
    private const val ALIAS = "notes_vault_biometric_v1"
    private const val PROVIDER = "AndroidKeyStore"
    private const val TRANSFORM = "AES/GCM/NoPadding"
  }

  private fun fail(invoke: Invoke, code: String, message: String) {
    invoke.resolve(JSObject().put("ok", false).put("code", code).put("message", message))
  }

  @Command
  fun status(invoke: Invoke) {
    val (code, reason) = when (BiometricManager.from(activity).canAuthenticate(BIOMETRIC_STRONG)) {
      BiometricManager.BIOMETRIC_SUCCESS -> "ok" to ""
      BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED -> "none-enrolled" to "No fingerprint or face is set up on this phone"
      BiometricManager.BIOMETRIC_ERROR_NO_HARDWARE -> "no-hardware" to "This phone has no fingerprint or face sensor"
      else -> "unavailable" to "Fingerprint or face unlock isn't available right now"
    }
    invoke.resolve(JSObject().put("available", code == "ok").put("reason", code).put("message", reason))
  }

  @Command
  fun enroll(invoke: Invoke) {
    try {
      val args = invoke.parseArgs(EnrollArgs::class.java)
      val secret = Base64.decode(args.secret, Base64.NO_WRAP)
      val aad = args.aad.toByteArray(Charsets.UTF_8)
      deleteKey()
      val key = createKey()
      val cipher = Cipher.getInstance(TRANSFORM)
      cipher.init(Cipher.ENCRYPT_MODE, key)
      prompt(cipher, args.title, args.subtitle, invoke) { c ->
        c.updateAAD(aad)
        val ct = c.doFinal(secret)
        invoke.resolve(
          JSObject().put("ok", true)
            .put("iv", Base64.encodeToString(c.iv, Base64.NO_WRAP))
            .put("ct", Base64.encodeToString(ct, Base64.NO_WRAP))
        )
      }
    } catch (e: Exception) {
      deleteKey()
      fail(invoke, "failed", e.message ?: "Couldn't set up fingerprint unlock")
    }
  }

  @Command
  fun unlock(invoke: Invoke) {
    try {
      val args = invoke.parseArgs(UnlockArgs::class.java)
      val iv = Base64.decode(args.iv, Base64.NO_WRAP)
      val ct = Base64.decode(args.ct, Base64.NO_WRAP)
      val aad = args.aad.toByteArray(Charsets.UTF_8)
      val key = loadKey()
      if (key == null) { fail(invoke, "missing", "This phone's unlock key is gone"); return }
      val cipher = Cipher.getInstance(TRANSFORM)
      try {
        cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, iv))
      } catch (e: KeyPermanentlyInvalidatedException) {
        deleteKey()
        fail(invoke, "invalidated", "Your fingerprints or face changed, so unlock needs setting up again")
        return
      }
      prompt(cipher, args.title, args.subtitle, invoke) { c ->
        c.updateAAD(aad)
        val plain = try { c.doFinal(ct) } catch (e: AEADBadTagException) {
          fail(invoke, "failed", "The saved unlock data doesn't match"); return@prompt
        }
        invoke.resolve(JSObject().put("ok", true).put("secret", Base64.encodeToString(plain, Base64.NO_WRAP)))
      }
    } catch (e: Exception) {
      fail(invoke, "failed", e.message ?: "Couldn't use fingerprint unlock")
    }
  }

  @Command
  fun forget(invoke: Invoke) {
    deleteKey()
    invoke.resolve(JSObject().put("ok", true))
  }

  // ── Keystore ──

  private fun loadKey(): SecretKey? {
    val ks = KeyStore.getInstance(PROVIDER).apply { load(null) }
    return ks.getKey(ALIAS, null) as? SecretKey
  }

  private fun deleteKey() {
    try {
      val ks = KeyStore.getInstance(PROVIDER).apply { load(null) }
      if (ks.containsAlias(ALIAS)) ks.deleteEntry(ALIAS)
    } catch (_: Exception) { /* nothing to delete */ }
  }

  private fun createKey(): SecretKey {
    // Prefer a dedicated secure chip (StrongBox) where the phone has one
    if (Build.VERSION.SDK_INT >= 28) {
      try { return generate(true) } catch (_: StrongBoxUnavailableException) { /* fall back */ }
      catch (_: Exception) { /* some phones fail oddly with StrongBox: fall back */ deleteKey() }
    }
    return generate(false)
  }

  private fun generate(strongBox: Boolean): SecretKey {
    val spec = KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
      .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
      .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
      .setKeySize(256)
      .setUserAuthenticationRequired(true)
      .setInvalidatedByBiometricEnrollment(true)
    // Authentication for every single use, and only a strong biometric counts
    if (Build.VERSION.SDK_INT >= 30) spec.setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG)
    else @Suppress("DEPRECATION") spec.setUserAuthenticationValidityDurationSeconds(-1)
    if (strongBox && Build.VERSION.SDK_INT >= 28) spec.setIsStrongBoxBacked(true)
    val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, PROVIDER)
    gen.init(spec.build())
    return gen.generateKey()
  }

  // ── The scan ──

  private fun prompt(cipher: Cipher, title: String, subtitle: String?, invoke: Invoke, onOk: (Cipher) -> Unit) {
    val act = activity as? FragmentActivity
    if (act == null) { fail(invoke, "unavailable", "Can't show the fingerprint prompt"); return }
    act.runOnUiThread {
      val callback = object : BiometricPrompt.AuthenticationCallback() {
        override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
          try {
            val c = result.cryptoObject?.cipher ?: throw IllegalStateException("No cipher")
            onOk(c)
          } catch (e: Exception) {
            fail(invoke, "failed", e.message ?: "Fingerprint unlock failed")
          }
        }

        override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
          when (errorCode) {
            BiometricPrompt.ERROR_USER_CANCELED, BiometricPrompt.ERROR_NEGATIVE_BUTTON, BiometricPrompt.ERROR_CANCELED ->
              fail(invoke, "cancelled", "Cancelled")
            BiometricPrompt.ERROR_LOCKOUT, BiometricPrompt.ERROR_LOCKOUT_PERMANENT ->
              fail(invoke, "lockout", "Too many tries. Use your passphrase or PIN")
            BiometricPrompt.ERROR_NO_BIOMETRICS, BiometricPrompt.ERROR_HW_NOT_PRESENT, BiometricPrompt.ERROR_HW_UNAVAILABLE ->
              fail(invoke, "unavailable", errString.toString())
            else -> fail(invoke, "failed", errString.toString())
          }
        }
      }
      val info = BiometricPrompt.PromptInfo.Builder()
        .setTitle(title)
        .setAllowedAuthenticators(BIOMETRIC_STRONG)
        .setNegativeButtonText("Use passphrase or PIN")
        .setConfirmationRequired(false)
        .apply { if (!subtitle.isNullOrBlank()) setSubtitle(subtitle) }
        .build()
      try {
        BiometricPrompt(act, ContextCompat.getMainExecutor(act), callback)
          .authenticate(info, BiometricPrompt.CryptoObject(cipher))
      } catch (e: Exception) {
        fail(invoke, "failed", e.message ?: "Couldn't show the fingerprint prompt")
      }
    }
  }
}
