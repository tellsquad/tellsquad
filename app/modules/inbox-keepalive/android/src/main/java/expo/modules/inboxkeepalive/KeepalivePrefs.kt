package expo.modules.inboxkeepalive

import android.content.Context
import android.util.Log

/**
 * What the keep-alive service needs while the app is closed: where to ask, the sign-in token,
 * the last notification it has seen, and the words for its own notification (from JS, so they
 * follow the app's language). App-private storage, removed on sign-out.
 *
 * The token is stored only encrypted with a Keystore key (TokenCipher), because Android backs
 * these preferences up. A plain copy written by an older build is deleted, never used: it may
 * have come from a backup onto another phone. The app writes a sealed one every time it opens.
 * Every token read and write holds one process-wide lock, since each caller makes its own
 * KeepalivePrefs.
 */
internal class KeepalivePrefs(context: Context) {
  private val p = context.applicationContext.getSharedPreferences("inbox_keepalive", Context.MODE_PRIVATE)

  val baseUrl: String?
    get() = p.getString("base", null)

  /** True while a sealed token is stored, readable or not this moment. */
  val hasToken: Boolean
    get() = synchronized(LOCK) {
      dropLegacy()
      p.contains("token_enc")
    }

  /** A sealed token is stored (an old plain copy does not count). */
  val hasSealedToken: Boolean
    get() = synchronized(LOCK) { p.contains("token_enc") }

  /** The token, or null when there is none or the Keystore is not answering right now. */
  val token: String?
    get() = synchronized(LOCK) {
      dropLegacy()
      val sealed = p.getString("token_enc", null)
      if (sealed == null) {
        null
      } else {
        try {
          TokenCipher.decrypt(sealed)
        } catch (e: TokenCipher.Unreadable) {
          // Restored onto another phone, or the key is gone: it can never be used again.
          Log.w(TAG, "stored token unreadable, dropping it: ${e.message}")
          p.edit().remove("token_enc").remove("cursor").commit()
          null
        } catch (e: Exception) {
          // Possibly temporary: keep it and let the caller try again later.
          Log.w(TAG, "could not read the token now", e)
          null
        }
      }
    }

  /**
   * Saves the token sealed, never in plain text. False when sealing failed: the previous sealed
   * token is then kept (a passing Keystore failure must not switch a working service off),
   * unless [dropOldOnFailure] (it belongs to another account). [base] is stored in the same write,
   * and the token is tagged with it.
   */
  fun saveToken(v: String, dropOldOnFailure: Boolean, base: String): Boolean = synchronized(LOCK) {
    val sealed = try {
      TokenCipher.encrypt(v)
    } catch (e: Exception) {
      Log.w(TAG, "could not seal the token", e)
      null
    }
    val hadLegacy = p.contains("token")
    val e = p.edit().remove("token")
    // The address goes in the same write as its token: never one without the other.
    if (sealed != null) {
      e.putString("token_enc", sealed).putString("base", base).putString("token_base", base)
    } else if (dropOldOnFailure) {
      e.remove("token_enc")
    }
    val written = e.commit()
    if (hadLegacy && !written) legacyWritePending = true
    written && sealed != null
  }

  /** Whether the stored token was saved for [base] (a copy from before tagging counts as not). */
  fun pairedWith(base: String?): Boolean = synchronized(LOCK) {
    base != null && p.getString("token_base", null) == base
  }

  /**
   * The server address and its token, read together. Both null unless the token was saved for
   * that address: a token is never sent to a server it was not saved for (an older or interrupted
   * write); the app's next start() stores them again.
   */
  fun session(): Pair<String?, String?> = synchronized(LOCK) {
    val base = baseUrl
    if (!pairedWith(base)) Pair(null, null) else Pair(base, token)
  }

  /**
   * Whether [v] is the token stored now: true, false, or null when that could not be checked
   * (Keystore not answering). Used to keep the notification position for the same account.
   */
  fun tokenMatches(v: String): Boolean? = synchronized(LOCK) {
    if (p.getString("token", null) == v) {
      true
    } else {
      val sealed = p.getString("token_enc", null)
      if (sealed == null) {
        // Nothing to compare with (first open after the upgrade dropped the plain copy, or after
        // a sign-out, which also cleared the position): unknown, so the position is kept.
        null
      } else {
        try {
          TokenCipher.decrypt(sealed) == v
        } catch (_: TokenCipher.Unreadable) {
          false
        } catch (_: Exception) {
          null
        }
      }
    }
  }

  var cursor: String?
    get() = p.getString("cursor", null)
    set(v) = p.edit().putString("cursor", v).apply()
  var title: String
    get() = p.getString("title", null) ?: "Tellsquad"
    set(v) = p.edit().putString("title", v).apply()
  var text: String
    get() = p.getString("text", null) ?: "Connected"
    set(v) = p.edit().putString("text", v).apply()
  var channelName: String
    get() = p.getString("channel", null) ?: "Connection"
    set(v) = p.edit().putString("channel", v).apply()

  val enabled: Boolean
    get() = !baseUrl.isNullOrEmpty() && hasToken

  /** Signed out, or turned off: the service stops and does not come back after a restart. */
  fun clear() {
    synchronized(LOCK) {
      val hadLegacy = p.contains("token")
      if (!p.edit().remove("token").remove("token_enc").remove("cursor").commit() && hadLegacy) legacyWritePending = true
    }
  }

  /** Clears only if [v] is still the stored token, so a 401 for an old token cannot wipe a new sign-in. */
  fun clearIf(v: String) {
    synchronized(LOCK) {
      if (tokenMatches(v) == true) p.edit().remove("token").remove("token_enc").remove("cursor").commit()
    }
  }

  private fun dropLegacy() {
    // commit() drops the key from memory even when the disk write fails, so remember to retry.
    if (p.contains("token") || legacyWritePending) {
      legacyWritePending = !p.edit().remove("token").commit()
      if (legacyWritePending) Log.w(TAG, "could not delete the old plain token yet")
    }
  }

  private companion object {
    const val TAG = "InboxKeepalive"
    val LOCK = Any()
    @Volatile var legacyWritePending = false
  }
}
