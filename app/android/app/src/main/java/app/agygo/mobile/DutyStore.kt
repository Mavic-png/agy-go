package app.agygo.mobile

import android.content.Context

data class DutyConfig(
    val serverUrl: String,
    val authToken: String,
    val pullToken: String,
    val hostName: String,
    val enabled: Boolean,
)

object DutyStore {
    private const val PREF = "agy_duty_prefs"
    @Volatile var running: Boolean = false
    @Volatile var lastPollAt: Long = 0L
    @Volatile var lastError: String? = null
    @Volatile var pendingLaunchSessionId: String? = null

    fun save(ctx: Context, cfg: DutyConfig) {
        ctx.getSharedPreferences(PREF, Context.MODE_PRIVATE).edit()
            .putString("serverUrl", cfg.serverUrl)
            .putString("authToken", cfg.authToken)
            .putString("pullToken", cfg.pullToken)
            .putString("hostName", cfg.hostName)
            .putBoolean("enabled", cfg.enabled)
            .apply()
    }

    fun load(ctx: Context): DutyConfig? {
        val sp = ctx.getSharedPreferences(PREF, Context.MODE_PRIVATE)
        val url = sp.getString("serverUrl", null)?.trim().orEmpty()
        val pull = sp.getString("pullToken", null)?.trim().orEmpty()
        if (url.isEmpty() || pull.isEmpty()) return null
        return DutyConfig(
            serverUrl = url,
            authToken = sp.getString("authToken", "") ?: "",
            pullToken = pull,
            hostName = sp.getString("hostName", "我的电脑") ?: "我的电脑",
            enabled = sp.getBoolean("enabled", false),
        )
    }

    fun disable(ctx: Context) {
        ctx.getSharedPreferences(PREF, Context.MODE_PRIVATE).edit()
            .putBoolean("enabled", false)
            .apply()
    }
}
