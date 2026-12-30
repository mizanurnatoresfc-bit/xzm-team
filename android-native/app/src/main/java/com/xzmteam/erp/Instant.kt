package com.xzmteam.erp

import android.app.Application
import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.OutOfQuotaPolicy
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions
import com.google.firebase.messaging.FirebaseMessaging
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import kotlinx.coroutines.tasks.await
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/**
 * Instant notifications through Firebase. The app is built without the Firebase project inside it: it takes the
 * project's options from the site (api/v1/push-config) once the owner has put the files on the hosting, so no new
 * build is needed. A message only says "look now"; the app then reads its notices as it does every 15 minutes.
 */
object Instant {
    private fun prefs(c: Context) = c.getSharedPreferences("instant", Context.MODE_PRIVATE)

    /** At the start of the app's process: Firebase from the options kept last time. */
    fun boot(c: Context) {
        val o = prefs(c).getString("options", null)?.let { runCatching { JSONObject(it) }.getOrNull() } ?: return
        init(c, o)
    }

    private fun init(c: Context, o: JSONObject): Boolean {
        if (FirebaseApp.getApps(c).isNotEmpty()) return true
        return runCatching {
            FirebaseApp.initializeApp(c, FirebaseOptions.Builder()
                .setProjectId(o.getString("project_id")).setApplicationId(o.getString("app_id"))
                .setApiKey(o.getString("api_key")).setGcmSenderId(o.optString("sender_id")).build())
            true
        }.getOrDefault(false)
    }

    /** When the app is open and signed in: start Firebase if the site has it, and tell the site this phone's token. */
    suspend fun start(c: Context, token: String) {
        val o = runCatching { Api.get(token, "/push-config").getJSONObject("data").optJSONObject("fcm") }.getOrNull() ?: return
        val kept = prefs(c).getString("options", null)
        if (kept != null && kept != o.toString() && FirebaseApp.getApps(c).isNotEmpty()) {
            prefs(c).edit().putString("options", o.toString()).apply()   // another project: takes effect on the next start
            return
        }
        prefs(c).edit().putString("options", o.toString()).apply()
        if (!init(c, o)) return
        val phone = runCatching { FirebaseMessaging.getInstance().token.await() }.getOrNull() ?: return
        val p = prefs(c)
        // Said again once a week: the site forgets a phone that Google once said was gone.
        if (p.getString("sent", null) == "$phone:$token" && System.currentTimeMillis() - p.getLong("sent_at", 0) < 7 * 86_400_000L) return
        runCatching { Api.send("POST", "/push-token", token, mapOf("token" to phone)) }.onSuccess {
            p.edit().putString("sent", "$phone:$token").putLong("sent_at", System.currentTimeMillis()).apply()
        }
    }

    /** The phone's own part of "phone:token". Google's has a colon in itself, the site's token has none. */
    fun sentPhone(sent: String?): String? = sent?.substringBeforeLast(':')

    /** At sign-out: the site stops telling this phone. */
    suspend fun forget(c: Context, token: String) {
        val phone = sentPhone(prefs(c).getString("sent", null))
        prefs(c).edit().remove("sent").apply()
        if (phone != null) runCatching { Api.send("DELETE", "/push-token", token, mapOf("token" to phone)) }
    }

    fun tokenChanged(c: Context) = prefs(c).edit().remove("sent").apply()

    fun lookNow(c: Context) {
        val work = OneTimeWorkRequestBuilder<NoticeWorker>().setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST)
            .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .setBackoffCriteria(BackoffPolicy.LINEAR, 30, TimeUnit.SECONDS).build()
        WorkManager.getInstance(c).enqueueUniqueWork("look-now", ExistingWorkPolicy.REPLACE, work)
    }
}

class LookService : FirebaseMessagingService() {
    override fun onMessageReceived(message: RemoteMessage) {
        if (message.data["look"] != null) Instant.lookNow(applicationContext)
    }

    override fun onNewToken(token: String) {
        Instant.tokenChanged(applicationContext)
        Session(applicationContext).token ?: return
        WorkManager.getInstance(applicationContext).enqueueUniqueWork("push-token", ExistingWorkPolicy.REPLACE,
            OneTimeWorkRequestBuilder<TokenWorker>().setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()).build())
    }
}

class TokenWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val token = Session(applicationContext).token ?: return Result.success()
        Api.init(applicationContext)
        Instant.start(applicationContext, token)
        return Result.success()
    }
}

class XzmApp : Application() {
    override fun onCreate() {
        super.onCreate()
        Instant.boot(this)
    }
}
