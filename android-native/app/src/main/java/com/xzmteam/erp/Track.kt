package com.xzmteam.erp

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Build
import android.os.Looper
import androidx.core.content.ContextCompat
import kotlinx.coroutines.CancellableContinuation
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull
import kotlin.coroutines.resume

/**
 * A rider's location at work (owner, 28 Dec 2026): only while the app is open on the screen, once in 5 minutes, after the rider
 * agreed, with a mark on the screen the whole time. Never in the background; only the owner sees it on "লোকেশন হাজিরা".
 */
object Track {
    const val EVERY_MS = 5 * 60 * 1000L

    fun allowed(context: Context) = ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED ||
        ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED

    /** The phone's location now, or the last one it knows; null when Location is off. */
    @SuppressLint("MissingPermission")
    suspend fun now(context: Context): Location? {
        if (!allowed(context)) return null
        val lm = context.getSystemService(LocationManager::class.java) ?: return null
        val provider = when {
            lm.isProviderEnabled(LocationManager.GPS_PROVIDER) -> LocationManager.GPS_PROVIDER
            lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER) -> LocationManager.NETWORK_PROVIDER
            else -> return null
        }
        // Some makers' phones refuse with an error when only the approximate location is allowed: no location then, not a crash of the app.
        val fresh = runCatching { withTimeoutOrNull(30_000) {
            suspendCancellableCoroutine { c: CancellableContinuation<Location?> ->
                if (Build.VERSION.SDK_INT >= 30) {
                    lm.getCurrentLocation(provider, null, context.mainExecutor) { if (c.isActive) c.resume(it) }
                } else {
                    val listener = object : LocationListener {
                        override fun onLocationChanged(l: Location) { if (c.isActive) c.resume(l) }
                        @Deprecated("old phones") override fun onStatusChanged(p: String?, s: Int, e: android.os.Bundle?) {}
                        override fun onProviderEnabled(p: String) {}
                        override fun onProviderDisabled(p: String) {}
                    }
                    @Suppress("DEPRECATION") lm.requestSingleUpdate(provider, listener, Looper.getMainLooper())
                    c.invokeOnCancellation { lm.removeUpdates(listener) }
                }
            }
        } }.getOrElse { if (it is kotlinx.coroutines.CancellationException) throw it; null }
        return fresh ?: runCatching { lm.getLastKnownLocation(provider) }.getOrNull()
    }

    suspend fun send(token: String, l: Location) = Api.send("POST", "/here", token, mapOf(
        "kind" to "ping", "lat" to "%.7f".format(java.util.Locale.US, l.latitude), "lng" to "%.7f".format(java.util.Locale.US, l.longitude), "accuracy" to l.accuracy.toInt().toString(),
    ))
}
