package com.jansamvaad.aarogyaflow

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Build
import android.os.Bundle
import android.os.CancellationSignal
import android.os.Handler
import android.os.Looper
import androidx.core.content.ContextCompat
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.WritableMap
import java.util.concurrent.atomic.AtomicBoolean

class NativeGpsModule(reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  override fun getName(): String = "NativeGps"

  private fun hasPermission(): Boolean {
    return try {
      val fine = ContextCompat.checkSelfPermission(
        reactApplicationContext,
        Manifest.permission.ACCESS_FINE_LOCATION
      ) == PackageManager.PERMISSION_GRANTED
      val coarse = ContextCompat.checkSelfPermission(
        reactApplicationContext,
        Manifest.permission.ACCESS_COARSE_LOCATION
      ) == PackageManager.PERMISSION_GRANTED
      fine || coarse
    } catch (_: Throwable) {
      false
    }
  }

  private fun isMockLocation(loc: Location): Boolean {
    return try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        loc.isMock
      } else {
        @Suppress("DEPRECATION")
        loc.isFromMockProvider
      }
    } catch (_: Throwable) {
      false
    }
  }

  private fun locationToMap(loc: Location): WritableMap {
    val coords = Arguments.createMap().apply {
      putDouble("latitude", loc.latitude)
      putDouble("longitude", loc.longitude)
      if (loc.hasAccuracy()) {
        putDouble("accuracy", loc.accuracy.toDouble())
      } else {
        putNull("accuracy")
      }
      if (loc.hasAltitude()) {
        putDouble("altitude", loc.altitude)
      }
    }
    return Arguments.createMap().apply {
      putMap("coords", coords)
      putDouble("timestamp", loc.time.toDouble())
      putString("provider", loc.provider ?: "gps")
      putBoolean("mocked", isMockLocation(loc))
    }
  }

  @SuppressLint("MissingPermission")
  private fun bestLastKnown(lm: LocationManager, maxAgeMs: Long): Location? {
    if (!hasPermission()) return null
    val providers = listOf(
      LocationManager.GPS_PROVIDER,
      LocationManager.NETWORK_PROVIDER,
      LocationManager.PASSIVE_PROVIDER
    )
    var best: Location? = null
    val now = System.currentTimeMillis()
    for (p in providers) {
      val candidate = try {
        lm.getLastKnownLocation(p)
      } catch (_: Throwable) {
        null
      } ?: continue
      if (maxAgeMs > 0 && candidate.time > 0 && (now - candidate.time) > maxAgeMs) {
        continue
      }
      if (best == null) {
        best = candidate
      } else {
        val candAcc = if (candidate.hasAccuracy()) candidate.accuracy else Float.MAX_VALUE
        val bestAcc = if (best.hasAccuracy()) best.accuracy else Float.MAX_VALUE
        if (candAcc < bestAcc || (candidate.time - best.time) > 30_000L) {
          best = candidate
        }
      }
    }
    return best
  }

  @ReactMethod
  fun hasServicesEnabled(promise: Promise) {
    try {
      val lm = reactApplicationContext.getSystemService(Context.LOCATION_SERVICE) as? LocationManager
      if (lm == null) {
        promise.resolve(false)
        return
      }
      val gps = try { lm.isProviderEnabled(LocationManager.GPS_PROVIDER) } catch (_: Throwable) { false }
      val net = try { lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER) } catch (_: Throwable) { false }
      promise.resolve(gps || net)
    } catch (_: Throwable) {
      try { promise.resolve(false) } catch (_: Throwable) {}
    }
  }

  @ReactMethod
  fun getLastKnownPosition(maxAgeMs: Double, promise: Promise) {
    try {
      if (!hasPermission()) {
        promise.resolve(null)
        return
      }
      val lm = reactApplicationContext.getSystemService(Context.LOCATION_SERVICE) as? LocationManager
      if (lm == null) {
        promise.resolve(null)
        return
      }
      val loc = bestLastKnown(lm, maxAgeMs.toLong())
      promise.resolve(if (loc != null) locationToMap(loc) else null)
    } catch (t: Throwable) {
      try { promise.reject("NATIVE_GPS_ERR", t.message, t) } catch (_: Throwable) {}
    }
  }

  @SuppressLint("MissingPermission")
  @ReactMethod
  fun getCurrentPosition(highAccuracy: Boolean, timeoutMs: Double, promise: Promise) {
    try {
      if (!hasPermission()) {
        promise.reject("PERMISSION_DENIED", "Location permission not granted")
        return
      }
      val lm = reactApplicationContext.getSystemService(Context.LOCATION_SERVICE) as? LocationManager
      if (lm == null) {
        promise.reject("UNAVAILABLE", "LocationManager unavailable")
        return
      }
      val gpsEnabled = try { lm.isProviderEnabled(LocationManager.GPS_PROVIDER) } catch (_: Throwable) { false }
      val netEnabled = try { lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER) } catch (_: Throwable) { false }
      if (!gpsEnabled && !netEnabled) {
        promise.reject("GPS_DISABLED", "Location providers disabled")
        return
      }

      val provider = when {
        highAccuracy && gpsEnabled -> LocationManager.GPS_PROVIDER
        netEnabled -> LocationManager.NETWORK_PROVIDER
        else -> LocationManager.GPS_PROVIDER
      }

      val settled = AtomicBoolean(false)
      val handler = Handler(Looper.getMainLooper())
      var cancelSignal: CancellationSignal? = null
      var activeListener: LocationListener? = null

      val cleanup = {
        try { cancelSignal?.cancel() } catch (_: Throwable) {}
        activeListener?.let { l ->
          try { lm.removeUpdates(l) } catch (_: Throwable) {}
        }
      }

      val safeResolve = { loc: Location ->
        if (settled.compareAndSet(false, true)) {
          handler.removeCallbacksAndMessages(null)
          cleanup()
          try {
            promise.resolve(locationToMap(loc))
          } catch (t: Throwable) {
            try { promise.reject("SERIALIZE_ERR", t.message, t) } catch (_: Throwable) {}
          }
        }
      }

      val safeReject = { code: String, msg: String ->
        if (settled.compareAndSet(false, true)) {
          handler.removeCallbacksAndMessages(null)
          cleanup()
          try { promise.reject(code, msg) } catch (_: Throwable) {}
        }
      }

      val effectiveTimeout = timeoutMs.toLong().coerceIn(2000L, 15000L)
      handler.postDelayed({
        if (!settled.get()) {
          if (!highAccuracy) {
            val fallback = bestLastKnown(lm, 600_000L)
            if (fallback != null) {
              safeResolve(fallback)
              return@postDelayed
            }
          }
          safeReject("LOCATION_TIMEOUT", "Timed out waiting for location")
        }
      }, effectiveTimeout)

      handler.post {
        try {
          if (settled.get()) return@post
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            val sig = CancellationSignal()
            cancelSignal = sig
            lm.getCurrentLocation(
              provider,
              sig,
              ContextCompat.getMainExecutor(reactApplicationContext)
            ) { loc ->
              if (loc != null) {
                safeResolve(loc)
              } else if (!highAccuracy) {
                val fallback = bestLastKnown(lm, 600_000L)
                if (fallback != null) safeResolve(fallback)
                else safeReject("UNAVAILABLE", "Location returned null")
              } else {
                safeReject("UNAVAILABLE", "GPS fix unavailable")
              }
            }
          } else {
            val listener = object : LocationListener {
              override fun onLocationChanged(location: Location) {
                safeResolve(location)
              }
              @Deprecated("Deprecated in Android API 29")
              override fun onStatusChanged(p: String?, status: Int, extras: Bundle?) {}
              override fun onProviderEnabled(p: String) {}
              override fun onProviderDisabled(p: String) {}
            }
            activeListener = listener
            lm.requestLocationUpdates(provider, 0L, 0f, listener, Looper.getMainLooper())
            if (!highAccuracy && gpsEnabled && netEnabled && provider != LocationManager.GPS_PROVIDER) {
              try {
                lm.requestLocationUpdates(LocationManager.GPS_PROVIDER, 0L, 0f, listener, Looper.getMainLooper())
              } catch (_: Throwable) {}
            }
          }
        } catch (t: Throwable) {
          safeReject("NATIVE_GPS_ERR", t.message ?: "GPS request failed")
        }
      }
    } catch (t: Throwable) {
      try { promise.reject("NATIVE_GPS_ERR", t.message ?: "GPS error", t) } catch (_: Throwable) {}
    }
  }
}
