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
import android.os.Handler
import android.os.Looper
import androidx.core.content.ContextCompat
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.WritableMap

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
      putDouble("latitude", if (loc.latitude.isFinite()) loc.latitude else 0.0)
      putDouble("longitude", if (loc.longitude.isFinite()) loc.longitude else 0.0)
      if (loc.hasAccuracy() && loc.accuracy.isFinite() && loc.accuracy > 0f) {
        putDouble("accuracy", loc.accuracy.toDouble())
      } else {
        putNull("accuracy")
      }
      if (loc.hasAltitude() && loc.altitude.isFinite()) {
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
  private fun bestLastKnown(lm: LocationManager, maxAgeMs: Long, highAccuracy: Boolean = false): Location? {
    if (!hasPermission()) return null
    val providers = buildList {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        add(LocationManager.FUSED_PROVIDER)
      }
      add(LocationManager.GPS_PROVIDER)
      add(LocationManager.NETWORK_PROVIDER)
      add(LocationManager.PASSIVE_PROVIDER)
    }
    var best: Location? = null
    val now = System.currentTimeMillis()
    for (p in providers) {
      val candidate = try {
        lm.getLastKnownLocation(p)
      } catch (_: Throwable) {
        null
      } ?: continue
      if (!candidate.latitude.isFinite() || !candidate.longitude.isFinite() ||
        (candidate.latitude == 0.0 && candidate.longitude == 0.0)
      ) {
        continue
      }
      if (maxAgeMs > 0 && candidate.time > 0 && (now - candidate.time) > maxAgeMs) {
        continue
      }
      val candAcc = if (candidate.hasAccuracy() && candidate.accuracy > 0f) candidate.accuracy else Float.MAX_VALUE
      // Never accept coarse cell-tower cached fixes (e.g. >100m on highAccuracy or >250m otherwise) over sharper GPS
      if (highAccuracy && candAcc > 100f) {
        continue
      }
      if (best == null) {
        best = candidate
      } else {
        val bestAcc = if (best.hasAccuracy() && best.accuracy > 0f) best.accuracy else Float.MAX_VALUE
        val significantlyNewer = (candidate.time - best.time) > 30_000L
        val acceptableCoarseness = candAcc <= maxOf(bestAcc * 1.5f, 35f)
        if (candAcc < bestAcc || (significantlyNewer && acceptableCoarseness)) {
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
      val fused = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
        try {
          lm.allProviders.contains(LocationManager.FUSED_PROVIDER) &&
            lm.isProviderEnabled(LocationManager.FUSED_PROVIDER)
        } catch (_: Throwable) { false }
      promise.resolve(gps || net || fused)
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
      val fusedEnabled = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
        try {
          lm.allProviders.contains(LocationManager.FUSED_PROVIDER) &&
            lm.isProviderEnabled(LocationManager.FUSED_PROVIDER)
        } catch (_: Throwable) { false }

      if (!gpsEnabled && !netEnabled && !fusedEnabled) {
        promise.reject("GPS_DISABLED", "Location providers disabled")
        return
      }

      val providersToUse = mutableListOf<String>()
      if (highAccuracy) {
        if (fusedEnabled) providersToUse.add(LocationManager.FUSED_PROVIDER)
        if (gpsEnabled) providersToUse.add(LocationManager.GPS_PROVIDER)
        if (netEnabled) providersToUse.add(LocationManager.NETWORK_PROVIDER)
        providersToUse.add(LocationManager.PASSIVE_PROVIDER)
      } else {
        if (fusedEnabled) providersToUse.add(LocationManager.FUSED_PROVIDER)
        if (netEnabled) providersToUse.add(LocationManager.NETWORK_PROVIDER)
        if (gpsEnabled) providersToUse.add(LocationManager.GPS_PROVIDER)
        providersToUse.add(LocationManager.PASSIVE_PROVIDER)
      }

      val targetAccMeters = if (highAccuracy) 35.0f else 100.0f
      val recentKnown = bestLastKnown(lm, if (highAccuracy) 120_000L else 300_000L, highAccuracy)
      if (recentKnown != null && !isMockLocation(recentKnown)) {
        val recentAcc = if (recentKnown.hasAccuracy() && recentKnown.accuracy > 0f) recentKnown.accuracy else Float.MAX_VALUE
        if (recentAcc <= targetAccMeters) {
          promise.resolve(locationToMap(recentKnown))
          return
        }
      }

      val lock = Any()
      var settled = false
      val handler = Handler(Looper.getMainLooper())
      val listeners = mutableListOf<LocationListener>()
      var bestLocation: Location? = null
      lateinit var timeoutRunnable: Runnable

      val cleanup = {
        val snapshot: List<LocationListener>
        synchronized(lock) {
          snapshot = listeners.toList()
          listeners.clear()
        }
        handler.post {
          for (l in snapshot) {
            try {
              lm.removeUpdates(l)
            } catch (_: Throwable) {}
          }
        }
      }

      val safeResolve = { loc: Location ->
        var shouldSettle = false
        synchronized(lock) {
          if (!settled) {
            settled = true
            shouldSettle = true
          }
        }
        if (shouldSettle) {
          try {
            handler.removeCallbacks(timeoutRunnable)
          } catch (_: Throwable) {}
          cleanup()
          try {
            promise.resolve(locationToMap(loc))
          } catch (t: Throwable) {
            try {
              promise.reject("SERIALIZE_ERR", t.message ?: "Serialization error", t)
            } catch (_: Throwable) {}
          }
        }
      }

      val safeReject = { code: String, msg: String ->
        var shouldSettle = false
        synchronized(lock) {
          if (!settled) {
            settled = true
            shouldSettle = true
          }
        }
        if (shouldSettle) {
          try {
            handler.removeCallbacks(timeoutRunnable)
          } catch (_: Throwable) {}
          cleanup()
          try {
            promise.reject(code, msg)
          } catch (_: Throwable) {}
        }
      }

      val onCandidate = { loc: Location ->
        try {
          val isMock = isMockLocation(loc)
          var resolveNow: Location? = null
          synchronized(lock) {
            if (!settled) {
              if (isMock) {
                resolveNow = loc
              } else {
                val acc = if (loc.hasAccuracy() && loc.accuracy > 0f) loc.accuracy else Float.MAX_VALUE
                // Ignore coarse cell-tower network fixes during high-accuracy capture so coordinates never jump km away
                val skipCoarse = highAccuracy && loc.provider == LocationManager.NETWORK_PROVIDER && acc > 150.0f
                if (!skipCoarse) {
                  val prev = bestLocation
                  val prevAcc = if (prev != null && prev.hasAccuracy() && prev.accuracy > 0f) prev.accuracy else Float.MAX_VALUE
                  if (prev == null || acc < prevAcc) {
                    bestLocation = loc
                  }
                  if (acc <= targetAccMeters) {
                    resolveNow = loc
                  }
                }
              }
            }
          }
          resolveNow?.let { safeResolve(it) }
        } catch (_: Throwable) {}
      }

      timeoutRunnable = Runnable {
        try {
          val best: Location?
          val isAlreadySettled: Boolean
          synchronized(lock) {
            isAlreadySettled = settled
            best = bestLocation
          }
          if (isAlreadySettled) return@Runnable
          if (best != null) {
            safeResolve(best)
            return@Runnable
          }
          // Even indoors without a fresh satellite lock, accept a recent non-mocked fused/Wi-Fi/GPS fix
          val fallback = bestLastKnown(lm, 600_000L, highAccuracy)
          if (fallback != null && !isMockLocation(fallback)) {
            safeResolve(fallback)
            return@Runnable
          }
          safeReject("LOCATION_TIMEOUT", "Timed out waiting for location")
        } catch (t: Throwable) {
          safeReject("NATIVE_GPS_ERR", t.message ?: "Timeout error")
        }
      }

      val effectiveTimeout = timeoutMs.toLong().coerceIn(2000L, 20000L)
      handler.postDelayed(timeoutRunnable, effectiveTimeout)

      handler.post {
        try {
          synchronized(lock) {
            if (settled) return@post
          }
          var registeredAny = false
          for (p in providersToUse.distinct()) {
            synchronized(lock) {
              if (settled) return@post
            }
            try {
              val listener = object : LocationListener {
                override fun onLocationChanged(location: Location) {
                  try {
                    onCandidate(location)
                  } catch (_: Throwable) {}
                }
                override fun onLocationChanged(locations: MutableList<Location>) {
                  try {
                    for (loc in locations) {
                      onCandidate(loc)
                    }
                  } catch (_: Throwable) {}
                }
                @Deprecated("Deprecated in Android API 29")
                override fun onStatusChanged(prov: String?, status: Int, extras: Bundle?) {}
                override fun onProviderEnabled(prov: String) {}
                override fun onProviderDisabled(prov: String) {}
              }
              synchronized(lock) {
                if (settled) return@post
                listeners.add(listener)
              }
              lm.requestLocationUpdates(p, 0L, 0f, listener, Looper.getMainLooper())
              registeredAny = true
            } catch (_: Throwable) {}
          }
          if (!registeredAny) {
            safeReject("UNAVAILABLE", "No active location providers available")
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
