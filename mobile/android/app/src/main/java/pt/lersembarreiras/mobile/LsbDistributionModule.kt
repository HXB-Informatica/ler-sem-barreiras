package pt.lersembarreiras.mobile

import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.os.Build
import android.provider.Settings
import android.util.Base64
import android.util.Log
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.modules.core.DeviceEventManagerModule
import com.google.zxing.BarcodeFormat
import com.google.zxing.EncodeHintType
import com.google.zxing.integration.android.IntentIntegrator
import java.io.File
import java.io.RandomAccessFile
import java.net.InetSocketAddress
import java.security.MessageDigest
import java.security.cert.CertificateException
import java.security.cert.X509Certificate
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ConcurrentLinkedQueue
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.Semaphore
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLServerSocket
import javax.net.ssl.SSLSocket
import javax.net.ssl.TrustManager
import javax.net.ssl.X509TrustManager
import pt.lersembarreiras.mobile.distribution.LocalConnect
import pt.lersembarreiras.mobile.distribution.createLocalIdentity
import pt.lersembarreiras.mobile.distribution.formatSha256
import pt.lersembarreiras.mobile.distribution.sha256Hex

class LsbDistributionModule(private val ctx: ReactApplicationContext) : ReactContextBaseJavaModule(ctx) {
    private val executor: ExecutorService = Executors.newCachedThreadPool()
    private val connections = ConcurrentHashMap<String, Conn>()
    private val running = AtomicBoolean(false)
    private var server: SSLServerSocket? = null
    private var fingerprint = ""
    private var nsd: NsdManager? = null
    private var registration: NsdManager.RegistrationListener? = null
    private var discovery: NsdManager.DiscoveryListener? = null
    private var multicast: android.net.wifi.WifiManager.MulticastLock? = null
    private val local = LocalConnect(ctx)
    private var scanPromise: Promise? = null

    override fun getName(): String = "LsbDistribution"

    override fun initialize() {
        super.initialize()
        ctx.addActivityEventListener(object : com.facebook.react.bridge.ActivityEventListener {
            override fun onActivityResult(activity: android.app.Activity, requestCode: Int, resultCode: Int, data: android.content.Intent?) {
                val pending = scanPromise ?: return
                val parsed = IntentIntegrator.parseActivityResult(requestCode, resultCode, data) ?: return
                scanPromise = null
                pending.resolve(parsed.contents)
            }

            override fun onNewIntent(intent: android.content.Intent) = Unit
        })
    }

    @ReactMethod fun addListener(eventName: String) = Unit

    @ReactMethod fun removeListeners(count: Int) = Unit

    @ReactMethod
    fun deviceLabel(promise: Promise) {
        val name = if (Build.VERSION.SDK_INT >= 25) {
            Settings.Global.getString(ctx.contentResolver, Settings.Global.DEVICE_NAME)
        } else {
            null
        }
        promise.resolve(name?.takeIf { it.isNotBlank() } ?: Build.MODEL ?: "Tablet")
    }

    @ReactMethod
    fun startServer(promise: Promise) {
        executor.execute {
            try {
                stopServerInternal()
                val identity = createLocalIdentity()
                fingerprint = identity.fingerprint
                val context = SSLContext.getInstance("TLS")
                context.init(identity.keyManagers, null, java.security.SecureRandom())
                val socket = context.serverSocketFactory.createServerSocket() as SSLServerSocket
                socket.bind(InetSocketAddress("0.0.0.0", 0))
                socket.enabledProtocols = socket.supportedProtocols.filter { it == "TLSv1.2" || it == "TLSv1.3" }.toTypedArray()
                server = socket
                running.set(true)
                executor.execute { acceptLoop(socket) }
                val map = Arguments.createMap()
                map.putInt("port", socket.localPort)
                map.putString("fingerprint", fingerprint)
                val addresses = Arguments.createArray()
                local.ipv4Addresses().forEach { addresses.pushString(it) }
                map.putArray("addresses", addresses)
                promise.resolve(map)
            } catch (error: Exception) {
                promise.reject("DIST", error.message ?: "Não foi possível iniciar o servidor.", error)
            }
        }
    }

    @ReactMethod
    fun stopServer(promise: Promise) {
        executor.execute {
            try {
                stopServerInternal()
                promise.resolve(null)
            } catch (error: Exception) {
                promise.reject("DIST", error.message, error)
            }
        }
    }

    @ReactMethod
    fun connect(host: String, port: Int, expectedFingerprint: String, promise: Promise) {
        executor.execute {
            try {
                val context = SSLContext.getInstance("TLS")
                context.init(null, arrayOf<TrustManager>(fingerprintTrust(expectedFingerprint)), java.security.SecureRandom())
                val socket = context.socketFactory.createSocket() as SSLSocket
                allowConcurrentTls(socket)
                socket.connect(InetSocketAddress(host, port), 15_000)
                socket.enabledProtocols = socket.supportedProtocols.filter { it == "TLSv1.2" || it == "TLSv1.3" }.toTypedArray()
                socket.startHandshake()
                socket.soTimeout = 200
                val id = remember(socket, "client")
                promise.resolve(id)
            } catch (error: Exception) {
                promise.reject("DIST", error.message ?: "Não foi possível ligar ao tablet do professor.", error)
            }
        }
    }

    @ReactMethod
    fun arm(connectionId: String, promise: Promise) {
        connections[connectionId]?.permits?.release(2)
        promise.resolve(null)
    }

    @ReactMethod
    fun releaseRead(connectionId: String, promise: Promise) {
        connections[connectionId]?.permits?.release()
        promise.resolve(null)
    }

    @ReactMethod
    fun writeBase64(connectionId: String, data: String, promise: Promise) {
        val conn = connections[connectionId]
        if (conn == null) {
            promise.reject("DIST", "A ligação já não existe.", null)
            return
        }
        conn.outgoing.add(Outgoing(Base64.decode(data, Base64.DEFAULT), promise))
    }

    @ReactMethod
    fun close(connectionId: String, promise: Promise) {
        closeConnection(connectionId, "fechada")
        promise.resolve(null)
    }

    @ReactMethod
    fun localAddresses(promise: Promise) {
        val addresses = Arguments.createArray()
        local.ipv4Addresses().forEach { addresses.pushString(it) }
        promise.resolve(addresses)
    }

    @ReactMethod
    fun advertise(name: String, port: Int, deviceId: String, certFingerprint: String, promise: Promise) {
        try {
            holdMulticast()
            val manager = ctx.getSystemService(NsdManager::class.java)
            nsd = manager
            val service = NsdServiceInfo()
            service.serviceName = name.take(48).ifBlank { "Ler sem Barreiras" }
            service.serviceType = "_lsb._tcp."
            service.port = port
            service.setAttribute("v", "1")
            service.setAttribute("id", deviceId)
            service.setAttribute("fp", certFingerprint)
            val listener = object : NsdManager.RegistrationListener {
                override fun onServiceRegistered(info: NsdServiceInfo) = Unit
                override fun onRegistrationFailed(serviceInfo: NsdServiceInfo, errorCode: Int) = Unit
                override fun onServiceUnregistered(info: NsdServiceInfo) = Unit
                override fun onUnregistrationFailed(serviceInfo: NsdServiceInfo, errorCode: Int) = Unit
            }
            registration = listener
            manager.registerService(service, NsdManager.PROTOCOL_DNS_SD, listener)
            promise.resolve(null)
        } catch (error: Exception) {
            promise.reject("NSD", error.message, error)
        }
    }

    @ReactMethod
    fun discover(promise: Promise) {
        try {
            holdMulticast()
            val manager = ctx.getSystemService(NsdManager::class.java)
            nsd = manager
            discovery?.let { previous ->
                runCatching { manager.stopServiceDiscovery(previous) }
            }
            val listener = object : NsdManager.DiscoveryListener {
                override fun onStartDiscoveryFailed(serviceType: String, errorCode: Int) = Unit
                override fun onStopDiscoveryFailed(serviceType: String, errorCode: Int) = Unit
                override fun onDiscoveryStarted(serviceType: String) = Unit
                override fun onDiscoveryStopped(serviceType: String) = Unit
                override fun onServiceLost(serviceInfo: NsdServiceInfo) {
                    val map = Arguments.createMap()
                    map.putString("name", serviceInfo.serviceName)
                    emit("lsb-lost", map)
                }
                override fun onServiceFound(serviceInfo: NsdServiceInfo) {
                    manager.resolveService(serviceInfo, object : NsdManager.ResolveListener {
                        override fun onResolveFailed(info: NsdServiceInfo, errorCode: Int) = Unit
                        override fun onServiceResolved(info: NsdServiceInfo) {
                            val host = info.host?.hostAddress ?: return
                            val map = Arguments.createMap()
                            map.putString("name", info.serviceName)
                            map.putString("host", host)
                            map.putInt("port", info.port)
                            map.putString("deviceId", info.attributes["id"]?.toString(Charsets.UTF_8) ?: "")
                            map.putString("fingerprint", info.attributes["fp"]?.toString(Charsets.UTF_8) ?: "")
                            map.putString("v", info.attributes["v"]?.toString(Charsets.UTF_8) ?: "")
                            emit("lsb-found", map)
                        }
                    })
                }
            }
            discovery = listener
            manager.discoverServices("_lsb._tcp.", NsdManager.PROTOCOL_DNS_SD, listener)
            promise.resolve(null)
        } catch (error: Exception) {
            promise.reject("NSD", error.message, error)
        }
    }

    @ReactMethod
    fun stopDiscovery(promise: Promise) {
        stopNsd()
        promise.resolve(null)
    }

    @ReactMethod
    fun startHotspot(promise: Promise) {
        local.startHotspot { result -> resolveDirect(promise, result) }
    }

    @ReactMethod
    fun startDirect(promise: Promise) {
        local.startDirect { result -> resolveDirect(promise, result) }
    }

    @ReactMethod
    fun joinWifi(ssid: String, passphrase: String, promise: Promise) {
        local.join(ssid, passphrase) { result ->
            result.onSuccess { promise.resolve(null) }
            result.onFailure { error -> promise.reject("WIFI", error.message, error) }
        }
    }

    @ReactMethod
    fun stopLink(promise: Promise) {
        local.stop()
        promise.resolve(null)
    }

    @ReactMethod
    fun qrPng(text: String, promise: Promise) {
        try {
            val matrix = com.google.zxing.qrcode.QRCodeWriter().encode(
                text,
                BarcodeFormat.QR_CODE,
                512,
                512,
                mapOf(EncodeHintType.MARGIN to 1, EncodeHintType.CHARACTER_SET to "UTF-8"),
            )
            val bitmap = android.graphics.Bitmap.createBitmap(512, 512, android.graphics.Bitmap.Config.RGB_565)
            val pixels = IntArray(512 * 512)
            for (y in 0 until 512) {
                for (x in 0 until 512) {
                    pixels[y * 512 + x] = if (matrix.get(x, y)) android.graphics.Color.BLACK else android.graphics.Color.WHITE
                }
            }
            bitmap.setPixels(pixels, 0, 512, 0, 0, 512, 512)
            val stream = java.io.ByteArrayOutputStream()
            bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, stream)
            bitmap.recycle()
            promise.resolve(Base64.encodeToString(stream.toByteArray(), Base64.NO_WRAP))
        } catch (error: Exception) {
            promise.reject("QR", error.message, error)
        }
    }

    @ReactMethod
    fun scanQr(promise: Promise) {
        val activity = ctx.currentActivity
        if (activity == null) {
            promise.reject("QR", "Não há ecrã em primeiro plano para ler o código.")
            return
        }
        scanPromise = promise
        val integrator = IntentIntegrator(activity)
        integrator.setDesiredBarcodeFormats(IntentIntegrator.QR_CODE)
        integrator.setPrompt("Aponte a câmara ao código do tablet do professor")
        integrator.setBeepEnabled(false)
        integrator.setOrientationLocked(false)
        integrator.setRequestCode(IntentIntegrator.REQUEST_CODE)
        integrator.initiateScan()
    }

    @ReactMethod
    fun readChunk(path: String, offset: Int, length: Int, promise: Promise) {
        try {
            val file = PathSafety.resolve(root(), path)
            RandomAccessFile(file, "r").use { random ->
                random.seek(offset.toLong())
                val buffer = ByteArray(length.coerceAtMost(256 * 1024))
                val read = random.read(buffer)
                if (read <= 0) {
                    promise.resolve("")
                } else {
                    promise.resolve(Base64.encodeToString(buffer.copyOf(read), Base64.NO_WRAP))
                }
            }
        } catch (error: Exception) {
            promise.reject("FILES", error.message, error)
        }
    }

    @ReactMethod
    fun writeChunk(path: String, offset: Int, data: String, promise: Promise) {
        try {
            val file = PathSafety.resolve(root(), path)
            file.parentFile?.mkdirs()
            val decoded = Base64.decode(data, Base64.DEFAULT)
            RandomAccessFile(file, "rw").use { random ->
                random.seek(offset.toLong())
                random.write(decoded)
            }
            promise.resolve(null)
        } catch (error: Exception) {
            promise.reject("FILES", error.message, error)
        }
    }

    @ReactMethod
    fun truncate(path: String, length: Double, promise: Promise) {
        try {
            val file = PathSafety.resolve(root(), path)
            file.parentFile?.mkdirs()
            RandomAccessFile(file, "rw").use { random ->
                random.setLength(length.toLong())
            }
            promise.resolve(null)
        } catch (error: Exception) {
            promise.reject("FILES", error.message, error)
        }
    }

    @ReactMethod
    fun syncFile(path: String, promise: Promise) {
        try {
            val file = PathSafety.resolve(root(), path)
            RandomAccessFile(file, "rw").use { random ->
                random.fd.sync()
            }
            promise.resolve(null)
        } catch (error: Exception) {
            promise.reject("FILES", error.message, error)
        }
    }

    @ReactMethod
    fun fileSize(path: String, promise: Promise) {
        try {
            val file = PathSafety.resolve(root(), path)
            promise.resolve(if (file.isFile) file.length().toDouble() else 0)
        } catch (error: Exception) {
            promise.reject("FILES", error.message, error)
        }
    }

    @ReactMethod
    fun sha256File(path: String, promise: Promise) {
        executor.execute {
            try {
                val file = PathSafety.resolve(root(), path)
                val digest = MessageDigest.getInstance("SHA-256")
                file.inputStream().use { input ->
                    val buffer = ByteArray(64 * 1024)
                    while (true) {
                        val read = input.read(buffer)
                        if (read < 0) break
                        digest.update(buffer, 0, read)
                    }
                }
                promise.resolve(formatSha256(digest.digest()))
            } catch (error: Exception) {
                promise.reject("FILES", error.message, error)
            }
        }
    }

    @ReactMethod
    fun deviceFacts(promise: Promise) {
        promise.resolve(
            mapOfFacts(
                mapOf(
                    "sdk" to Build.VERSION.SDK_INT,
                    "abis" to Build.SUPPORTED_ABIS.toList(),
                    "freeBytes" to UpdateInstaller.freeBytes(ctx),
                ),
            ),
        )
    }

    @ReactMethod
    fun installedIdentity(promise: Promise) {
        try {
            promise.resolve(mapOfFacts(UpdateInstaller.installed(ctx)))
        } catch (error: Exception) {
            promise.reject("UPDATE", error.message, error)
        }
    }

    @ReactMethod
    fun inspectApk(path: String, promise: Promise) {
        try {
            val file = PathSafety.resolve(root(), path)
            promise.resolve(mapOfFacts(UpdateInstaller.inspect(ctx, file)))
        } catch (error: Exception) {
            promise.reject("UPDATE", error.message, error)
        }
    }

    @ReactMethod
    fun freeBytes(promise: Promise) {
        promise.resolve(UpdateInstaller.freeBytes(ctx).toDouble())
    }

    @ReactMethod
    fun canInstallPackages(promise: Promise) {
        promise.resolve(UpdateInstaller.canInstall(ctx))
    }

    @ReactMethod
    fun openInstallSettings(promise: Promise) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                val intent = android.content.Intent(
                    android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    android.net.Uri.parse("package:${ctx.packageName}"),
                )
                intent.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK)
                ctx.startActivity(intent)
            }
            promise.resolve(null)
        } catch (error: Exception) {
            promise.reject("UPDATE", error.message, error)
        }
    }

    @ReactMethod
    fun installApk(path: String, promise: Promise) {
        try {
            val file = PathSafety.resolve(root(), path)
            UpdateInstaller.install(ctx, file)
            promise.resolve("awaiting-user")
        } catch (error: Exception) {
            promise.reject("UPDATE", error.message, error)
        }
    }

    @ReactMethod
    fun consumeInstallResult(promise: Promise) {
        val result = UpdateInstaller.consumeResult(ctx)
        if (result == null) {
            promise.resolve(null)
            return
        }
        promise.resolve(mapOfFacts(result))
    }

    @ReactMethod
    fun exportLibraryCopy(promise: Promise) {
        executor.execute {
            try {
                promise.resolve(UpdateInstaller.copyLibrary(ctx))
            } catch (error: Exception) {
                promise.reject("UPDATE", error.message, error)
            }
        }
    }

    @ReactMethod
    fun deleteRelative(path: String, promise: Promise) {
        try {
            val file = PathSafety.resolve(root(), path)
            if (file.isDirectory) file.deleteRecursively() else file.delete()
            promise.resolve(null)
        } catch (error: Exception) {
            promise.reject("FILES", error.message, error)
        }
    }

    private fun acceptLoop(socket: SSLServerSocket) {
        while (running.get()) {
            try {
                val client = socket.accept() as SSLSocket
                allowConcurrentTls(client)
                client.soTimeout = 15_000
                try {
                    client.startHandshake()
                } catch (error: Exception) {
                    runCatching { client.close() }
                    if (!running.get()) break
                    continue
                }
                client.soTimeout = 200
                remember(client, "server")
            } catch (_: Exception) {
                if (!running.get()) break
            }
        }
    }

    private fun remember(socket: SSLSocket, role: String): String {
        val id = UUID.randomUUID().toString()
        val conn = Conn(id, socket, socket.inputStream, socket.outputStream)
        connections[id] = conn
        val opened = Arguments.createMap()
        opened.putString("connectionId", id)
        opened.putString("role", role)
        emit("lsb-open", opened)
        executor.execute { readLoop(conn) }
        return id
    }

    private fun readLoop(conn: Conn) {
        val buffer = ByteArray(48 * 1024)
        try {
            while (true) {
                flushOutgoing(conn)
                if (!conn.permits.tryAcquire(30, TimeUnit.MILLISECONDS)) {
                    continue
                }
                val read = try {
                    conn.input.read(buffer)
                } catch (error: Exception) {
                    if (isReadTimeout(error)) {
                        conn.permits.release()
                        continue
                    }
                    Log.w("LsbDist", "A leitura fechou a ligação", error)
                    break
                }
                if (read < 0) break
                val map = Arguments.createMap()
                map.putString("connectionId", conn.id)
                map.putString("data", Base64.encodeToString(buffer.copyOf(read), Base64.NO_WRAP))
                emit("lsb-data", map)
            }
        } catch (_: Exception) {
            // Closed while reading.
        } finally {
            closeConnection(conn.id, "A ligação caiu.")
        }
    }

    private fun flushOutgoing(conn: Conn) {
        while (true) {
            val item = conn.outgoing.poll() ?: return
            try {
                synchronized(conn.output) {
                    conn.output.write(item.bytes)
                    conn.output.flush()
                }
                if (item.bytes.size <= 2048) {
                    Log.i("LsbDist", "wrote ${item.bytes.size}")
                }
                item.promise.resolve(null)
            } catch (error: Exception) {
                item.promise.reject("DIST", error.message ?: "Não foi possível enviar dados.", error)
                throw error
            }
        }
    }

    private fun allowConcurrentTls(socket: SSLSocket) {
        runCatching {
            val method = Class.forName("org.conscrypt.Conscrypt").getMethod(
                "setUseEngineSocket",
                javax.net.ssl.SSLSocket::class.java,
                Boolean::class.javaPrimitiveType,
            )
            method.invoke(null, socket, true)
        }
    }

    private fun isReadTimeout(error: Throwable): Boolean {
        var current: Throwable? = error
        while (current != null) {
            if (current is java.net.SocketTimeoutException) {
                return true
            }
            val message = current.message?.lowercase().orEmpty()
            if (message.contains("read timed out") || message.contains("timeout")) {
                return true
            }
            current = current.cause
        }
        return false
    }

    private fun closeConnection(id: String, reason: String) {
        val conn = connections.remove(id) ?: return
        while (true) {
            val item = conn.outgoing.poll() ?: break
            item.promise.reject("DIST", "A ligação já não existe.", null)
        }
        runCatching { conn.socket.close() }
        val map = Arguments.createMap()
        map.putString("connectionId", id)
        map.putString("reason", reason)
        emit("lsb-close", map)
    }

    private fun stopServerInternal() {
        running.set(false)
        runCatching { server?.close() }
        server = null
        connections.keys.toList().forEach { closeConnection(it, "sessão terminada") }
        stopNsd()
        local.stop()
    }

    private fun stopNsd() {
        val manager = nsd
        registration?.let { listener -> runCatching { manager?.unregisterService(listener) } }
        discovery?.let { listener -> runCatching { manager?.stopServiceDiscovery(listener) } }
        registration = null
        discovery = null
        multicast?.release()
        multicast = null
    }

    private fun holdMulticast() {
        if (multicast?.isHeld == true) return
        val wifi = ctx.applicationContext.getSystemService(android.net.wifi.WifiManager::class.java) ?: return
        multicast = wifi.createMulticastLock("lsb-discovery").apply {
            setReferenceCounted(false)
            acquire()
        }
    }

    private fun resolveDirect(promise: Promise, result: pt.lersembarreiras.mobile.distribution.DirectNetwork) {
        val map = Arguments.createMap()
        map.putString("mode", result.mode)
        map.putString("ssid", result.ssid)
        map.putString("passphrase", result.passphrase)
        map.putString("address", result.address)
        map.putString("message", result.message)
        promise.resolve(map)
    }

    private fun fingerprintTrust(expected: String): X509TrustManager = object : X509TrustManager {
        override fun checkClientTrusted(chain: Array<out X509Certificate>?, authType: String?) = Unit

        override fun checkServerTrusted(chain: Array<out X509Certificate>?, authType: String?) {
            val certificate = chain?.firstOrNull() ?: throw CertificateException("O servidor não apresentou certificado.")
            val actual = sha256Hex(certificate.encoded)
            if (!actual.equals(expected.trim(), ignoreCase = true)) {
                throw CertificateException("A identidade do servidor não coincide com o emparelhamento.")
            }
        }

        override fun getAcceptedIssuers(): Array<X509Certificate> = emptyArray()
    }

    private fun emit(name: String, params: com.facebook.react.bridge.WritableMap) {
        if (!ctx.hasActiveReactInstance()) return
        ctx.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java).emit(name, params)
    }

    private fun root(): File = File(ctx.filesDir, "lsb").apply { mkdirs() }

    private fun mapOfFacts(values: Map<String, Any>): com.facebook.react.bridge.WritableMap {
        val map = Arguments.createMap()
        values.forEach { (key, value) ->
            when (value) {
                is String -> map.putString(key, value)
                is Int -> map.putInt(key, value)
                is Long -> map.putDouble(key, value.toDouble())
                is Double -> map.putDouble(key, value)
                is Boolean -> map.putBoolean(key, value)
                is List<*> -> {
                    val array = Arguments.createArray()
                    value.forEach { item -> array.pushString(item?.toString() ?: "") }
                    map.putArray(key, array)
                }
            }
        }
        return map
    }

    private class Outgoing(val bytes: ByteArray, val promise: Promise)

    private class Conn(
        val id: String,
        val socket: SSLSocket,
        val input: java.io.InputStream,
        val output: java.io.OutputStream,
        val permits: Semaphore = Semaphore(0),
        val outgoing: ConcurrentLinkedQueue<Outgoing> = ConcurrentLinkedQueue(),
    )

}
