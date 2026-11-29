package app.agygo.mobile

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.content.ContextCompat

class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val action = intent.action ?: return
        if (action == Intent.ACTION_BOOT_COMPLETED || action == Intent.ACTION_MY_PACKAGE_REPLACED) {
            val cfg = DutyStore.load(context)
            if (cfg != null && cfg.enabled) {
                try {
                    ContextCompat.startForegroundService(context, Intent(context, AgyDutyService::class.java))
                } catch (e: Exception) {
                    // Android 14/15 may restrict starting specialUse FGS from BOOT_COMPLETED without exemption
                    DutyStore.lastError = "开机自启被系统限制，请打开 App 重新激活值守: ${e.javaClass.simpleName}"
                }
            }
        }
    }
}
