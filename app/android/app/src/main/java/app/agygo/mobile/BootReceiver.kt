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
                ContextCompat.startForegroundService(context, Intent(context, AgyDutyService::class.java))
            }
        }
    }
}
