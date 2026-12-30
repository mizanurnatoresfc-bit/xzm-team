package com.xzmteam.erp

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/**
 * The site's notifications as the phone's own: every 15 minutes (when the net is there) and each time the app opens, the app asks
 * the site for what is new (api/v1/notices) and shows it. Works without Firebase; with Firebase they would come at once.
 */
object Notices {
    private const val CHANNEL = "work"

    fun setUp(context: Context) {
        if (Build.VERSION.SDK_INT >= 26) {
            val ch = NotificationChannel(CHANNEL, "কাজের খবর", NotificationManager.IMPORTANCE_HIGH).apply { description = "হিসাব, কর্মী, নিয়োগ আর রুটের খবর" }
            context.getSystemService(NotificationManager::class.java).createNotificationChannel(ch)
        }
        val work = PeriodicWorkRequestBuilder<NoticeWorker>(15, TimeUnit.MINUTES)
            .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()).build()
        WorkManager.getInstance(context).enqueueUniquePeriodicWork("notices", ExistingPeriodicWorkPolicy.KEEP, work)
    }

    /** The new ones since the last look. The very first look only marks where they stand, so nobody gets a month at once. */
    suspend fun check(context: Context, token: String) {
        val prefs = context.getSharedPreferences("notices", Context.MODE_PRIVATE)
        val last = prefs.getLong("last", -1)
        val list = Api.get(token, "/notices" + if (last > 0) "?after=$last" else "").getJSONArray("data")
        if (list.length() == 0) {
            if (last < 0) prefs.edit().putLong("last", 0).apply()
            return
        }
        val newest = list.getJSONObject(0).getLong("id")
        if (last >= 0) (minOf(list.length(), 8) - 1 downTo 0).forEach { show(context, list.getJSONObject(it)) }
        prefs.edit().putLong("last", newest).apply()
    }

    fun forget(context: Context) = context.getSharedPreferences("notices", Context.MODE_PRIVATE).edit().clear().apply()

    private fun show(context: Context, n: JSONObject) {
        if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
        val open = Intent(context, MainActivity::class.java).putExtra("open", n.optString("url", "/dashboard")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        val tap = PendingIntent.getActivity(context, n.optInt("id"), open, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val note = NotificationCompat.Builder(context, CHANNEL).setSmallIcon(R.drawable.ic_stat).setColor(0xFF007A5F.toInt())
            .setContentTitle(n.optString("title")).setContentText(n.optString("body")).setStyle(NotificationCompat.BigTextStyle().bigText(n.optString("body")))
            .setAutoCancel(true).setContentIntent(tap).setPriority(NotificationCompat.PRIORITY_HIGH).build()
        runCatching { NotificationManagerCompat.from(context).notify(n.optInt("id"), note) }
    }
}

class NoticeWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val token = Session(applicationContext).token ?: return Result.success()
        Api.init(applicationContext)
        val e = runCatching { Notices.check(applicationContext, token) }.exceptionOrNull() ?: return Result.success()
        // No net or a busy server: tried again soon, so a notice that Firebase announced does not wait for the next quarter of an hour. A refusal is final.
        val status = (e as? ApiError)?.status ?: return Result.success()
        return if ((status == 0 || status >= 500) && runAttemptCount < 4) Result.retry() else Result.success()
    }
}
