package pt.lersembarreiras.mobile

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import java.io.File
import java.security.MessageDigest
import java.util.zip.ZipFile

internal object UpdateInstaller {
    const val PREFS = "lsb-update"
    const val ACTION = "pt.lersembarreiras.mobile.UPDATE_STATUS"

    fun installed(context: Context): Map<String, Any> {
        val info = packageInfo(context, context.packageName, installed = true)
        return identity(info, context.packageManager)
    }

    fun inspect(context: Context, file: File): Map<String, Any> {
        val info = context.packageManager.getPackageArchiveInfo(file.absolutePath, signingFlags())
            ?: throw IllegalArgumentException("O Android não conseguiu ler este APK.")
        info.applicationInfo?.sourceDir = file.absolutePath
        info.applicationInfo?.publicSourceDir = file.absolutePath
        val identity = identity(info, context.packageManager).toMutableMap()
        identity["abis"] = zipAbis(file)
        identity["minSdk"] = info.applicationInfo?.minSdkVersion ?: 1
        return identity
    }

    fun freeBytes(context: Context): Long {
        return android.os.StatFs(context.filesDir.absolutePath).availableBytes
    }

    fun canInstall(context: Context): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            context.packageManager.canRequestPackageInstalls()
        } else {
            true
        }
    }

    fun install(context: Context, file: File) {
        val installer = context.packageManager.packageInstaller
        val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
        params.setSize(file.length())
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_REQUIRED)
        }
        val sessionId = installer.createSession(params)
        installer.openSession(sessionId).use { session ->
            session.openWrite("update.apk", 0, file.length()).use { output ->
                file.inputStream().use { input -> input.copyTo(output) }
                session.fsync(output)
            }
            val intent = Intent(context, UpdateInstallReceiver::class.java).setAction(ACTION)
            val pending = PendingIntent.getBroadcast(
                context,
                sessionId,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE,
            )
            session.commit(pending.intentSender)
        }
    }

    fun consumeResult(context: Context): Map<String, Any>? {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        if (!prefs.contains("status")) {
            return null
        }
        val status = prefs.getInt("status", PackageInstaller.STATUS_FAILURE)
        val message = prefs.getString("message", "") ?: ""
        prefs.edit().remove("status").remove("message").apply()
        return mapOf("status" to status, "message" to message)
    }

    fun remember(context: Context, status: Int, message: String) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .edit()
            .putInt("status", status)
            .putString("message", message)
            .apply()
    }

    fun copyLibrary(context: Context): Int {
        val root = File(context.filesDir, "lsb")
        if (!root.isDirectory) {
            return 0
        }
        var copied = 0
        root.walkTopDown().filter { it.isFile && !it.path.contains("${File.separator}distribution${File.separator}incoming") }.forEach { file ->
            val relative = root.toPath().relativize(file.toPath()).toString().replace('\\', '/')
            writeDownload(context, relative, file)
            copied += 1
        }
        return copied
    }

    private fun writeDownload(context: Context, name: String, file: File) {
        val resolver = context.contentResolver
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val values = android.content.ContentValues().apply {
                put(MediaStore.Downloads.DISPLAY_NAME, name.substringAfterLast('/'))
                put(MediaStore.Downloads.RELATIVE_PATH, "Download/LerSemBarreiras/${name.substringBeforeLast('/', "")}")
                put(MediaStore.Downloads.IS_PENDING, 1)
            }
            val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                ?: throw IllegalStateException("Não foi possível criar a cópia de segurança.")
            resolver.openOutputStream(uri)?.use { output -> file.inputStream().use { it.copyTo(output) } }
            values.clear()
            values.put(MediaStore.Downloads.IS_PENDING, 0)
            resolver.update(uri, values, null, null)
            return
        }
        val dir = File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "LerSemBarreiras")
        val target = File(dir, name)
        target.parentFile?.mkdirs()
        file.copyTo(target, overwrite = true)
    }

    private fun packageInfo(context: Context, packageName: String, installed: Boolean) =
        if (installed) {
            context.packageManager.getPackageInfo(packageName, signingFlags())
        } else {
            throw IllegalArgumentException("Pacote em falta.")
        }

    private fun identity(info: android.content.pm.PackageInfo, manager: PackageManager): Map<String, Any> {
        val versionCode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) info.longVersionCode else @Suppress("DEPRECATION") info.versionCode.toLong()
        return mapOf(
            "applicationId" to (info.packageName ?: ""),
            "versionCode" to versionCode,
            "versionName" to (info.versionName ?: ""),
            "signatureSha256" to signatureHex(info),
            "minSdk" to (info.applicationInfo?.minSdkVersion ?: 1),
        )
    }

    private fun signatureHex(info: android.content.pm.PackageInfo): String {
        val signatures = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            val signing = info.signingInfo
            when {
                signing == null -> emptyArray()
                signing.hasMultipleSigners() -> signing.apkContentsSigners
                else -> signing.signingCertificateHistory
            }
        } else {
            @Suppress("DEPRECATION")
            info.signatures
        }
        val encoded = signatures?.firstOrNull()?.toByteArray() ?: ByteArray(0)
        val digest = MessageDigest.getInstance("SHA-256").digest(encoded)
        return digest.joinToString("") { byte -> "%02x".format(byte) }
    }

    private fun signingFlags(): Int {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            PackageManager.GET_SIGNING_CERTIFICATES
        } else {
            @Suppress("DEPRECATION")
            PackageManager.GET_SIGNATURES
        }
    }

    private fun zipAbis(file: File): List<String> {
        val found = linkedSetOf<String>()
        ZipFile(file).use { zip ->
            val entries = zip.entries()
            while (entries.hasMoreElements()) {
                val name = entries.nextElement().name
                val match = Regex("^lib/([^/]+)/").find(name)
                if (match != null) {
                    found.add(match.groupValues[1])
                }
            }
        }
        return found.toList()
    }
}

class UpdateInstallReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            val confirm = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent::class.java)
            } else {
                @Suppress("DEPRECATION")
                intent.getParcelableExtra(Intent.EXTRA_INTENT)
            }
            confirm?.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            if (confirm != null) {
                context.startActivity(confirm)
            }
            return
        }
        val message = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE) ?: ""
        UpdateInstaller.remember(context, status, message)
    }
}
