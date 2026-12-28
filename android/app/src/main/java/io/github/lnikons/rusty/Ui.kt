package io.github.lnikons.rusty

import android.annotation.SuppressLint
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.MutableContextWrapper
import android.net.Uri
import android.os.PowerManager
import android.provider.Settings
import android.util.Base64
import android.util.Log
import android.view.HapticFeedbackConstants
import android.webkit.ConsoleMessage
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebViewCompat
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.File

/** Our own interface: files from the APK, no access to anything but the commands below. */
@SuppressLint("SetJavaScriptEnabled")
class Ui(private val app: Context) {
    val view = LiveWebView(MutableContextWrapper(app))
    private var port: JavaScriptReplyProxy? = null

    init {
        view.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            setSupportZoom(false)
        }
        view.setBackgroundColor(app.getColor(R.color.splash))
        view.isVerticalScrollBarEnabled = false
        view.isHorizontalScrollBarEnabled = false
        view.overScrollMode = WebView.OVER_SCROLL_NEVER
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
        WebViewCompat.addWebMessageListener(view, "rustyNative", setOf(ORIGIN)) { _, message, _, isMainFrame, reply ->
            if (isMainFrame) { port = reply; message.data?.let(::onMessage) }
        }
        view.webViewClient = Files()
        view.webChromeClient = object : WebChromeClient() {
            override fun onConsoleMessage(m: ConsoleMessage): Boolean {
                if (m.messageLevel() == ConsoleMessage.MessageLevel.ERROR) Log.w(TAG, "ui: ${m.message().take(300)} (${m.lineNumber()})")
                return true
            }
        }
        view.loadUrl("$ORIGIN/ui/index.html")
    }

    private inner class Files : WebViewClient() {
        override fun shouldInterceptRequest(v: WebView, r: WebResourceRequest): WebResourceResponse? {
            val url = r.url
            if ("${url.scheme}://${url.host}" != ORIGIN) return null
            val path = url.path.orEmpty().trimStart('/')
            val type = TYPES[path.substringAfterLast('.')]
            val body = if (path.startsWith("ui/") && ".." !in path && type != null) runCatching { app.assets.open(path) }.getOrNull() else null
            return if (body == null) WebResourceResponse("text/plain", "utf-8", 404, "Not Found", emptyMap(), ByteArrayInputStream(ByteArray(0)))
            else WebResourceResponse(type, if (type!!.startsWith("text")) "utf-8" else null, 200, "OK", mapOf("Content-Security-Policy" to CSP, "X-Content-Type-Options" to "nosniff"), body)
        }
        override fun shouldOverrideUrlLoading(v: WebView, r: WebResourceRequest) = true
        override fun onRenderProcessGone(v: WebView, detail: RenderProcessGoneDetail): Boolean {
            Core.main.post { if (Core.ui === this@Ui) Core.restart() }
            return true
        }
    }

    /** The name goes first, on its own line: `json` may come from the music page and must stay plain data. */
    fun emit(event: String, json: String) { port?.postMessage("$event\n$json") }

    private fun onMessage(raw: String) {
        val m = JSONObject(raw)
        val id = m.optInt("id")
        val a = m.optJSONObject("args") ?: JSONObject()
        val done = { value: Any? -> Core.main.post { emit("=", JSONObject().put("id", id).put("ok", value ?: JSONObject.NULL).toString()) }; Unit }
        val fail = { e: Throwable -> Core.main.post { emit("=", JSONObject().put("id", id).put("err", e.message ?: e.toString()).toString()) }; Unit }
        val inBackground = { work: () -> Any? -> Core.io.execute { runCatching(work).fold(done, fail) } }
        runCatching {
            when (m.optString("cmd")) {
                "engine_send" -> done(Core.engine?.send(a.getJSONObject("msg").toString())?.let { null })
                "engine_login" -> { Core.engine?.login(); done(null) }
                "engine_logout" -> { Core.engine?.logout(); done(null) }
                "ad_skip" -> { Core.engine?.showAd(); done(null) }
                "engine_show" -> { Core.engine?.open(); done(null) }
                "ui_ready" -> { done(null); Core.activity?.resendInsets(); Core.onUiReady() }
                "needs_app" -> { if (Core.activity?.shown != true) Now.needsApp(); done(null) }
                "haptic" -> { view.performHapticFeedback(HapticFeedbackConstants.LONG_PRESS); done(null) }
                "now" -> { Now.fromUi(a); done(null) }
                "tiles" -> { Now.tilesFromUi(a); done(null) }
                "bars" -> { Core.activity?.bars(a.optBoolean("dark", true)); done(null) }
                "can_back" -> { Core.activity?.canBack(a.optBoolean("on")); done(null) }
                "windows_accent" -> done(String.format("#%06x", app.getColor(android.R.color.system_accent1_500) and 0xffffff))
                "fetch_image" -> inBackground { Base64.encodeToString(a.getString("url").let { if (a.optBoolean("pin")) Covers.pin(app, it) else Covers.bytes(app, it) }, Base64.NO_WRAP) }
                "unpin_image" -> inBackground { Covers.unpin(app, a.getString("url")); null }
                "themes_list" -> inBackground { Themes.list(app) }
                "theme_css" -> inBackground { Themes.css(app, a.getString("name")) }
                "theme_save" -> inBackground { Themes.save(app, a.getString("name"), a.getString("ini"), a.optString("css").takeIf { !a.isNull("css") && it.isNotEmpty() }); null }
                "theme_delete" -> inBackground { Themes.delete(app, a.getString("name")); null }
                "theme_pick" -> Core.activity?.pickTheme { r -> r.fold(done, fail) } ?: done(null)
                "spicetify_list" -> done(JSONArray())
                "app_version" -> done(BuildConfig.VERSION_NAME)
                "update_check" -> inBackground { Updates.check() }
                "update_download" -> inBackground { Updates.download(app) { p -> Core.main.post { emit("update-progress", p.toString()) } }; null }
                "update_install" -> { Updates.install(Core.activity ?: error("no window")); done(null) }
                "open_link" -> {
                    val url = a.getString("url")
                    check(Rules.linkAllowed(url)) { "link is not allowed" }
                    Core.activity?.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addCategory(Intent.CATEGORY_BROWSABLE))
                    done(null)
                }
                "copy" -> {
                    app.getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("RustY", a.getString("text")))
                    done(null)
                }
                "share" -> {
                    val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, a.getString("text"))
                    Core.activity?.startActivity(Intent.createChooser(send, null))
                    done(null)
                }
                "battery" -> done(app.getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(app.packageName))
                "battery_ask" -> {
                    @SuppressLint("BatteryLife") // Played music is what this app is for, and the user presses the button.
                    val ask = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:${app.packageName}"))
                    Core.activity?.startActivity(ask)
                    done(null)
                }
                "app_settings" -> {
                    Core.activity?.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${app.packageName}")))
                    done(null)
                }
                "widget_pin" -> done(Widgets.pin(app, a.getString("name")))
                else -> error("unknown command")
            }
        }.onFailure(fail)
    }

    fun destroy() = view.destroy()

    companion object {
        /** Reserved by Google for files inside an app: never a real site. */
        const val ORIGIN = "https://appassets.androidplatform.net"
        private const val CSP = "default-src 'self'; connect-src 'self' https://lrclib.net; " +
            "img-src 'self' data: blob: https://*.googleusercontent.com https://*.ggpht.com https://i.ytimg.com https://*.gstatic.com https://music.youtube.com/image/; " +
            "style-src 'self' 'unsafe-inline'; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'"
        private val TYPES = mapOf("html" to "text/html", "js" to "text/javascript", "css" to "text/css", "svg" to "image/svg+xml", "woff2" to "font/woff2")
    }
}

/** Custom themes: one folder per theme with `color.ini` and, optionally, `user.css`, as on Windows. */
object Themes {
    private fun root(c: Context) = File(c.filesDir, "themes").apply { mkdirs() }
    private fun dir(c: Context, name: String): File {
        require(Rules.themeNameOk(name)) { "bad theme name" }
        return File(root(c), name)
    }

    fun list(c: Context): JSONArray {
        val out = JSONArray()
        root(c).listFiles().orEmpty().sortedBy { it.name.lowercase() }.forEach { d ->
            val schemes = runCatching { Rules.parseIni(File(d, "color.ini").readText()) }.getOrDefault(emptyList())
            if (schemes.isEmpty()) return@forEach
            val s = JSONArray()
            schemes.forEach { (n, colors) -> s.put(JSONArray().put(n).put(JSONObject(colors))) }
            out.put(JSONObject().put("name", d.name).put("schemes", s).put("hasCss", File(d, "user.css").isFile))
        }
        return out
    }
    fun css(c: Context, name: String) = File(dir(c, name), "user.css").readText()
    fun save(c: Context, name: String, ini: String, css: String?) {
        require(Rules.parseIni(ini).isNotEmpty()) { "no colors in color.ini" }
        val d = dir(c, name).apply { mkdirs() }
        File(d, "color.ini").writeText(ini)
        css?.let { File(d, "user.css").writeText(it) }
    }
    fun delete(c: Context, name: String) {
        val d = dir(c, name)
        File(d, "color.ini").delete()
        File(d, "user.css").delete()
        d.delete()
    }
}
