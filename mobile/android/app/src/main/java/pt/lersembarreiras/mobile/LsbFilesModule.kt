package pt.lersembarreiras.mobile

import android.app.Activity
import android.content.ClipData
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.os.Build
import android.provider.MediaStore
import android.util.Base64
import androidx.core.content.FileProvider
import com.facebook.react.bridge.ActivityEventListener
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.bridge.WritableArray
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.zip.ZipEntry
import java.util.zip.ZipInputStream
import java.util.zip.ZipOutputStream
import org.json.JSONArray
import org.json.JSONObject

class LsbFilesModule(private val ctx: ReactApplicationContext) :
    ReactContextBaseJavaModule(ctx),
    ActivityEventListener {

    private var pickPromise: Promise? = null
    private var captureFile: File? = null

    init {
        ctx.addActivityEventListener(this)
    }

    override fun getName(): String = "LsbFiles"

    override fun getConstants(): MutableMap<String, Any> {
        val info = ctx.packageManager.getPackageInfo(ctx.packageName, 0)
        val code = if (Build.VERSION.SDK_INT >= 28) {
            info.longVersionCode.toInt()
        } else {
            @Suppress("DEPRECATION")
            info.versionCode
        }
        return mutableMapOf(
            "versionName" to (info.versionName ?: "0.2.3-experimental"),
            "versionCode" to code,
        )
    }

    private fun root(): File = File(ctx.filesDir, "lsb").apply { mkdirs() }

    @ReactMethod
    fun writeText(path: String, text: String, promise: Promise) {
        try {
            val file = PathSafety.resolve(root(), path)
            file.parentFile?.mkdirs()
            file.writeText(text, Charsets.UTF_8)
            promise.resolve(null)
        } catch (error: Exception) {
            promise.reject("FILES", error.message, error)
        }
    }

    @ReactMethod
    fun readText(path: String, promise: Promise) {
        try {
            val file = PathSafety.resolve(root(), path)
            if (!file.isFile) {
                promise.resolve(null)
            } else {
                promise.resolve(file.readText(Charsets.UTF_8))
            }
        } catch (error: Exception) {
            promise.reject("FILES", error.message, error)
        }
    }

    @ReactMethod
    fun writeBase64(path: String, data: String, promise: Promise) {
        try {
            val file = PathSafety.resolve(root(), path)
            file.parentFile?.mkdirs()
            file.writeBytes(Base64.decode(data, Base64.DEFAULT))
            promise.resolve(null)
        } catch (error: Exception) {
            promise.reject("FILES", error.message, error)
        }
    }

    @ReactMethod
    fun readBase64(path: String, promise: Promise) {
        try {
            val file = PathSafety.resolve(root(), path)
            if (!file.isFile) {
                promise.resolve(null)
            } else {
                promise.resolve(Base64.encodeToString(file.readBytes(), Base64.NO_WRAP))
            }
        } catch (error: Exception) {
            promise.reject("FILES", error.message, error)
        }
    }

    @ReactMethod
    fun exists(path: String, promise: Promise) {
        try {
            promise.resolve(PathSafety.resolve(root(), path).exists())
        } catch (error: Exception) {
            promise.reject("FILES", error.message, error)
        }
    }

    @ReactMethod
    fun deletePath(path: String, promise: Promise) {
        try {
            PathSafety.resolve(root(), path).deleteRecursively()
            promise.resolve(null)
        } catch (error: Exception) {
            promise.reject("FILES", error.message, error)
        }
    }

    @ReactMethod
    fun list(path: String, promise: Promise) {
        try {
            val dir = if (path.isBlank()) root() else PathSafety.resolve(root(), path)
            val names = Arguments.createArray()
            dir.listFiles()?.forEach { names.pushString(it.name) }
            promise.resolve(names)
        } catch (error: Exception) {
            promise.reject("FILES", error.message, error)
        }
    }

    @ReactMethod
    fun absolutePath(path: String, promise: Promise) {
        try {
            promise.resolve(PathSafety.resolve(root(), path).absolutePath)
        } catch (error: Exception) {
            promise.reject("FILES", error.message, error)
        }
    }

    @ReactMethod
    fun absolutePaths(paths: ReadableArray, promise: Promise) {
        try {
            val out = Arguments.createArray()
            for (index in 0 until paths.size()) {
                val path = paths.getString(index) ?: ""
                out.pushString(PathSafety.resolve(root(), path).absolutePath)
            }
            promise.resolve(out)
        } catch (error: Exception) {
            promise.reject("FILES", error.message, error)
        }
    }

    /**
     * Reads every story once and returns only the fields the library screens render.
     * Word timings stay on disk so the bridge does not copy them into JavaScript.
     */
    @ReactMethod
    fun summarizeLibrary(promise: Promise) {
        try {
            promise.resolve(summarizeStoredLibrary())
        } catch (error: Exception) {
            promise.reject("FILES", error.message, error)
        }
    }

    @ReactMethod
    fun pickFile(mime: String, promise: Promise) {
        val activity = ctx.currentActivity
        if (activity == null) {
            promise.reject("FILES", "Não há actividade em primeiro plano.")
            return
        }
        pickPromise = promise
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = if (mime.isBlank()) "*/*" else mime
            if (!mime.startsWith("image/")) {
                putExtra(Intent.EXTRA_MIME_TYPES, arrayOf(mime, "application/zip", "application/octet-stream", "*/*"))
            }
        }
        activity.startActivityForResult(intent, PICK_CODE)
    }

    @ReactMethod
    fun capturePhoto(promise: Promise) {
        val activity = ctx.currentActivity
        if (activity == null) {
            promise.reject("FILES", "Não há actividade em primeiro plano.")
            return
        }
        val intent = Intent(MediaStore.ACTION_IMAGE_CAPTURE)
        if (intent.resolveActivity(activity.packageManager) == null) {
            promise.reject("FILES", "Não há câmara disponível neste tablet.")
            return
        }
        try {
            val photo = File(ctx.cacheDir, "cover-capture.jpg")
            photo.parentFile?.mkdirs()
            if (photo.exists()) {
                photo.delete()
            }
            photo.createNewFile()
            val uri = FileProvider.getUriForFile(ctx, "${ctx.packageName}.files", photo)
            intent.putExtra(MediaStore.EXTRA_OUTPUT, uri)
            intent.clipData = ClipData.newRawUri("cover", uri)
            intent.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION)
            activity.packageManager.queryIntentActivities(intent, 0).forEach { info ->
                activity.grantUriPermission(
                    info.activityInfo.packageName,
                    uri,
                    Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION,
                )
            }
            pickPromise = promise
            captureFile = photo
            activity.startActivityForResult(intent, CAPTURE_CODE)
        } catch (error: Exception) {
            promise.reject("FILES", error.message ?: "Não foi possível abrir a câmara.", error)
        }
    }

    @ReactMethod
    fun unzipWhitelisted(base64: String, promise: Promise) {
        try {
            val input = ByteArrayInputStream(Base64.decode(base64, Base64.DEFAULT))
            promise.resolve(unzipStream(input))
        } catch (error: Exception) {
            promise.reject("LSB", error.message, error)
        }
    }

    @ReactMethod
    fun unzipWhitelistedFile(path: String, promise: Promise) {
        try {
            val file = PathSafety.resolve(root(), path)
            file.inputStream().use { stream ->
                promise.resolve(unzipStream(stream))
            }
        } catch (error: Exception) {
            promise.reject("LSB", error.message, error)
        }
    }

    private fun unzipStream(input: java.io.InputStream): com.facebook.react.bridge.WritableMap {
        val allowed = setOf(
            "manifest.json",
            "metadata.json",
            "texto.txt",
            "sync/palavras.json",
            "audio/leitura.wav",
        )
        val out = Arguments.createMap()
        var total = 0L
        var count = 0
        ZipInputStream(input).use { zip ->
            var entry = zip.nextEntry
            while (entry != null) {
                count++
                if (count > 16) {
                    throw IllegalArgumentException("O pacote tem demasiadas entradas e foi rejeitado.")
                }
                if (!entry.isDirectory) {
                    val name = sanitizeZipName(entry.name)
                    if (name !in allowed) {
                        throw IllegalArgumentException("O pacote contém um ficheiro não permitido: $name")
                    }
                    val bytes = readLimited(zip, entry.compressedSize)
                    total += bytes.size
                    if (total > 100L * 1024 * 1024) {
                        throw IllegalArgumentException("O pacote é demasiado grande e foi rejeitado.")
                    }
                    out.putString(name, Base64.encodeToString(bytes, Base64.NO_WRAP))
                }
                zip.closeEntry()
                entry = zip.nextEntry
            }
        }
        return out
    }

    @ReactMethod
    fun zipFiles(files: ReadableMap, promise: Promise) {
        try {
            val buffer = ByteArrayOutputStream()
            ZipOutputStream(buffer).use { zip ->
                val keys = files.keySetIterator()
                while (keys.hasNextKey()) {
                    val name = sanitizeZipName(keys.nextKey())
                    val bytes = Base64.decode(files.getString(name), Base64.DEFAULT)
                    zip.putNextEntry(ZipEntry(name))
                    zip.write(bytes)
                    zip.closeEntry()
                }
            }
            promise.resolve(Base64.encodeToString(buffer.toByteArray(), Base64.NO_WRAP))
        } catch (error: Exception) {
            promise.reject("LSB", error.message, error)
        }
    }

    override fun onActivityResult(activity: Activity, requestCode: Int, resultCode: Int, data: Intent?) {
        if (requestCode != PICK_CODE && requestCode != CAPTURE_CODE) {
            return
        }
        val pending = pickPromise ?: return
        pickPromise = null
        if (requestCode == CAPTURE_CODE) {
            val file = captureFile
            captureFile = null
            if (resultCode != Activity.RESULT_OK || file == null || !file.isFile) {
                pending.resolve(null)
                return
            }
            try {
                pending.resolve(Base64.encodeToString(jpegCover(file), Base64.NO_WRAP))
            } catch (error: Exception) {
                pending.reject("FILES", error.message ?: "Não foi possível guardar a fotografia.", error)
            } finally {
                runCatching { file.delete() }
            }
            return
        }
        if (resultCode != Activity.RESULT_OK || data?.data == null) {
            pending.resolve(null)
            return
        }
        try {
            ctx.contentResolver.openInputStream(data.data!!).use { stream ->
                if (stream == null) {
                    pending.reject("FILES", "Não foi possível ler o ficheiro escolhido.")
                    return
                }
                pending.resolve(Base64.encodeToString(stream.readBytes(), Base64.NO_WRAP))
            }
        } catch (error: Exception) {
            pending.reject("FILES", error.message, error)
        }
    }

    private fun jpegCover(file: File): ByteArray {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(file.absolutePath, bounds)
        var sample = 1
        val longest = maxOf(bounds.outWidth, bounds.outHeight).coerceAtLeast(1)
        while (longest / sample > 1600) {
            sample *= 2
        }
        val bitmap = BitmapFactory.decodeFile(
            file.absolutePath,
            BitmapFactory.Options().apply { inSampleSize = sample },
        ) ?: throw IllegalStateException("A fotografia não pôde ser lida.")
        val output = ByteArrayOutputStream()
        bitmap.compress(Bitmap.CompressFormat.JPEG, 82, output)
        bitmap.recycle()
        val bytes = output.toByteArray()
        if (bytes.isEmpty()) {
            throw IllegalStateException("A fotografia ficou vazia.")
        }
        return bytes
    }

    override fun onNewIntent(intent: Intent) = Unit

    private fun sanitizeZipName(raw: String): String {
        val name = raw.replace('\\', '/').trim().trimStart('/')
        if (name.isEmpty() || name.contains("..") || name.startsWith("/") || name.contains(':')) {
            throw IllegalArgumentException("O pacote tenta escrever fora da pasta de destino e foi rejeitado.")
        }
        if (name.split('/').any { it.isEmpty() || it == "." || it == ".." }) {
            throw IllegalArgumentException("O pacote tenta escrever fora da pasta de destino e foi rejeitado.")
        }
        return name
    }

    private fun readLimited(zip: ZipInputStream, compressedSize: Long): ByteArray {
        val buffer = ByteArray(8192)
        val output = ByteArrayOutputStream()
        var written = 0L
        while (true) {
            val read = zip.read(buffer)
            if (read < 0) {
                break
            }
            written += read
            if (written > 80L * 1024 * 1024) {
                throw IllegalArgumentException("Um ficheiro do pacote excede o tamanho permitido.")
            }
            if (compressedSize > 0 && written > compressedSize * 80 && written > 1_000_000) {
                throw IllegalArgumentException("O pacote parece comprimido de forma abusiva e foi rejeitado.")
            }
            output.write(buffer, 0, read)
        }
        return output.toByteArray()
    }

    private fun summarizeStoredLibrary(): WritableArray {
        val stories = Arguments.createArray()
        val indexFile = File(root(), "index.json")
        if (!indexFile.isFile) {
            return stories
        }
        val index = JSONArray(indexFile.readText(Charsets.UTF_8))
        for (indexPosition in 0 until index.length()) {
            val id = index.optString(indexPosition).trim()
            if (id.isEmpty()) {
                continue
            }
            val directory = PathSafety.resolve(root(), "contents/$id")
            val contentFile = File(directory, "content.json")
            if (!contentFile.isFile) {
                continue
            }
            val json = JSONObject(contentFile.readText(Charsets.UTF_8))
            val summary = Arguments.createMap()
            summary.putString("id", id)
            summary.putString("title", json.optString("title", ""))
            val audioOnDisk = File(directory, "audio.wav").isFile
            val audioName = optionalText(json, "audioFile")
            when {
                audioOnDisk -> summary.putString("audioRelativePath", "contents/$id/audio.wav")
                audioName != null -> summary.putString("audioRelativePath", audioName)
                else -> summary.putNull("audioRelativePath")
            }
            val coverName = listOf("cover.jpg", "cover.jpeg", "cover.png").firstOrNull { File(directory, it).isFile }
            if (coverName == null) {
                summary.putNull("coverRelativePath")
            } else {
                summary.putString("coverRelativePath", "contents/$id/$coverName")
            }
            summary.putDouble("durationMs", optionalNumber(json, "durationMs"))
            summary.putString("syncStatus", json.optString("syncStatus", "NONE"))
            summary.putDouble("createdAtEpochMs", optionalNumber(json, "createdAtEpochMs"))
            summary.putDouble("updatedAtEpochMs", optionalNumber(json, "updatedAtEpochMs"))
            if (json.has("availableToStudents") && !json.isNull("availableToStudents")) {
                summary.putBoolean("availableToStudents", json.getBoolean("availableToStudents"))
            }
            summary.putBoolean("hasText", json.optString("text", "").trim().isNotEmpty())
            summary.putInt("reviewCount", countReviews(json.optJSONArray("words")))
            stories.pushMap(summary)
        }
        return stories
    }

    private fun countReviews(words: JSONArray?): Int {
        if (words == null) {
            return 0
        }
        var reviews = 0
        for (index in 0 until words.length()) {
            val word = words.optJSONObject(index) ?: continue
            if (wordNeedsReview(word)) {
                reviews += 1
            }
        }
        return reviews
    }

    /** Mirrors requiresReview / resolvedState in src/core/models.ts. */
    private fun wordNeedsReview(word: JSONObject): Boolean {
        val state = resolvedWordState(word)
        if (state == "MANUAL" || state == "VERIFIED") {
            return false
        }
        return state == "REVIEW" || !wordIsTimed(word)
    }

    private fun resolvedWordState(word: JSONObject): String {
        if (word.has("state") && !word.isNull("state")) {
            val state = word.optString("state", "")
            if (state.isNotEmpty()) {
                return state
            }
        }
        if (word.optBoolean("manuallyAdjusted", false)) {
            return "MANUAL"
        }
        val needsReview = word.has("needsReview") && !word.isNull("needsReview") && word.getBoolean("needsReview")
        if (needsReview || !wordIsTimed(word)) {
            return "REVIEW"
        }
        return "AUTO"
    }

    private fun wordIsTimed(word: JSONObject): Boolean {
        if (!word.has("startMs") || word.isNull("startMs") || !word.has("endMs") || word.isNull("endMs")) {
            return false
        }
        return word.getDouble("endMs") >= word.getDouble("startMs")
    }

    private fun optionalText(json: JSONObject, key: String): String? {
        if (!json.has(key) || json.isNull(key)) {
            return null
        }
        val value = json.optString(key, "").trim()
        return value.ifEmpty { null }
    }

    private fun optionalNumber(json: JSONObject, key: String): Double {
        if (!json.has(key) || json.isNull(key)) {
            return 0.0
        }
        val value = json.get(key)
        return if (value is Number) value.toDouble() else value.toString().toDoubleOrNull() ?: 0.0
    }

    companion object {
        private const val PICK_CODE = 41901
        private const val CAPTURE_CODE = 41902
    }
}
