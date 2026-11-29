package app.agygo.mobile

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL

class AgyDutyService : Service() {
    companion object {
        const val CHANNEL_ONGOING = "agy-duty-ongoing"
        const val CHANNEL_DECISIONS = "agy-decisions"
        const val CHANNEL_COMPLETED = "agy-completed"
        const val CHANNEL_ERRORS = "agy-errors"
        const val ONGOING_ID = 1001
        const val EXTRA_SESSION_ID = "agy_session_id"
        const val ACTION_RELOAD = "app.agygo.mobile.ACTION_RELOAD"
        private val GATEWAY_DOWN_CODES = setOf(502, 503, 504, 521, 522, 523, 524, 530)
    }

    @Volatile private var pollGen = 0
    @Volatile private var currentConn: HttpURLConnection? = null
    private var worker: Thread? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        ensureChannels()
        val cfg = DutyStore.load(this)
        if (cfg == null || !cfg.enabled) {
            stopPoller()
            stopSelf()
            return START_NOT_STICKY
        }
        val ongoing = buildOngoingNotification(cfg.hostName)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startForeground(ONGOING_ID, ongoing, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        } else {
            startForeground(ONGOING_ID, ongoing)
        }
        startPoller(forceReload = intent?.action == ACTION_RELOAD)
        return START_STICKY
    }

    @Synchronized
    private fun startPoller(forceReload: Boolean) {
        if (!forceReload && worker?.isAlive == true) return
        val nextGen = ++pollGen
        try { currentConn?.disconnect() } catch (_: Exception) {}
        currentConn = null
        worker?.interrupt()
        DutyStore.running = true
        worker = Thread({ pollLoop(nextGen) }, "AgyDutyPoller-$nextGen").apply {
            isDaemon = true
            start()
        }
    }

    @Synchronized
    private fun stopPoller() {
        ++pollGen
        DutyStore.running = false
        try { currentConn?.disconnect() } catch (_: Exception) {}
        currentConn = null
        worker?.interrupt()
        worker = null
    }

    override fun onDestroy() {
        stopPoller()
        super.onDestroy()
    }

    private fun ensureChannels() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel(CHANNEL_ONGOING, "AGY Go 值守状态", NotificationManager.IMPORTANCE_LOW))
        nm.createNotificationChannel(NotificationChannel(CHANNEL_DECISIONS, "反重力审批与提问", NotificationManager.IMPORTANCE_HIGH))
        nm.createNotificationChannel(NotificationChannel(CHANNEL_COMPLETED, "任务完成通知", NotificationManager.IMPORTANCE_DEFAULT))
        nm.createNotificationChannel(NotificationChannel(CHANNEL_ERRORS, "任务异常提醒", NotificationManager.IMPORTANCE_HIGH))
    }

    private fun buildOngoingNotification(hostName: String): Notification {
        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val pi = PendingIntent.getActivity(this, 0, openIntent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        return NotificationCompat.Builder(this, CHANNEL_ONGOING)
            .setSmallIcon(android.R.drawable.stat_notify_sync)
            .setContentTitle("AGY Go 正在值守")
            .setContentText("已连接电脑：$hostName · 锁屏可收审批提醒")
            .setOngoing(true)
            .setContentIntent(pi)
            .build()
    }

    private fun pollLoop(myGen: Int) {
        var backoffMs = 2000L
        var ackIds = mutableListOf<String>()
        val seenIds = LinkedHashSet<String>()
        var urlIndex = 0

        while (myGen == pollGen && !Thread.currentThread().isInterrupted) {
            val cfg = DutyStore.load(this)
            if (cfg == null || !cfg.enabled) break
            val endpoints = listOf(cfg.serverUrl.trimEnd('/'), cfg.fallbackUrl.trimEnd('/'))
                .filter { it.startsWith("http://") || it.startsWith("https://") }
                .distinct()
            if (endpoints.isEmpty()) break
            val baseUrl = endpoints[urlIndex % endpoints.size]
            var conn: HttpURLConnection? = null
            try {
                val url = URL("$baseUrl/api/push/pull")
                conn = (url.openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"
                    connectTimeout = 6_000
                    readTimeout = 35_000
                    doOutput = true
                    setRequestProperty("Content-Type", "application/json")
                    if (cfg.authToken.isNotEmpty()) {
                        setRequestProperty("Authorization", "Bearer ${cfg.authToken}")
                    }
                }
                currentConn = conn
                val body = JSONObject().put("pullToken", cfg.pullToken)
                if (ackIds.isNotEmpty()) body.put("ackIds", JSONArray(ackIds))
                OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { it.write(body.toString()) }

                val code = conn.responseCode
                if (myGen != pollGen) break
                DutyStore.lastPollAt = System.currentTimeMillis()
                if (code == 200) {
                    val text = BufferedReader(InputStreamReader(conn.inputStream, Charsets.UTF_8)).use { it.readText() }
                    val arr = JSONObject(text).optJSONArray("notifications")
                    val nextAcks = mutableListOf<String>()
                    if (arr != null) {
                        for (i in 0 until arr.length()) {
                            val item = arr.optJSONObject(i) ?: continue
                            val id = item.optString("id")
                            if (id.isNotEmpty()) nextAcks.add(id)
                            if (id.isEmpty() || seenIds.add(id)) {
                                if (seenIds.size > 128) seenIds.iterator().apply { next(); remove() }
                                showEventNotification(item)
                            }
                        }
                    }
                    ackIds = nextAcks
                    DutyStore.lastError = null
                    backoffMs = 2000L
                } else if (code == 404) {
                    reRegisterPush(baseUrl, cfg)
                    Thread.sleep(2000L)
                } else if (code == 401) {
                    DutyStore.lastError = "授权已失效，请重新扫码配对"
                    Thread.sleep(30_000L)
                } else if (code in GATEWAY_DOWN_CODES && endpoints.size > 1) {
                    urlIndex = (urlIndex + 1) % endpoints.size
                    DutyStore.lastError = "主线路不可用 (HTTP $code)，正在切换备用地址"
                    Thread.sleep(1000L)
                } else {
                    DutyStore.lastError = "HTTP $code"
                    Thread.sleep(backoffMs)
                    backoffMs = (backoffMs * 2).coerceAtMost(30_000L)
                }
            } catch (_: InterruptedException) {
                break
            } catch (e: Exception) {
                if (myGen != pollGen) break
                DutyStore.lastError = e.message ?: "网络断开"
                if (endpoints.size > 1) {
                    urlIndex = (urlIndex + 1) % endpoints.size
                    try { Thread.sleep(800L) } catch (_: InterruptedException) { break }
                } else {
                    try { Thread.sleep(backoffMs) } catch (_: InterruptedException) { break }
                    backoffMs = (backoffMs * 2).coerceAtMost(30_000L)
                }
            } finally {
                if (currentConn === conn) currentConn = null
                conn?.disconnect()
            }
        }
        if (myGen == pollGen) {
            DutyStore.running = false
        }
    }

    private fun reRegisterPush(baseUrl: String, cfg: DutyConfig) {
        var conn: HttpURLConnection? = null
        try {
            val url = URL("$baseUrl/api/push/register")
            conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "PUT"
                connectTimeout = 5_000
                readTimeout = 5_000
                doOutput = true
                setRequestProperty("Content-Type", "application/json")
                if (cfg.authToken.isNotEmpty()) setRequestProperty("Authorization", "Bearer ${cfg.authToken}")
            }
            val body = JSONObject().put("pullToken", cfg.pullToken)
            OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { it.write(body.toString()) }
            conn.responseCode
        } catch (_: Exception) {
        } finally {
            conn?.disconnect()
        }
    }

    private fun showEventNotification(item: JSONObject) {
        val channelId = item.optString("channelId", CHANNEL_DECISIONS)
        val title = item.optString("title", "AGY Go 通知")
        val body = item.optString("body", "")
        val sessionId = item.optString("sessionId", "")
        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            if (sessionId.isNotEmpty()) putExtra(EXTRA_SESSION_ID, sessionId)
        }
        val reqCode = (item.optString("id").hashCode() and 0x7fffffff)
        val pi = PendingIntent.getActivity(this, reqCode, openIntent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val notif = NotificationCompat.Builder(this, channelId)
            .setSmallIcon(android.R.drawable.ic_dialog_info)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setAutoCancel(true)
            .setPriority(if (channelId == CHANNEL_DECISIONS || channelId == CHANNEL_ERRORS) NotificationCompat.PRIORITY_HIGH else NotificationCompat.PRIORITY_DEFAULT)
            .setContentIntent(pi)
            .build()
        getSystemService(NotificationManager::class.java).notify(2000 + (reqCode % 9000), notif)
    }
}
