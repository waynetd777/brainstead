// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

// The app's lock: covers the app and asks for a fingerprint, face or the device's PIN when it's opened, or
// come back to after a minute. The app switcher shows no notes while it's on.

package com.wayned.brainstead.plugin

import android.app.Activity
import android.app.KeyguardManager
import android.content.Context
import android.content.res.ColorStateList
import android.content.res.Configuration
import android.graphics.Color
import android.os.Build
import android.os.SystemClock
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.WebView
import android.widget.Button
import android.widget.FrameLayout
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_WEAK
import androidx.biometric.BiometricManager.Authenticators.DEVICE_CREDENTIAL
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner

class Lock(private val activity: Activity) {
  private var web: WebView? = null
  private var cover: View? = null
  private var button: Button? = null
  private var asking = false

  /** When the app went away: this clock runs while the device sleeps, and can't be set back. */
  private var left: Long? = null

  var locked = false
    private set

  private fun prefs() = activity.getSharedPreferences("lock", Context.MODE_PRIVATE)

  /** Null until it's been chosen. */
  val on: Boolean?
    get() = if (prefs().contains("on")) prefs().getBoolean("on", false) else null

  /** What it asks for. Null when the device has no lock of its own. */
  val by: String?
    get() {
      val guard = activity.getSystemService(Context.KEYGUARD_SERVICE) as KeyguardManager
      if (!guard.isDeviceSecure) return null
      val known = BiometricManager.from(activity).canAuthenticate(BIOMETRIC_WEAK) == BiometricManager.BIOMETRIC_SUCCESS
      return if (known) "fingerprint, face or PIN" else "PIN, pattern or password"
    }

  private val active get() = on == true && by != null

  fun start(webView: WebView) {
    web = webView
    hideFromSwitcher(active)
    if (!active) return
    locked = true
    show()
    // At launch the app is on screen before the web view is made; else back() asks.
    if ((activity as? LifecycleOwner)?.lifecycle?.currentState?.isAtLeast(Lifecycle.State.RESUMED) == true) unlock()
  }

  fun set(v: Boolean) {
    prefs().edit().putBoolean("on", v).apply()
    hideFromSwitcher(active)
  }

  private fun hideFromSwitcher(v: Boolean) {
    if (Build.VERSION.SDK_INT >= 33) activity.setRecentsScreenshotEnabled(!v)
  }

  fun leaving() {
    // The PIN's own screen takes the app's place for a moment.
    if (!active || asking) return
    if (left == null) left = SystemClock.elapsedRealtime()
    // Before Android 13, nothing else keeps the notes out of the app switcher.
    if (Build.VERSION.SDK_INT < 33) activity.window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
  }

  fun back() {
    if (Build.VERSION.SDK_INT < 33) activity.window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
    if (asking) return
    left?.let { if (active && SystemClock.elapsedRealtime() - it > GRACE) locked = true }
    left = null
    if (!locked) return
    if (!active) return open()
    show()
    unlock()
  }

  fun ask(why: String, done: (Boolean) -> Unit) {
    val at = activity as? FragmentActivity ?: return done(false)
    asking = true
    val answer = { ok: Boolean ->
      asking = false
      done(ok)
    }
    val prompt =
      BiometricPrompt(
        at,
        ContextCompat.getMainExecutor(activity),
        object : BiometricPrompt.AuthenticationCallback() {
          override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) = answer(true)

          override fun onAuthenticationError(code: Int, message: CharSequence) = answer(false)
        },
      )
    prompt.authenticate(
      BiometricPrompt.PromptInfo
        .Builder()
        .setTitle(why)
        .setAllowedAuthenticators(BIOMETRIC_WEAK or DEVICE_CREDENTIAL)
        .build(),
    )
  }

  private fun unlock() {
    if (asking) return
    button?.visibility = View.INVISIBLE
    ask("Unlock Brainstead") { if (it) open() else button?.visibility = View.VISIBLE }
  }

  private fun open() {
    locked = false
    web?.visibility = View.VISIBLE
    // What the bars cover isn't said to a view that's hidden.
    web?.requestApplyInsets()
    (cover?.parent as? ViewGroup)?.removeView(cover)
    cover = null
    button = null
  }

  private fun show() {
    web?.visibility = View.INVISIBLE
    if (cover != null) return
    val dark = activity.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES
    val b =
      Button(activity).apply {
        text = "Unlock"
        isAllCaps = false
        setTextColor(Color.WHITE)
        backgroundTintList = ColorStateList.valueOf(BLUE)
        setOnClickListener { unlock() }
      }
    val page =
      FrameLayout(activity).apply {
        setBackgroundColor(if (dark) GROUND_DARK else GROUND)
        // Nothing gets through to what's under it.
        isClickable = true
        val wrap = ViewGroup.LayoutParams.WRAP_CONTENT
        addView(b, FrameLayout.LayoutParams(wrap, wrap, Gravity.CENTER))
      }
    val fill = ViewGroup.LayoutParams.MATCH_PARENT
    activity.addContentView(page, ViewGroup.LayoutParams(fill, fill))
    cover = page
    button = b
  }

  private companion object {
    const val GRACE = 60_000L

    // The app's own (src/styles.css).
    val GROUND = Color.parseColor("#fbfcfe")
    val GROUND_DARK = Color.parseColor("#111418")
    val BLUE = Color.parseColor("#1d5fd6")
  }
}
