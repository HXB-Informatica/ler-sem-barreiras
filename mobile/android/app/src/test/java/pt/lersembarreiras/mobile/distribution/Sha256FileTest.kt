package pt.lersembarreiras.mobile.distribution

import java.io.File
import java.security.MessageDigest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Test

class Sha256FileTest {
    @Test
    fun referenceStoryDigestIsShownOnce() {
        val digest = hexToBytes("6047af8d9e512b43e4ff47be05e4bdce534ea1c069e2c1da3f1e925096f407da")
        assertEquals("6047af8d9e512b43e4ff47be05e4bdce534ea1c069e2c1da3f1e925096f407da", formatSha256(digest))
        assertEquals("404f1e63e4e1f449c5b0a187272255814cb5ad163b2910f93788dc7e8ed016e5", sha256Hex(digest))
        assertNotEquals(formatSha256(digest), sha256Hex(digest))
    }

    @Test
    fun streamedFileHashMatchesTheBytesAndNotASecondDigest() {
        val payload = ByteArray(33749) { index -> ((index * 17 + (index % 251)) and 0xff).toByte() }
        val file = File.createTempFile("lsb-sha", ".bin")
        try {
            file.writeBytes(payload)
            val once = MessageDigest.getInstance("SHA-256").digest(payload)
            assertEquals(formatSha256(once), sha256FileBytes(file))
            assertNotEquals(sha256Hex(once), sha256FileBytes(file))
        } finally {
            file.delete()
        }
    }
}

private fun sha256FileBytes(file: File): String {
    val digest = MessageDigest.getInstance("SHA-256")
    file.inputStream().use { input ->
        val buffer = ByteArray(64 * 1024)
        while (true) {
            val read = input.read(buffer)
            if (read < 0) {
                break
            }
            digest.update(buffer, 0, read)
        }
    }
    return formatSha256(digest.digest())
}

private fun hexToBytes(hex: String): ByteArray {
    return ByteArray(hex.length / 2) { index ->
        hex.substring(index * 2, index * 2 + 2).toInt(16).toByte()
    }
}
