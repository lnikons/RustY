package io.github.lnikons.rusty

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities

/** Watches the connection: the page's player gives up quietly when Wi-Fi turns into mobile data half-way through a song. */
object Network {
    @Volatile var online = true
        private set
    private var watching = false
    private var net: android.net.Network? = null

    fun watch(context: Context) {
        if (watching) return
        watching = true
        val cm = context.getSystemService(ConnectivityManager::class.java)
        online = cm.activeNetwork != null
        net = cm.activeNetwork
        cm.registerDefaultNetworkCallback(object : ConnectivityManager.NetworkCallback() {
            override fun onCapabilitiesChanged(n: android.net.Network, c: NetworkCapabilities) {
                if (!c.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)) return
                if (online && n == net) return
                online = true
                net = n
                Core.command("network", "true")
            }
            override fun onLost(n: android.net.Network) {
                online = false
                Core.command("network", "false")
            }
        }, Core.main)
    }

    fun lost() = Core.command("network", "false")
}
