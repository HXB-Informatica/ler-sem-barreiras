package pt.lersembarreiras.mobile.distribution

import java.io.ByteArrayInputStream
import java.math.BigInteger
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.SecureRandom
import java.security.Signature
import java.security.cert.CertificateFactory
import java.security.cert.X509Certificate
import java.security.interfaces.RSAPublicKey
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import javax.net.ssl.KeyManager
import javax.net.ssl.KeyManagerFactory

internal class LocalIdentity(
    val keyManagers: Array<KeyManager>,
    val fingerprint: String,
)

internal fun createLocalIdentity(): LocalIdentity {
    val generator = KeyPairGenerator.getInstance("RSA")
    generator.initialize(2048, SecureRandom())
    val pair = generator.generateKeyPair()
    val publicKey = pair.public as RSAPublicKey
    val now = Date()
    val until = Date(now.time + 24L * 60L * 60L * 1000L)
    val serial = BigInteger(64, SecureRandom()).abs().or(BigInteger.ONE)
    val name = derName("Ler sem Barreiras")
    val spki = derSequence(
        derSequence(derOid(1, 2, 840, 113549, 1, 1, 1), derNull()),
        derBitString(derSequence(derInteger(publicKey.modulus), derInteger(publicKey.publicExponent))),
    )
    val tbs = derSequence(
        derInteger(serial),
        sha256RsaAlgorithm(),
        name,
        derSequence(derUtcTime(now), derUtcTime(until)),
        name,
        spki,
    )
    val signer = Signature.getInstance("SHA256withRSA")
    signer.initSign(pair.private)
    signer.update(tbs)
    val certificateBytes = derSequence(tbs, sha256RsaAlgorithm(), derBitString(signer.sign()))
    val certificate = CertificateFactory.getInstance("X.509")
        .generateCertificate(ByteArrayInputStream(certificateBytes)) as X509Certificate
    certificate.checkValidity(now)
    certificate.verify(pair.public)
    val password = CharArray(16) { ALPHABET[SecureRandom().nextInt(ALPHABET.length)] }
    val store = KeyStore.getInstance("PKCS12")
    store.load(null, null)
    store.setKeyEntry("lsb", pair.private, password, arrayOf(certificate))
    val factory = KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm())
    factory.init(store, password)
    return LocalIdentity(factory.keyManagers, sha256Hex(certificate.encoded))
}

internal fun sha256Hex(bytes: ByteArray): String {
    val digest = java.security.MessageDigest.getInstance("SHA-256").digest(bytes)
    return formatSha256(digest)
}

/** Writes an already computed SHA-256 digest. Hashing these 32 bytes again would reject a valid file. */
internal fun formatSha256(digest: ByteArray): String {
    return digest.joinToString("") { byte -> "%02x".format(byte) }
}

private const val ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"

private fun sha256RsaAlgorithm(): ByteArray = derSequence(derOid(1, 2, 840, 113549, 1, 1, 11), derNull())

private fun derName(commonName: String): ByteArray =
    derSequence(derSet(derSequence(derOid(2, 5, 4, 3), derUtf8(commonName))))

private fun derInteger(value: BigInteger): ByteArray = derTag(0x02, value.toByteArray())

private fun derNull(): ByteArray = byteArrayOf(0x05, 0x00)

private fun derUtf8(text: String): ByteArray = derTag(0x0c, text.toByteArray(Charsets.UTF_8))

private fun derUtcTime(date: Date): ByteArray {
    val format = SimpleDateFormat("yyMMddHHmmss'Z'", Locale.US)
    format.timeZone = TimeZone.getTimeZone("UTC")
    return derTag(0x17, format.format(date).toByteArray(Charsets.US_ASCII))
}

private fun derBitString(data: ByteArray): ByteArray = derTag(0x03, byteArrayOf(0) + data)

private fun derSequence(vararg parts: ByteArray): ByteArray = derTag(0x30, parts.concat())

private fun derSet(vararg parts: ByteArray): ByteArray = derTag(0x31, parts.concat())

private fun derOid(vararg nodes: Int): ByteArray {
    val body = ArrayList<Byte>()
    body.add((nodes[0] * 40 + nodes[1]).toByte())
    nodes.drop(2).forEach { node ->
        val encoded = ArrayList<Int>()
        var value = node
        encoded.add(value and 0x7f)
        value = value shr 7
        while (value > 0) {
            encoded.add((value and 0x7f) or 0x80)
            value = value shr 7
        }
        for (index in encoded.size - 1 downTo 0) {
            body.add(encoded[index].toByte())
        }
    }
    return derTag(0x06, body.toByteArray())
}

private fun derTag(tag: Int, content: ByteArray): ByteArray = byteArrayOf(tag.toByte()) + derLength(content.size) + content

private fun derLength(length: Int): ByteArray {
    if (length < 128) {
        return byteArrayOf(length.toByte())
    }
    val bytes = ArrayList<Byte>()
    var value = length
    while (value > 0) {
        bytes.add(0, (value and 0xff).toByte())
        value = value shr 8
    }
    return byteArrayOf((0x80 or bytes.size).toByte()) + bytes.toByteArray()
}

private fun Array<out ByteArray>.concat(): ByteArray {
    val size = sumOf { it.size }
    val out = ByteArray(size)
    var offset = 0
    for (part in this) {
        part.copyInto(out, offset)
        offset += part.size
    }
    return out
}
