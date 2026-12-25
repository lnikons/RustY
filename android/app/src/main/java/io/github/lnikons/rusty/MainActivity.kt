package io.github.lnikons.rusty

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.MutableContextWrapper
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.provider.DocumentsContract
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.widget.FrameLayout
import android.widget.ImageButton
import android.widget.LinearLayout
import android.widget.TextView
import android.window.OnBackInvokedCallback
import android.window.OnBackInvokedDispatcher
import org.json.JSONObject
import org.json.JSONTokener

/** The window. It only borrows the two web views from Core: closing it doesn't stop the music. */
class MainActivity : Activity() {
    private lateinit var root: FrameLayout
    private lateinit var sheet: LinearLayout
    private lateinit var holder: FrameLayout
    private lateinit var address: TextView
    private var insets = Bars()

    private data class Bars(val top: Int = 0, val bottom: Int = 0, val left: Int = 0, val right: Int = 0, val keyboard: Int = 0)

    override fun onCreate(saved: Bundle?) {
        super.onCreate(saved)
        window.setDecorFitsSystemWindows(false)
        window.isNavigationBarContrastEnforced = false
        root = FrameLayout(this).apply { setBackgroundColor(getColor(R.color.splash)) }
        sheet = engineSheet()
        setContentView(root)
        root.setOnApplyWindowInsetsListener { _, w ->
            val b = w.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
            insets = Bars(b.top, b.bottom, b.left, b.right, w.getInsets(WindowInsets.Type.ime()).bottom)
            applyInsets()
            WindowInsets.CONSUMED
        }
        attach()
        if (saved == null) handle(intent)
    }

    fun attach() {
        Core.activity = this
        Core.start()
        val ui = Core.ui!!.view
        (ui.context as MutableContextWrapper).baseContext = this
        (ui.parent as? ViewGroup)?.removeView(ui)
        root.addView(ui, 0, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        applyInsets()
        showEngine(Core.engine!!.wanted)
    }

    fun detach() {
        for (v in listOfNotNull(Core.ui?.view, Core.engine?.view)) {
            if (v.context is MutableContextWrapper && (v.context as MutableContextWrapper).baseContext === this) {
                (v.parent as? ViewGroup)?.removeView(v)
                (v.context as MutableContextWrapper).baseContext = Core.app
            }
        }
        (sheet.parent as? ViewGroup)?.removeView(sheet)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handle(intent)
    }
    var shown = false
        private set
    override fun onStart() { super.onStart(); shown = true; Now.seen(); Core.ui?.emit("visible", "true") }
    override fun onStop() { super.onStop(); shown = false; Core.ui?.emit("visible", "false") }
    override fun onDestroy() {
        if (Core.activity === this) {
            detach()
            Core.activity = null
        }
        super.onDestroy()
    }

    /** From a widget or the notification: which screen to open. */
    private fun handle(i: Intent?) {
        val open = i?.getStringExtra(OPEN) ?: return
        i.removeExtra(OPEN)
        // Any app may start this window: only well-formed JSON goes on, and the interface checks what it says.
        val v = runCatching { JSONTokener(open.take(20_000)).nextValue() }.getOrNull() ?: return
        Core.command("open", if (v is JSONObject) v.toString() else JSONObject.quote(v.toString()))
    }

    // ---------- edges of the screen ----------
    private fun applyInsets() {
        val ui = Core.ui?.view ?: return
        val dp = resources.displayMetrics.density
        // With the keyboard open the page ends at its top edge, so the field being typed in stays visible.
        (ui.layoutParams as? FrameLayout.LayoutParams)?.let { p -> if (p.bottomMargin != insets.keyboard) { p.bottomMargin = insets.keyboard; ui.layoutParams = p } }
        val bottom = if (insets.keyboard > 0) 0 else insets.bottom
        Core.ui?.emit("insets", """{"top":${insets.top / dp},"bottom":${bottom / dp},"left":${insets.left / dp},"right":${insets.right / dp},"keyboard":${insets.keyboard > 0}}""")
        sheet.setPadding(insets.left, insets.top, insets.right, maxOf(insets.bottom, insets.keyboard))
    }

    fun resendInsets() = applyInsets()

    fun bars(dark: Boolean) {
        val light = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
        darkUi = dark
        window.insetsController?.setSystemBarsAppearance(if (dark || sheet.parent != null) 0 else light, light)
    }
    private var darkUi = true

    // ---------- the "Back" gesture ----------
    private val back = OnBackInvokedCallback {
        if (sheet.parent != null) {
            val v = Core.engine?.view
            if (v?.canGoBack() == true && Uri.parse(v.url ?: "").host?.startsWith("accounts.") == true) v.goBack() else Core.engine?.close()
        } else Core.command("back")
    }
    private var uiBack = false
    private var registered = false
    fun canBack(on: Boolean) { uiBack = on; updateBack() }
    /** Registered only while there is something to go back to: otherwise Android shows its own "to the home screen" animation. */
    private fun updateBack() {
        val need = uiBack || sheet.parent != null
        if (need == registered) return
        registered = need
        if (android.os.Build.VERSION.SDK_INT >= 33) {
            if (need) onBackInvokedDispatcher.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, back)
            else onBackInvokedDispatcher.unregisterOnBackInvokedCallback(back)
        }
    }
    @Deprecated("Android 12 only")
    @Suppress("DEPRECATION")
    override fun onBackPressed() { if (registered) back.onBackInvoked() else moveTaskToBack(true) }

    // ---------- Google's own page ----------
    private fun engineSheet() = LinearLayout(this).apply {
        val dp = resources.displayMetrics.density
        orientation = LinearLayout.VERTICAL
        setBackgroundColor(getColor(R.color.splash))
        isClickable = true
        addView(LinearLayout(context).apply {
            gravity = Gravity.CENTER_VERTICAL
            setPadding((4 * dp).toInt(), 0, (16 * dp).toInt(), 0)
            addView(ImageButton(context).apply {
                setImageResource(R.drawable.ic_close)
                setBackgroundColor(Color.TRANSPARENT)
                contentDescription = getString(R.string.close)
                setOnClickListener { Core.engine?.close() }
            }, LinearLayout.LayoutParams((48 * dp).toInt(), (52 * dp).toInt()))
            // The address stays in sight: people type a password here and should see whose page it is.
            address = TextView(context).apply { textSize = 15f; setTextColor(Color.WHITE); maxLines = 1; ellipsize = android.text.TextUtils.TruncateAt.END }
            addView(address)
        })
        holder = FrameLayout(context)
        addView(holder, LinearLayout.LayoutParams(MATCH_PARENT, 0, 1f))
    }

    fun onEngineUrl(url: String) { address.text = Uri.parse(url).host?.let { "\uD83D\uDD12 $it" } ?: "" }

    fun showEngine(on: Boolean) {
        val v = Core.engine?.view ?: return
        if (on == (sheet.parent != null) && (!on || v.parent === holder)) return
        (v.parent as? ViewGroup)?.removeView(v)
        if (on) {
            (v.context as MutableContextWrapper).baseContext = this
            holder.addView(v, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
            if (sheet.parent == null) root.addView(sheet, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
            onEngineUrl(v.url ?: "")
        } else {
            root.removeView(sheet)
            (v.context as MutableContextWrapper).baseContext = Core.app
            v.layout(0, 0, 1280, 800)
        }
        bars(darkUi)
        updateBack()
    }

    // ---------- importing a theme ----------
    private var picked: ((Result<Any?>) -> Unit)? = null
    fun pickTheme(done: (Result<Any?>) -> Unit) {
        picked = done
        @Suppress("DEPRECATION")
        startActivityForResult(Intent(Intent.ACTION_OPEN_DOCUMENT_TREE), 1)
    }

    @Deprecated("The plain Activity has nothing newer")
    override fun onActivityResult(request: Int, result: Int, data: Intent?) {
        val done = picked ?: return
        picked = null
        val tree = data?.data?.takeIf { result == RESULT_OK } ?: return done(Result.success(null))
        Core.io.execute { done(runCatching { readTheme(tree) }) }
    }

    private fun readTheme(tree: Uri): JSONObject {
        val id = DocumentsContract.getTreeDocumentId(tree)
        val files = mutableMapOf<String, Uri>()
        contentResolver.query(DocumentsContract.buildChildDocumentsUriUsingTree(tree, id), arrayOf(DocumentsContract.Document.COLUMN_DOCUMENT_ID, DocumentsContract.Document.COLUMN_DISPLAY_NAME), null, null, null)?.use {
            while (it.moveToNext()) files[it.getString(1).lowercase()] = DocumentsContract.buildDocumentUriUsingTree(tree, it.getString(0))
        }
        val read = { u: Uri -> contentResolver.openInputStream(u)!!.use { s -> String(s.readNBytes(1024 * 1024)) } }
        val ini = files["color.ini"] ?: return JSONObject().put("name", "")
        return JSONObject().put("name", id.substringAfterLast('/').substringAfterLast(':')).put("ini", read(ini)).put("css", files["user.css"]?.let(read) ?: JSONObject.NULL)
    }

    companion object {
        const val OPEN = "open"
        /** `what` is JSON for the interface: "\"now\"", "\"login\"" or a tile. */
        fun intent(c: Context, what: String? = null): Intent = Intent(c, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP).apply { if (what != null) putExtra(OPEN, what) }
    }
}
