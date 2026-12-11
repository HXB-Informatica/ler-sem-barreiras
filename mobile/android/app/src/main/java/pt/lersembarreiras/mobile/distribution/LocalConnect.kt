package pt.lersembarreiras.mobile.distribution

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.net.wifi.WifiManager
import android.net.wifi.WifiNetworkSpecifier
import android.net.wifi.p2p.WifiP2pManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import java.net.Inet4Address
import java.net.NetworkInterface

internal data class DirectNetwork(
    val mode: String,
    val ssid: String?,
    val passphrase: String?,
    val address: String?,
    val message: String,
)

internal class LocalConnect(private val context: Context) {
    private var reservation: WifiManager.LocalOnlyHotspotReservation? = null
    private var directChannel: WifiP2pManager.Channel? = null
    private var directManager: WifiP2pManager? = null
    private var joinedCallback: ConnectivityManager.NetworkCallback? = null

    fun ipv4Addresses(): List<String> {
        val found = ArrayList<String>()
        val interfaces = NetworkInterface.getNetworkInterfaces() ?: return found
        while (interfaces.hasMoreElements()) {
            val network = interfaces.nextElement()
            val addresses = network.inetAddresses
            while (addresses.hasMoreElements()) {
                val address = addresses.nextElement()
                if (address is Inet4Address && !address.isLoopbackAddress) {
                    found.add(address.hostAddress ?: continue)
                }
            }
        }
        return found
    }

    fun startHotspot(onResult: (DirectNetwork) -> Unit) {
        if (Build.VERSION.SDK_INT < 26) {
            onResult(DirectNetwork("unsupported", null, null, null, "Este Android é anterior à rede local sem router."))
            return
        }
        val wifi = context.applicationContext.getSystemService(WifiManager::class.java)
        if (wifi == null) {
            onResult(DirectNetwork("unsupported", null, null, null, "O Wi-Fi não está disponível neste tablet."))
            return
        }
        Handler(Looper.getMainLooper()).post {
            try {
                wifi.startLocalOnlyHotspot(object : WifiManager.LocalOnlyHotspotCallback() {
                    override fun onStarted(reservation: WifiManager.LocalOnlyHotspotReservation) {
                        this@LocalConnect.reservation = reservation
                        val (ssid, passphrase) = credentials(reservation)
                        if (ssid.isNullOrBlank() || passphrase.isNullOrBlank()) {
                            onResult(
                                DirectNetwork(
                                    "unsupported",
                                    ssid,
                                    null,
                                    ipv4Addresses().firstOrNull(),
                                    "O Android criou a rede mas não revelou a palavra-passe. Use a mesma rede Wi-Fi nos dois tablets.",
                                ),
                            )
                            return
                        }
                        onResult(
                            DirectNetwork(
                                "hotspot",
                                ssid,
                                passphrase,
                                ipv4Addresses().firstOrNull { it.startsWith("192.168.") } ?: ipv4Addresses().firstOrNull(),
                                "Rede temporária criada neste tablet. Os outros tablets vão pedir confirmação ao Android para entrar.",
                            ),
                        )
                    }

                    override fun onFailed(reason: Int) {
                        onResult(
                            DirectNetwork(
                                "unsupported",
                                null,
                                null,
                                null,
                                "O Android não deixou criar a rede local (motivo $reason).",
                            ),
                        )
                    }
                }, Handler(Looper.getMainLooper()))
            } catch (error: SecurityException) {
                onResult(DirectNetwork("permission", null, null, null, "Falta autorização do Android para criar a rede local."))
            } catch (error: Exception) {
                onResult(DirectNetwork("unsupported", null, null, null, error.message ?: "Não foi possível criar a rede local."))
            }
        }
    }

    fun startDirect(onResult: (DirectNetwork) -> Unit) {
        val manager = context.applicationContext.getSystemService(WifiP2pManager::class.java)
        if (manager == null || !manager.isWifiP2pSupported(context.packageManager)) {
            // isWifiP2pSupported may not exist on older stubs; fall through to initialize.
        }
        directManager = manager
        if (manager == null) {
            onResult(DirectNetwork("unsupported", null, null, null, "Este tablet não tem Wi-Fi Direct."))
            return
        }
        val channel = manager.initialize(context.applicationContext, Looper.getMainLooper(), null)
        directChannel = channel
        manager.createGroup(channel, object : WifiP2pManager.ActionListener {
            override fun onSuccess() {
                manager.requestGroupInfo(channel) { group ->
                    val passphrase = if (Build.VERSION.SDK_INT >= 30) group?.passphrase else null
                    val name = if (Build.VERSION.SDK_INT >= 30) group?.networkName else null
                    if (passphrase.isNullOrBlank()) {
                        onResult(
                            DirectNetwork(
                                "unsupported",
                                name,
                                null,
                                "192.168.49.1",
                                "O Wi-Fi Direct não revelou uma palavra-passe nesta versão do Android.",
                            ),
                        )
                        return@requestGroupInfo
                    }
                    onResult(
                        DirectNetwork(
                            "direct",
                            name,
                            passphrase,
                            ipv4Addresses().firstOrNull { it.startsWith("192.168.") } ?: "192.168.49.1",
                            "Grupo Wi-Fi Direct criado. O outro tablet tem de aceitar o pedido do Android.",
                        ),
                    )
                }
            }

            override fun onFailure(reason: Int) {
                onResult(DirectNetwork("unsupported", null, null, null, "O Wi-Fi Direct falhou (motivo $reason)."))
            }
        })
    }

    fun join(ssid: String, passphrase: String, onResult: (Result<Unit>) -> Unit) {
        if (Build.VERSION.SDK_INT < 29) {
            onResult(Result.failure(IllegalStateException("Este Android pede que a rede seja escolhida nas definições do sistema.")))
            return
        }
        val connectivity = context.getSystemService(ConnectivityManager::class.java)
        val specifier = WifiNetworkSpecifier.Builder()
            .setSsid(ssid)
            .setWpa2Passphrase(passphrase)
            .build()
        val request = NetworkRequest.Builder()
            .addTransportType(NetworkCapabilities.TRANSPORT_WIFI)
            .removeCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
            .setNetworkSpecifier(specifier)
            .build()
        val once = java.util.concurrent.atomic.AtomicBoolean(false)
        val callback = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                connectivity.bindProcessToNetwork(network)
                if (once.compareAndSet(false, true)) {
                    onResult(Result.success(Unit))
                }
            }

            override fun onUnavailable() {
                if (once.compareAndSet(false, true)) {
                    onResult(Result.failure(IllegalStateException("O Android não ligou este tablet à rede do professor.")))
                }
            }
        }
        joinedCallback = callback
        connectivity.requestNetwork(request, callback, Handler(Looper.getMainLooper()), 60_000)
    }

    fun stop() {
        if (Build.VERSION.SDK_INT >= 26) {
            reservation?.close()
        }
        reservation = null
        val manager = directManager
        val channel = directChannel
        if (manager != null && channel != null) {
            manager.removeGroup(channel, null)
        }
        directChannel = null
        directManager = null
        val connectivity = context.getSystemService(ConnectivityManager::class.java)
        joinedCallback?.let { callback ->
            runCatching { connectivity.unregisterNetworkCallback(callback) }
        }
        joinedCallback = null
        connectivity.bindProcessToNetwork(null)
    }

    @Suppress("DEPRECATION")
    private fun credentials(reservation: WifiManager.LocalOnlyHotspotReservation): Pair<String?, String?> {
        if (Build.VERSION.SDK_INT >= 30) {
            val config = reservation.softApConfiguration
            val ssid = if (Build.VERSION.SDK_INT >= 33) {
                config.wifiSsid?.toString()?.trim()?.trim('"')
            } else {
                config.ssid?.trim()?.trim('"')
            }
            return ssid to config.passphrase
        }
        val legacy = reservation.wifiConfiguration
        return legacy?.SSID?.trim()?.trim('"') to legacy?.preSharedKey
    }
}

private fun WifiP2pManager.isWifiP2pSupported(packageManager: android.content.pm.PackageManager): Boolean {
    return packageManager.hasSystemFeature(android.content.pm.PackageManager.FEATURE_WIFI_DIRECT)
}
