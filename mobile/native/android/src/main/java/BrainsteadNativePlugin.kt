// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

// The app's native side on Android: finding the computer over Bonjour (as two-edged-sword's does), and the
// pairing encrypted with a key the Keystore holds. The app's own storage is private already, and the
// manifest leaves it out of backups.

package com.wayned.brainstead.plugin

import android.app.Activity
import android.content.ClipData
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.print.PdfPrint
import android.print.PrintAttributes
import android.provider.MediaStore
import android.provider.Settings
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import android.view.HapticFeedbackConstants
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.Permission
import app.tauri.annotation.PermissionCallback
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSArray
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.File
import java.security.KeyStore
import java.util.UUID
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import org.json.JSONObject

@InvokeArg
class DiscoverArgs {
  var ask: Boolean = false
}

@InvokeArg
class SecretArgs {
  var value: String? = null
}

@InvokeArg
class PdfArgs {
  lateinit var html: String
  lateinit var title: String
  var landscape: Boolean = false
}

@InvokeArg
class FileArgs {
  lateinit var path: String
  lateinit var mime: String
}

@InvokeArg
class LockArgs {
  var on: Boolean = false
  var ask: Boolean = true
}

@TauriPlugin(
  permissions = [Permission(strings = ["android.permission.ACCESS_LOCAL_NETWORK"], alias = "localNetwork")],
)
class BrainsteadNativePlugin(private val activity: Activity) : Plugin(activity) {
  /** What the system's bars and the keyboard cover, in CSS pixels, for the page (mobile/src/native/frame.ts). */
  private class Insets {
    @Volatile var top = 0.0

    @Volatile var bottom = 0.0

    @Volatile var keyboard = 0.0

    @JavascriptInterface fun top() = top

    @JavascriptInterface fun bottom() = bottom

    @JavascriptInterface fun keyboard() = keyboard
  }

  private val insets = Insets()
  private val lock = Lock(activity)
  private var web: WebView? = null

  /** Held until its PDF is written. */
  private var printing: WebView? = null

  /** Text another app shared, until the page takes it for its Capture sheet. */
  private var shared: JSObject? = null

  override fun onNewIntent(intent: Intent) = takeIn(intent)

  private fun takeIn(intent: Intent?) {
    if (intent?.action != Intent.ACTION_SEND) return
    val text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString() ?: ""
    val title = (intent.getStringExtra(Intent.EXTRA_SUBJECT) ?: intent.getStringExtra(Intent.EXTRA_TITLE)) ?: ""
    // Taken once: not again when the app is opened from the recent ones, or made afresh.
    val again = intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0
    activity.intent = Intent(Intent.ACTION_MAIN)
    if (again || (text.isBlank() && title.isBlank())) return
    shared = JSObject().put("title", title).put("text", text)
    web?.post { web?.evaluateJavascript("window.dispatchEvent(new Event('brainstead-shared'))", null) }
  }

  @Command
  fun sharedTake(invoke: Invoke) {
    val list = JSArray()
    shared?.let { list.put(it) }
    shared = null
    invoke.resolve(JSObject().put("list", list))
  }

  /** Nothing's kept here: what's taken is in the Capture sheet. */
  @Command
  fun sharedDone(invoke: Invoke) = invoke.resolve()

  override fun onPause() = lock.leaving()

  override fun onResume() = lock.back()

  override fun load(webView: WebView) {
    web = webView
    takeIn(activity.intent)
    activity.runOnUiThread { lock.start(webView) }
    webView.addJavascriptInterface(insets, "BrainsteadInsets")
    ViewCompat.setOnApplyWindowInsetsListener(webView) { _, wi ->
      val bars = wi.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
      val density = activity.resources.displayMetrics.density.toDouble()
      insets.top = bars.top / density
      insets.bottom = bars.bottom / density
      insets.keyboard = wi.getInsets(WindowInsetsCompat.Type.ime()).bottom / density
      webView.evaluateJavascript("window.dispatchEvent(new Event('brainstead-insets'))", null)
      // Kept from the web view, which would make room for the keyboard a second time in newer versions.
      WindowInsetsCompat.CONSUMED
    }
    webView.settings.setSupportZoom(false)
    // Back closes what's open in the page; with nothing open, the app goes away as others do.
    val back =
      object : OnBackPressedCallback(true) {
        override fun handleOnBackPressed() {
          if (lock.locked) {
            activity.moveTaskToBack(true)
            return
          }
          webView.evaluateJavascript("!!(window.brainsteadBack && window.brainsteadBack())") {
            if (it != "true") activity.moveTaskToBack(true)
          }
        }
      }
    activity.runOnUiThread { (activity as? AppCompatActivity)?.onBackPressedDispatcher?.addCallback(back) }
  }

  /** Computers with Brainstead open on this Wi-Fi, found over Bonjour for three seconds, then each
   *  resolved in turn (older Androids resolve one at a time): name, address, port. */
  // From Android 17 the search needs the local network permission: without it Android shows its own device
  // picker for each search, which took the app to the background and, coming back, started another. It's
  // asked for only with ask (pairing, or Sync pressed); an automatic sync without it finds nothing, quietly.
  @Command
  fun discover(invoke: Invoke) {
    val ask = invoke.parseArgs(DiscoverArgs::class.java).ask
    val perm = "android.permission.ACCESS_LOCAL_NETWORK"
    when {
      android.os.Build.VERSION.SDK_INT < 37 ||
        activity.checkSelfPermission(perm) == android.content.pm.PackageManager.PERMISSION_GRANTED -> search(invoke)

      ask -> requestPermissionForAlias("localNetwork", invoke, "localNetworkAnswered")

      else -> invoke.resolve(JSObject().apply { put("list", JSArray()) })
    }
  }

  @PermissionCallback
  private fun localNetworkAnswered(invoke: Invoke) {
    if (getPermissionState("localNetwork") == app.tauri.PermissionState.GRANTED) {
      search(invoke)
    } else {
      invoke.resolve(JSObject().apply { put("list", JSArray()) })
    }
  }

  private fun search(invoke: Invoke) {
    val nsd = activity.getSystemService(Context.NSD_SERVICE) as NsdManager
    val seen = mutableListOf<NsdServiceInfo>()
    val listener = object : NsdManager.DiscoveryListener {
      override fun onDiscoveryStarted(t: String) {}
      override fun onDiscoveryStopped(t: String) {}
      override fun onStartDiscoveryFailed(t: String, code: Int) {}
      override fun onStopDiscoveryFailed(t: String, code: Int) {}
      override fun onServiceFound(s: NsdServiceInfo) {
        synchronized(seen) { if (seen.none { it.serviceName == s.serviceName }) seen.add(s) }
      }
      override fun onServiceLost(s: NsdServiceInfo) {}
    }
    try {
      nsd.discoverServices("_brainstead._tcp", NsdManager.PROTOCOL_DNS_SD, listener)
    } catch (_: Exception) {
      invoke.resolve(JSObject().apply { put("list", JSArray()) })
      return
    }
    Handler(Looper.getMainLooper()).postDelayed({
      try {
        nsd.stopServiceDiscovery(listener)
      } catch (_: Exception) {}
      val todo = synchronized(seen) { seen.toMutableList() }
      val out = JSArray()
      fun next() {
        val s = todo.removeFirstOrNull()
        if (s == null) {
          invoke.resolve(JSObject().apply { put("list", out) })
          return
        }
        @Suppress("DEPRECATION")
        nsd.resolveService(
          s,
          object : NsdManager.ResolveListener {
            override fun onResolveFailed(i: NsdServiceInfo, code: Int) {
              next()
            }
            override fun onServiceResolved(i: NsdServiceInfo) {
              // An IPv4 address if there is one: an IPv6 link-local one (fe80::) can't be connected to
              // without its interface, and a connect to it fails ("invalid argument").
              @Suppress("DEPRECATION")
              val all: List<java.net.InetAddress> =
                if (android.os.Build.VERSION.SDK_INT >= 34) i.hostAddresses else listOfNotNull(i.host)
              // The computer announces every address it has, its loopback (127.0.0.1) among them, which
              // here would be the phone itself: a home-network one (192.168…, 10…) first.
              val usable = all.filter { !it.isLoopbackAddress && !it.isLinkLocalAddress && !it.isAnyLocalAddress }
              val pick = usable.firstOrNull { it is java.net.Inet4Address && it.isSiteLocalAddress }
                ?: usable.firstOrNull { it is java.net.Inet4Address }
                ?: usable.firstOrNull()
              // A home-network IPv4 address resolved now first (current, should the computer's have changed);
              // else the one the computer put in its announcement (host.rs), as Android may resolve only fe80::.
              val told = i.attributes["ip"]?.let { String(it) }?.takeIf { it.isNotBlank() }
              val v4 = usable.firstOrNull { it is java.net.Inet4Address && it.isSiteLocalAddress }?.hostAddress
              val host = v4 ?: told ?: pick?.hostAddress
              if (host !=
                null
              ) {
                out.put(
                  JSObject().apply {
                    put("name", i.serviceName)
                    put("host", host.substringBefore('%'))
                    put("port", i.port)
                  },
                )
              }
              next()
            }
          },
        )
      }
      next()
    }, 3000)
  }

  @Command
  fun deviceName(invoke: Invoke) {
    val named = Settings.Global.getString(activity.contentResolver, Settings.Global.DEVICE_NAME)
    invoke.resolve(JSObject().apply { put("value", named?.takeIf { it.isNotBlank() } ?: Build.MODEL) })
  }

  private fun key(): SecretKey {
    val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    (store.getKey(KEY, null) as? SecretKey)?.let { return it }
    val make = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
    make.init(
      KeyGenParameterSpec.Builder(KEY, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
        .setKeySize(256)
        .build(),
    )
    return make.generateKey()
  }

  private fun prefs() = activity.getSharedPreferences("brainstead", Context.MODE_PRIVATE)

  @Command
  fun secretGet(invoke: Invoke) {
    try {
      val kept = prefs().getString("pairing", null)
      val value =
        kept?.split(":")?.let { (iv, text) ->
          val c = Cipher.getInstance(CIPHER)
          c.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, Base64.decode(iv, Base64.NO_WRAP)))
          String(c.doFinal(Base64.decode(text, Base64.NO_WRAP)), Charsets.UTF_8)
        }
      invoke.resolve(JSObject().apply { put("value", value) })
    } catch (e: Exception) {
      invoke.reject("The pairing couldn't be read: ${e.message}")
    }
  }

  @Command
  fun secretSet(invoke: Invoke) {
    try {
      val value = invoke.parseArgs(SecretArgs::class.java).value
      val kept =
        value?.let {
          val c = Cipher.getInstance(CIPHER)
          c.init(Cipher.ENCRYPT_MODE, key())
          val text = c.doFinal(it.toByteArray(Charsets.UTF_8))
          Base64.encodeToString(c.iv, Base64.NO_WRAP) + ":" + Base64.encodeToString(text, Base64.NO_WRAP)
        }
      val saved = prefs().edit().apply { if (kept == null) remove("pairing") else putString("pairing", kept) }.commit()
      if (saved) invoke.resolve() else invoke.reject("The pairing couldn't be saved.")
    } catch (e: Exception) {
      invoke.reject("The pairing couldn't be saved: ${e.message}")
    }
  }

  /** By Android's own printing: Chromium breaks the pages and draws the footer from the page's print styles. */
  @Command
  fun pdf(invoke: Invoke) {
    val args = invoke.parseArgs(PdfArgs::class.java)
    activity.runOnUiThread {
      val view = WebView(activity)
      printing = view
      // It's drawn already: nothing in a note runs, and nothing is fetched.
      view.settings.javaScriptEnabled = false
      view.settings.blockNetworkLoads = true
      var started = false
      view.webViewClient =
        object : WebViewClient() {
          override fun onPageFinished(v: WebView, url: String?) {
            if (started) return
            started = true
            // A moment for its fonts, which come with it. Not the view's own queue, which waits until
            // it's on screen, and this one never is.
            Handler(Looper.getMainLooper()).postDelayed({
              try {
                write(v, args, invoke)
              } catch (e: Exception) {
                printing = null
                invoke.reject("The PDF couldn't be made: ${e.message}")
              }
            }, 300)
          }

          override fun onRenderProcessGone(v: WebView, detail: RenderProcessGoneDetail): Boolean {
            printing = null
            v.destroy()
            invoke.reject("The note is too big to print.")
            return true
          }
        }
      view.loadDataWithBaseURL(null, args.html, "text/html", "utf-8", null)
    }
  }

  private fun write(view: WebView, args: PdfArgs, invoke: Invoke) {
    val a4 = PrintAttributes.MediaSize.ISO_A4
    val look =
      PrintAttributes
        .Builder()
        .setMediaSize(if (args.landscape) a4.asLandscape() else a4.asPortrait())
        .setResolution(PrintAttributes.Resolution("pdf", "pdf", 300, 300))
        // The page's own print styles set them.
        .setMinMargins(PrintAttributes.Margins.NO_MARGINS)
        .build()
    val to = File(activity.cacheDir, "${UUID.randomUUID()}.pdf")
    PdfPrint.write(view.createPrintDocumentAdapter(args.title), look, to) { why ->
      printing = null
      view.destroy()
      if (why == null) {
        invoke.resolve(JSObject().put("value", to.path))
      } else {
        to.delete()
        invoke.reject("The PDF couldn't be made: $why")
      }
    }
  }

  @Command
  fun share(invoke: Invoke) {
    val args = invoke.parseArgs(FileArgs::class.java)
    val file = File(args.path)
    val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.fileprovider", file)
    val send =
      Intent(Intent.ACTION_SEND)
        .setType(args.mime)
        .putExtra(Intent.EXTRA_STREAM, uri)
        .putExtra(Intent.EXTRA_TITLE, file.name)
        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    // The chooser reads it too, for its preview.
    send.clipData = ClipData.newRawUri(file.name, uri)
    activity.runOnUiThread {
      activity.startActivity(Intent.createChooser(send, null))
      invoke.resolve()
    }
  }

  /** Into Downloads. */
  @Command
  fun save(invoke: Invoke) {
    val args = invoke.parseArgs(FileArgs::class.java)
    if (Build.VERSION.SDK_INT < 29) return invoke.reject("Saving needs Android 10. Use Share instead.")
    val files = activity.contentResolver
    val about =
      ContentValues().apply {
        put(MediaStore.Downloads.DISPLAY_NAME, File(args.path).name)
        put(MediaStore.Downloads.MIME_TYPE, args.mime)
        put(MediaStore.Downloads.IS_PENDING, 1)
      }
    val uri =
      files.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, about) ?: return invoke.reject("Downloads can't be written to.")
    try {
      files.openOutputStream(uri)!!.use { out -> File(args.path).inputStream().use { it.copyTo(out) } }
      files.update(uri, ContentValues().apply { put(MediaStore.Downloads.IS_PENDING, 0) }, null, null)
      invoke.resolve()
    } catch (e: Exception) {
      files.delete(uri, null, null)
      invoke.reject("The file couldn't be saved: ${e.message}")
    }
  }

  private fun answer(invoke: Invoke) = invoke.resolve(JSObject().put("on", lock.on ?: JSONObject.NULL).put("by", lock.by ?: JSONObject.NULL))

  @Command
  fun lockGet(invoke: Invoke) = answer(invoke)

  @Command
  fun lockSet(invoke: Invoke) {
    val args = invoke.parseArgs(LockArgs::class.java)
    activity.runOnUiThread {
      val set = {
        lock.set(args.on)
        answer(invoke)
      }
      if (args.ask) {
        lock.ask(if (args.on) "Lock Brainstead" else "Stop locking Brainstead") { if (it) set() else answer(invoke) }
      } else {
        set()
      }
    }
  }

  @Command
  fun tap(invoke: Invoke) {
    activity.runOnUiThread {
      web?.performHapticFeedback(if (Build.VERSION.SDK_INT >= 30) HapticFeedbackConstants.CONFIRM else HapticFeedbackConstants.CONTEXT_CLICK)
    }
    invoke.resolve()
  }

  /** The app's own storage is private and encrypted by Android. */
  @Command
  fun protect(invoke: Invoke) {
    invoke.resolve()
  }

  private companion object {
    const val KEY = "brainstead-pairing"
    const val CIPHER = "AES/GCM/NoPadding"
  }
}
