package app.agygo.mobile

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

data class DutyConfig(
    val serverUrl: String,
    val authToken: String,
    val pullToken: String,
    val hostName: String,
    val enabled: Boolean,
    val fallbackUrl: String = "",
)

object DutyStore {
    private const val PREF = "agy_duty_prefs"
    private const val KEY_ALIAS = "agy_go_duty_aes_key"
    private const val ENC_PREFIX = "enc1:"
    @Volatile var running: Boolean = false
    @Volatile var lastPollAt: Long = 0L
    @Volatile var lastError: String? = null
    @Volatile var pendingLaunchSessionId: String? = null

    private fun getOrCreateKey(): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        val existing = ks.getKey(KEY_ALIAS, null) as? SecretKey
        if (existing != null) return existing
        val spec = KeyGenParameterSpec.Builder(
            KEY_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build()
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").apply {
            init(spec)
        }.generateKey()
    }

    private fun encrypt(plain: String): String {
        if (plain.isEmpty()) return ""
        return try {
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey())
            val iv = cipher.iv
            val ct = cipher.doFinal(plain.toByteArray(Charsets.UTF_8))
            val combined = ByteArray(iv.size + ct.size)
            System.arraycopy(iv, 0, combined, 0, iv.size)
            System.arraycopy(ct, 0, combined, iv.size, ct.size)
            ENC_PREFIX + Base64.encodeToString(combined, Base64.NO_WRAP)
        } catch (_: Exception) {
            ""
        }
    }

    private fun decrypt(stored: String?): String {
        if (stored.isNullOrEmpty()) return ""
        if (!stored.startsWith(ENC_PREFIX)) return stored
        return try {
            val bytes = Base64.decode(stored.removePrefix(ENC_PREFIX), Base64.NO_WRAP)
            if (bytes.size <= 12) return ""
            val iv = bytes.copyOfRange(0, 12)
            val ct = bytes.copyOfRange(12, bytes.size)
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, getOrCreateKey(), GCMParameterSpec(128, iv))
            String(cipher.doFinal(ct), Charsets.UTF_8)
        } catch (_: Exception) {
            ""
        }
    }

    fun save(ctx: Context, cfg: DutyConfig) {
        ctx.getSharedPreferences(PREF, Context.MODE_PRIVATE).edit()
            .putString("serverUrl", cfg.serverUrl)
            .putString("fallbackUrl", cfg.fallbackUrl)
            .putString("authToken", encrypt(cfg.authToken))
            .putString("pullToken", encrypt(cfg.pullToken))
            .putString("hostName", cfg.hostName)
            .putBoolean("enabled", cfg.enabled)
            .apply()
    }

    fun load(ctx: Context): DutyConfig? {
        val sp = ctx.getSharedPreferences(PREF, Context.MODE_PRIVATE)
        val url = sp.getString("serverUrl", null)?.trim().orEmpty()
        val pull = decrypt(sp.getString("pullToken", null)).trim()
        if (url.isEmpty() || pull.isEmpty()) return null
        return DutyConfig(
            serverUrl = url,
            authToken = decrypt(sp.getString("authToken", "")),
            pullToken = pull,
            hostName = sp.getString("hostName", "我的电脑") ?: "我的电脑",
            enabled = sp.getBoolean("enabled", false),
            fallbackUrl = sp.getString("fallbackUrl", "")?.trim().orEmpty(),
        )
    }

    fun disable(ctx: Context) {
        ctx.getSharedPreferences(PREF, Context.MODE_PRIVATE).edit()
            .putBoolean("enabled", false)
            .apply()
    }
}
