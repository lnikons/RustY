package io.github.lnikons.rusty

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

/**
 * Updates from GitHub releases. Android itself refuses a package signed with another key,
 * and it always asks the user: an app cannot replace itself silently here.
 */
object Updates {
    private var found: Pair<String, String>? = null // version, address
    private fun file(c: Context) = File(c.cacheDir, "update.apk")

    private fun open(url: String): HttpURLConnection {
        var next = url
        repeat(4) {
            val u = URL(next)
            check(u.protocol == "https" && (u.host == "github.com" || u.host == "api.github.com" || u.host.endsWith(".githubusercontent.com"))) { "unexpected address" }
            val con = u.openConnection() as HttpURLConnection
            con.instanceFollowRedirects = false
            con.connectTimeout = 10_000
            con.readTimeout = 20_000
            if (con.responseCode !in 300..399) return con.also { check(it.responseCode == 200) { "HTTP ${it.responseCode}" } }
            next = con.getHeaderField("Location")
            con.disconnect()
        }
        error("too many redirects")
    }

    fun check(): JSONObject? {
        val list = JSONArray(open("https://api.github.com/repos/lnikons/RustY/releases?per_page=15").inputStream.bufferedReader().use { it.readText() })
        found = null
        var notes = ""
        for (i in 0 until list.length()) {
            val r = list.getJSONObject(i)
            if (r.optBoolean("draft") || r.optBoolean("prerelease")) continue
            val assets = r.getJSONArray("assets")
            for (k in 0 until assets.length()) {
                val a = assets.getJSONObject(k)
                val v = Rules.apkVersion(a.getString("name")) ?: continue
                if (Rules.newer(v, found?.first ?: BuildConfig.VERSION_NAME)) { found = v to a.getString("browser_download_url"); notes = r.optString("body") }
            }
        }
        return found?.let { JSONObject().put("version", it.first).put("notes", notes) }
    }

    fun download(c: Context, progress: (Double) -> Unit) {
        val (_, url) = found ?: error("no update")
        val con = open(url)
        val total = con.contentLengthLong
        var done = 0L
        var shown = 0L
        file(c).outputStream().use { out ->
            con.inputStream.use { input ->
                val part = ByteArray(64 * 1024)
                while (true) {
                    val n = input.read(part)
                    if (n < 0) break
                    out.write(part, 0, n)
                    done += n
                    if (total > 0 && done - shown > total / 50) { shown = done; progress(done.toDouble() / total) }
                }
            }
        }
        check(sameSigner(c)) { "the package is signed with another key" }
    }

    private fun sameSigner(c: Context): Boolean {
        val pm = c.packageManager
        val new = pm.getPackageArchiveInfo(file(c).path, PackageManager.GET_SIGNING_CERTIFICATES) ?: return false
        val own = pm.getPackageInfo(c.packageName, PackageManager.GET_SIGNING_CERTIFICATES)
        return new.packageName == c.packageName && new.signingInfo?.apkContentsSigners?.toSet() == own.signingInfo?.apkContentsSigners?.toSet()
    }

    fun install(activity: MainActivity) {
        if (!activity.packageManager.canRequestPackageInstalls()) {
            // Android wants the user to trust RustY as a source once; after that the button works.
            activity.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${activity.packageName}")))
            return
        }
        val installer = activity.packageManager.packageInstaller
        val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
            setAppPackageName(activity.packageName)
            if (Build.VERSION.SDK_INT >= 31) setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_REQUIRED)
        }
        val id = installer.createSession(params)
        installer.openSession(id).use { s ->
            s.openWrite("rusty", 0, file(activity).length()).use { out -> file(activity).inputStream().use { it.copyTo(out) }; s.fsync(out) }
            val back = PendingIntent.getBroadcast(activity, id, Intent(activity, InstallReceiver::class.java), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE)
            s.commit(back.intentSender)
        }
    }
}

class InstallReceiver : BroadcastReceiver() {
    override fun onReceive(c: Context, i: Intent) {
        val status = i.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)
        if (status != PackageInstaller.STATUS_PENDING_USER_ACTION) return Unit.also { Log.i(TAG, "install status $status") }
        @Suppress("DEPRECATION")
        val ask = i.getParcelableExtra<Intent>(Intent.EXTRA_INTENT) ?: return
        (Core.activity ?: c).startActivity(ask.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }
}
