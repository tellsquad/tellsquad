package expo.modules.inboxkeepalive

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import javax.crypto.AEADBadTagException
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Encrypts the keep-alive's copy of the sign-in token with an AES key that lives in the Android
 * Keystore. The key never leaves this device, so a cloud backup or device transfer of the app's
 * preferences carries only ciphertext nobody can read; after a restore the token reads as gone
 * and the app asks for a sign-in as it would anyway.
 */
internal object TokenCipher {
  private const val ALIAS = "inbox_keepalive_token"
  private const val IV_BYTES = 12

  /** The token can never be read again (no key, or not our ciphertext): safe to delete. */
  class Unreadable(message: String, cause: Throwable? = null) : Exception(message, cause)

  private fun keyStore(): KeyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }

  @Synchronized
  private fun existingKey(): SecretKey? = (keyStore().getEntry(ALIAS, null) as? KeyStore.SecretKeyEntry)?.secretKey

  /** Lookup and creation under one lock, so two threads never make two keys for the alias. */
  @Synchronized
  private fun keyForWriting(): SecretKey {
    existingKey()?.let { return it }
    val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
    gen.init(
      KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
        .setKeySize(256)
        .build()
    )
    return gen.generateKey()
  }

  private fun seal(plain: String): String {
    val c = Cipher.getInstance("AES/GCM/NoPadding")
    c.init(Cipher.ENCRYPT_MODE, keyForWriting())
    val out = c.iv + c.doFinal(plain.toByteArray(Charsets.UTF_8))
    return Base64.encodeToString(out, Base64.NO_WRAP)
  }

  /**
   * Called only with a fresh token from the signed-in app. If the key will not encrypt (corrupt
   * key material), it is replaced once: the old ciphertext is being overwritten anyway.
   */
  fun encrypt(plain: String): String = try {
    seal(plain)
  } catch (broken: java.security.InvalidKeyException) {
    // Only a key that is itself broken (invalidated, unusable material) is replaced; any other
    // failure may be passing and propagates, leaving the key and the stored token alone.
    replaceKeyAndSeal(plain)
  } catch (broken: java.security.UnrecoverableKeyException) {
    replaceKeyAndSeal(plain)
  }

  private fun replaceKeyAndSeal(plain: String): String {
    synchronized(this) { keyStore().deleteEntry(ALIAS) }
    return seal(plain)
  }

  /** Throws [Unreadable] when the token is gone for good; anything else may be temporary. */
  fun decrypt(sealed: String): String {
    // No key at all is permanent only when the Keystore confirms the alias is absent; a lookup
    // that merely came back empty may be a passing Keystore failure.
    val key = existingKey() ?: if (!keyStore().containsAlias(ALIAS)) throw Unreadable("no key") else throw IllegalStateException("key lookup failed")
    val b = try {
      Base64.decode(sealed, Base64.NO_WRAP)
    } catch (e: IllegalArgumentException) {
      throw Unreadable("not base64", e)
    }
    if (b.size <= IV_BYTES) throw Unreadable("too short")
    val c = Cipher.getInstance("AES/GCM/NoPadding")
    c.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, b, 0, IV_BYTES))
    return try {
      String(c.doFinal(b, IV_BYTES, b.size - IV_BYTES), Charsets.UTF_8)
    } catch (e: AEADBadTagException) {
      throw Unreadable("does not open with this key", e)
    }
  }
}
