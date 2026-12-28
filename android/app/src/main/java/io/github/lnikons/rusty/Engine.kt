package io.github.lnikons.rusty

import android.annotation.SuppressLint
import android.content.Context
import android.content.MutableContextWrapper
import android.net.Uri
import android.util.Log
import android.os.Handler
import android.os.Looper
import android.view.View
import android.webkit.CookieManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.WebViewCompat

/** A web view that keeps running when its window is hidden or the screen is off. */
@SuppressLint("ViewConstructor")
class LiveWebView(val context: MutableContextWrapper) : WebView(context) {
    override fun onWindowVisibilityChanged(visibility: Int) = super.onWindowVisibilityChanged(View.VISIBLE)

    /**
     * A web view that was on the screen once counts as hidden for good after it is taken off (one that never was does not),
     * and a hidden page doesn't start the next song. So right after leaving a window it is told that it is in one again.
     */
    override fun onDetachedFromWindow() {
        super.onDetachedFromWindow()
        Handler(Looper.getMainLooper()).post {
            if (isAttachedToWindow) return@post
            onAttachedToWindow()
            onWindowVisibilityChanged(View.VISIBLE)
        }
    }
}

/** The official music.youtube.com page: plays the music and makes data requests with the user's own session. */
@SuppressLint("SetJavaScriptEnabled")
class Engine(private val app: Context) {
    val view = LiveWebView(MutableContextWrapper(app))

    /** The page needs the user (sign-in, cookie choice, or they asked to see it). */
    var wanted = false
        private set

    /** The page has opened, no matter from where. */
    private var reached = false
    private val lateCopy = Runnable { if (!reached && Kept.exists(app)) home(true) }
    private val again = Runnable { if (!reached) home(false) }

    init {
        view.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = false
            // The browser name stays as it is: a phone that calls itself a computer gets only the first minute of every song.
            allowFileAccess = false
            allowContentAccess = false
            useWideViewPort = true
            loadWithOverviewMode = true
            builtInZoomControls = true
            displayZoomControls = false
            setSupportMultipleWindows(false)
        }
        view.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false)
        CookieManager.getInstance().setAcceptThirdPartyCookies(view, true)

        val origins = setOf("https://music.youtube.com", "https://consent.youtube.com")
        WebViewCompat.addWebMessageListener(view, "rustyEngine", origins) { _, message, _, isMainFrame, _ ->
            message.data?.takeIf { isMainFrame }?.let(::onMessage)
        }
        // engine.js is shared with the Windows app and speaks to Tauri there; this is the same door here.
        // Android's web view has no media session of its own: PlaybackService keeps the real one.
        val door = "if(window.top===window&&window.rustyEngine){" +
            "window.__TAURI_INTERNALS__={invoke:(_,m)=>{rustyEngine.postMessage(JSON.stringify(m));return Promise.resolve()}};" +
            "if(!navigator.mediaSession)Object.defineProperty(navigator,'mediaSession',{value:{setActionHandler(){},setPositionState(){},metadata:null,playbackState:'none'}});" +
            "if(!window.MediaMetadata)window.MediaMetadata=class{constructor(m){Object.assign(this,m)}};" +
            // Tells the interface when YouTube itself offers to skip an ad.
            "window.__skip=()=>document.querySelector('#movie_player.ad-showing')&&[...document.querySelectorAll('.ytp-skip-ad-button,.ytp-ad-skip-button-modern,.ytp-ad-skip-button')].find(b=>b.getBoundingClientRect().width>0)||null;" +
            "let was='';setInterval(()=>{const on=!!__skip(),ad=!!document.querySelector('#movie_player.ad-showing'),now=on+' '+ad;if(now!==was){was=now;rustyEngine.postMessage(JSON.stringify({kind:'skip',payload:{on,ad}}))}},400)}\n"
        WebViewCompat.addDocumentStartJavaScript(view, door + app.assets.open("engine.js").bufferedReader().readText(), origins)

        view.webViewClient = Client()
        view.setDownloadListener { _, _, _, _, _ -> } // The page has no reason to put files on the phone.
        // The page needs a size even when nobody looks at it.
        val exactly = { px: Int -> View.MeasureSpec.makeMeasureSpec(px, View.MeasureSpec.EXACTLY) }
        view.measure(exactly(1280), exactly(800))
        view.layout(0, 0, 1280, 800)
        home(false)
    }

    // ---------- opening the music page, with or without a connection ----------
    /** Opens the music page: the site's own, or the kept copy of it. */
    private fun home(fromCopy: Boolean) {
        leave()
        reached = false
        Kept.serving = fromCopy
        go(HOME)
        // A weak signal is no better than none.
        if (!fromCopy) Core.main.postDelayed(lateCopy, 12_000)
    }

    /** Another page is about to open: nothing should interrupt it. */
    private fun leave() {
        Core.main.removeCallbacks(lateCopy)
        Core.main.removeCallbacks(again)
        Kept.serving = false
        reached = true
    }

    private fun failed() {
        if (reached) return
        if (!Kept.serving && Kept.exists(app)) return home(true)
        Core.ui?.emit("engine", """{"kind":"unreachable"}""")
        Core.main.removeCallbacks(lateCopy)
        Core.main.postDelayed(again, 5_000)
    }

    private inner class Client : WebViewClient() {
        override fun shouldInterceptRequest(v: WebView, r: WebResourceRequest): WebResourceResponse? = Kept.file(app, r.url.toString())

        override fun onReceivedError(v: WebView, r: WebResourceRequest, e: WebResourceError) {
            // Aborted: another page was opened in the meantime.
            if (r.isForMainFrame && r.url.toString() == HOME && e.description != "net::ERR_ABORTED") failed()
        }

        override fun shouldOverrideUrlLoading(v: WebView, r: WebResourceRequest): Boolean {
            if (!r.isForMainFrame) return false
            val url = r.url.toString()
            if (!Rules.engineMayLoad(url)) return true.also { Log.w(TAG, "blocked ${r.url.host}") }
            return false
        }

        override fun onPageFinished(v: WebView, url: String) {
            CookieManager.getInstance().flush()
            Core.activity?.onEngineUrl(url)
        }

        override fun onRenderProcessGone(v: WebView, detail: RenderProcessGoneDetail): Boolean {
            Core.main.post { if (Core.engine === this@Engine) Core.restart() }
            return true
        }
    }

    private fun go(url: String) {
        view.stopLoading()
        view.loadUrl(url)
    }

    private fun onMessage(raw: String) {
        when {
            raw.startsWith("{\"kind\":\"keep\"") -> return Kept.save(app, raw)
            raw.startsWith("{\"kind\":\"unkeep\"") -> return Kept.forget(app)
            raw.startsWith("{\"kind\":\"fresh\"") -> return home(false)
            raw.startsWith("{\"kind\":\"consent\"") -> { reached = true; show(true) }
            raw.startsWith("{\"kind\":\"ready\"") -> { reached = true; if (!byHand) show(false) }
            forAd && raw.startsWith("{\"kind\":\"skip\"") && raw.contains("\"ad\":false") -> close()
            // Without a connection every song that is not on the phone "fails": hold on instead of skipping the whole queue.
            raw.startsWith("{\"kind\":\"error\"") && !Network.online && !raw.contains("\"own\":true") -> return Network.lost()
        }
        Core.ui?.emit("engine", raw)
    }

    fun send(msg: String) = view.evaluateJavascript("window.__rusty && window.__rusty($msg)", null)

    /**
     * YouTube accepts "Skip" only as a real press on its own page, and that stays so: RustY shows the page with the ad,
     * the user presses the button there, and the page goes away by itself when the ad is over.
     */
    fun showAd() {
        playerOnly(true)
        forAd = true
        open()
    }

    private var forAd = false

    /** Only YouTube's own player with the ad and all its buttons, over the rest of the page. */
    private fun playerOnly(on: Boolean) = view.evaluateJavascript("(()=>{const h=document.documentElement;if(!document.querySelector('#rusty-ad'))document.head.append(Object.assign(document.createElement('style'),{id:'rusty-ad',textContent:" +
        "'html.rusty-ad body *:has(#movie_player){transform:none!important;visibility:visible!important;opacity:1!important;display:block!important;overflow:visible!important;z-index:2147483000!important}" +
        "html.rusty-ad #movie_player{position:fixed!important;inset:0!important;width:100%!important;height:100%!important;visibility:visible!important;background:#000;z-index:2147483001!important}'}));" +
        "h.classList.toggle('rusty-ad',$on);for(const ms of [0,150,500,1200])setTimeout(()=>dispatchEvent(new Event('resize')),ms)})()", null)
    private var byHand = false
    fun login() { byHand = false; leave(); go(LOGIN); show(true) }
    /** The kept page belongs to the account that is leaving. */
    fun logout() { byHand = false; leave(); Kept.forget(app); go(LOGOUT) }
    fun open() { byHand = true; show(true) }

    private fun show(on: Boolean) {
        wanted = on
        Core.activity?.showEngine(on)
        if (on && Core.activity == null) Now.needsApp()
    }

    /** The user closed the page. Half-way through sign-in: go back to the music page so playback keeps working. */
    fun close() {
        byHand = false
        if (forAd) playerOnly(false)
        forAd = false
        show(false)
        if (Uri.parse(view.url ?: "").host != MUSIC) home(false)
        Core.ui?.emit("engine", """{"kind":"window-closed"}""")
    }

    fun destroy() { leave(); view.destroy() }

    companion object {
        private const val MUSIC = "music.youtube.com"
        const val HOME = "https://music.youtube.com/"
        private const val LOGOUT = "https://music.youtube.com/logout"
        private const val LOGIN = "https://accounts.google.com/ServiceLogin?service=youtube&passive=true&continue=" +
            "https%3A%2F%2Fwww.youtube.com%2Fsignin%3Faction_handle_signin%3Dtrue%26app%3Ddesktop%26next%3Dhttps%253A%252F%252Fmusic.youtube.com%252F"
    }
}
