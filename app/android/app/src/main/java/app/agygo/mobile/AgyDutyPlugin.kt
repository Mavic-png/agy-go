package app.agygo.mobile

import android.Manifest
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.activity.result.ActivityResult
import androidx.core.content.ContextCompat
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.google.zxing.integration.android.IntentIntegrator

@CapacitorPlugin(
    name = "AgyDuty",
    permissions = [
        Permission(strings = [Manifest.permission.POST_NOTIFICATIONS], alias = "notifications"),
        Permission(strings = [Manifest.permission.CAMERA], alias = "camera"),
    ]
)
class AgyDutyPlugin : Plugin() {
    companion object {
        @Volatile var activeInstance: AgyDutyPlugin? = null
        fun dispatchNotificationTap(sessionId: String) {
            DutyStore.pendingLaunchSessionId = sessionId
            activeInstance?.let { plugin ->
                val data = JSObject().put("sessionId", sessionId)
                plugin.notifyListeners("notificationTap", data, true)
            }
        }

        fun dispatchBackPressed(): Boolean {
            return activeInstance?.handleBackPressed() ?: false
        }
    }

    internal fun handleBackPressed(): Boolean {
        if (!hasListeners("backButton")) return false
        notifyListeners("backButton", JSObject())
        return true
    }

    override fun load() {
        activeInstance = this
    }

    @PluginMethod
    fun exitApp(call: PluginCall) {
        activity?.finish()
        call.resolve(JSObject().put("ok", true))
    }

    @PluginMethod
    fun startDuty(call: PluginCall) {
        val serverUrl = call.getString("serverUrl")?.trim().orEmpty()
        val fallbackUrl = call.getString("fallbackUrl")?.trim().orEmpty()
        val authToken = call.getString("authToken")?.trim().orEmpty()
        val pullToken = call.getString("pullToken")?.trim().orEmpty()
        val hostName = call.getString("hostName")?.trim().orEmpty().ifEmpty { "我的电脑" }
        if (serverUrl.isEmpty() || pullToken.isEmpty()) {
            call.reject("serverUrl and pullToken are required")
            return
        }
        if (!serverUrl.startsWith("http://") && !serverUrl.startsWith("https://")) {
            call.reject("serverUrl must use http:// or https://")
            return
        }
        if (fallbackUrl.isNotEmpty() && !fallbackUrl.startsWith("http://") && !fallbackUrl.startsWith("https://")) {
            call.reject("fallbackUrl must use http:// or https://")
            return
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && getPermissionState("notifications") != PermissionState.GRANTED) {
            requestPermissionForAlias("notifications", call, "startDutyAfterPerm")
        } else {
            doStartDuty(serverUrl, fallbackUrl, authToken, pullToken, hostName, call)
        }
    }

    @com.getcapacitor.annotation.PermissionCallback
    private fun startDutyAfterPerm(call: PluginCall) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && getPermissionState("notifications") != PermissionState.GRANTED) {
            DutyStore.lastError = "未授予通知权限，请到系统设置开启 AGY Go 通知"
            call.resolve(JSObject().put("ok", false).put("error", DutyStore.lastError))
            return
        }
        doStartDuty(
            call.getString("serverUrl")?.trim().orEmpty(),
            call.getString("fallbackUrl")?.trim().orEmpty(),
            call.getString("authToken")?.trim().orEmpty(),
            call.getString("pullToken")?.trim().orEmpty(),
            call.getString("hostName")?.trim().orEmpty().ifEmpty { "我的电脑" },
            call,
        )
    }

    private fun doStartDuty(
        serverUrl: String,
        fallbackUrl: String,
        authToken: String,
        pullToken: String,
        hostName: String,
        call: PluginCall,
    ) {
        DutyStore.save(context, DutyConfig(serverUrl, authToken, pullToken, hostName, true, fallbackUrl))
        val intent = Intent(context, AgyDutyService::class.java).apply {
            action = AgyDutyService.ACTION_RELOAD
        }
        ContextCompat.startForegroundService(context, intent)
        call.resolve(JSObject().put("ok", true))
    }

    @PluginMethod
    fun stopDuty(call: PluginCall) {
        DutyStore.disable(context)
        context.stopService(Intent(context, AgyDutyService::class.java))
        call.resolve(JSObject().put("ok", true))
    }

    @PluginMethod
    fun getDutyStatus(call: PluginCall) {
        val out = JSObject()
            .put("running", DutyStore.running)
            .put("lastPollAt", DutyStore.lastPollAt)
        DutyStore.lastError?.let { out.put("lastError", it) }
        call.resolve(out)
    }

    @PluginMethod
    fun getLaunchSession(call: PluginCall) {
        val sid = DutyStore.pendingLaunchSessionId
        DutyStore.pendingLaunchSessionId = null
        val out = JSObject()
        if (!sid.isNullOrEmpty()) out.put("sessionId", sid)
        call.resolve(out)
    }

    @PluginMethod
    fun requestBatteryExemption(call: PluginCall) {
        try {
            val intent = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).apply {
                data = Uri.parse("package:${context.packageName}")
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(intent)
            call.resolve(JSObject().put("requested", true))
        } catch (_: Exception) {
            call.resolve(JSObject().put("requested", false))
        }
    }

    @PluginMethod
    fun scanQrCode(call: PluginCall) {
        val integrator = IntentIntegrator(activity).apply {
            setDesiredBarcodeFormats(IntentIntegrator.QR_CODE)
            setPrompt("扫描电脑端 AGY Go 配对二维码")
            setBeepEnabled(true)
            setOrientationLocked(false)
        }
        startActivityForResult(call, integrator.createScanIntent(), "handleQrResult")
    }

    @ActivityCallback
    private fun handleQrResult(call: PluginCall?, result: ActivityResult) {
        if (call == null) return
        val parsed = IntentIntegrator.parseActivityResult(result.resultCode, result.data)
        if (parsed != null && !parsed.contents.isNullOrEmpty()) {
            call.resolve(JSObject().put("content", parsed.contents))
        } else {
            call.resolve(JSObject().put("cancelled", true))
        }
    }
}
