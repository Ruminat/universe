package ru.shreklabs.universe.vault

import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64
import javax.crypto.AEADBadTagException
import javax.crypto.Cipher
import javax.crypto.Mac
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.PBEKeySpec
import javax.crypto.spec.SecretKeySpec
import org.json.JSONObject

class WrongPin : Exception("Неверный пин")

class VaultSession(
    val key: ByteArray,
    val salt: ByteArray,
    val iter: Int,
    val device: String,
    val pinLength: Int?,
) {
    val version get() = if (iter == 0) 2 else 1

    fun destroy() {
        key.fill(0)
    }
}

object VaultCipher {
    private fun random(size: Int) = ByteArray(size).also { SecureRandom().nextBytes(it) }

    fun encode(bytes: ByteArray): String =
        Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)

    fun decode(value: String): ByteArray = Base64.getUrlDecoder().decode(value)

    fun newDevice(): String = encode(random(32))

    fun validDevice(value: String): Boolean = Regex("[A-Za-z0-9_-]{43}").matches(value)

    fun fingerprint(device: String): String =
        encode(MessageDigest.getInstance("SHA-256").digest(decode(device)).copyOfRange(0, 6))

    private fun derive(pin: String, device: String, salt: ByteArray, iter: Int): ByteArray {
        require(validDevice(device) && salt.size == 16 && iter in 1..5_000_000) {
            "Неподдерживаемый формат сейфа"
        }
        val spec = PBEKeySpec(pin.toCharArray(), decode(device) + salt, iter, 256)
        return try {
            SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).encoded
        } finally {
            spec.clearPassword()
        }
    }

    fun create(pin: String, device: String): VaultSession {
        require(pin.matches(Regex("[0-9]{4,12}"))) { "Пин: от 4 до 12 цифр" }
        val salt = random(16)
        return VaultSession(
            derive(pin, device, salt, 600_000),
            salt,
            600_000,
            fingerprint(device),
            pin.length,
        )
    }

    // HKDF-SHA256, one 32-byte output block, as in the web deviceSession.
    private fun deviceSession(device: String, salt: ByteArray): VaultSession {
        require(validDevice(device) && salt.size == 16)
        val mac = Mac.getInstance("HmacSHA256")
        mac.init(SecretKeySpec(salt, "HmacSHA256"))
        val input = decode(device)
        val prk = try { mac.doFinal(input) } finally { input.fill(0) }
        try {
            mac.init(SecretKeySpec(prk, "HmacSHA256"))
            val key = mac.doFinal("universe:device-vault:v2".toByteArray() + 1.toByte())
            return VaultSession(key, salt, 0, fingerprint(device), null)
        } finally {
            prk.fill(0)
        }
    }

    fun openDevice(blob: String, device: String): Pair<VaultSession, JSONObject> {
        val env = JSONObject(blob)
        require(env.getInt("v") == 2 && env.getString("dk") == fingerprint(device))
        val session = deviceSession(device, decode(env.getString("salt")))
        try {
            return session to decrypt(env, session)
        } catch (error: Exception) {
            session.destroy()
            throw error
        }
    }

    fun open(blob: String, pin: String, device: String): Pair<VaultSession, JSONObject> {
        val env = JSONObject(blob)
        require(env.getInt("v") == 1) { "Неподдерживаемая версия сейфа" }
        require(env.getString("dk") == fingerprint(device)) { "Это ключ другого сейфа" }
        val salt = decode(env.getString("salt"))
        val iter = env.getInt("iter")
        val session =
            VaultSession(
                derive(pin, device, salt, iter),
                salt,
                iter,
                env.getString("dk"),
                pin.length.takeIf { pin.all(Char::isDigit) },
            )
        try {
            return session to decrypt(env, session)
        } catch (error: Exception) {
            session.destroy()
            if (error is AEADBadTagException) throw WrongPin()
            throw error
        }
    }

    fun reopen(blob: String, session: VaultSession): JSONObject {
        val env = JSONObject(blob)
        require(
            env.getInt("v") == session.version &&
                env.getString("dk") == session.device &&
                env.getString("salt") == encode(session.salt),
        ) {
            "На другом устройстве сменили пин или ключ"
        }
        return decrypt(env, session)
    }

    private fun decrypt(env: JSONObject, session: VaultSession): JSONObject {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(
            Cipher.DECRYPT_MODE,
            SecretKeySpec(session.key, "AES"),
            GCMParameterSpec(128, decode(env.getString("iv"))),
        )
        val plain = cipher.doFinal(decode(env.getString("ct")))
        return try {
            JSONObject(plain.toString(Charsets.UTF_8)).also {
                require(it.optJSONArray("items") != null) { "Некорректное дерево сейфа" }
            }
        } finally {
            plain.fill(0)
        }
    }

    fun seal(session: VaultSession, data: JSONObject): String {
        val iv = random(12)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(
            Cipher.ENCRYPT_MODE,
            SecretKeySpec(session.key, "AES"),
            GCMParameterSpec(128, iv),
        )
        val plain = data.toString().toByteArray(Charsets.UTF_8)
        val ct =
            try {
                cipher.doFinal(plain)
            } finally {
                plain.fill(0)
            }
        return JSONObject()
            .put("v", session.version)
            .put("iter", session.iter)
            .put("dk", session.device)
            .put("pl", session.pinLength)
            .put("salt", encode(session.salt))
            .put("iv", encode(iv))
            .put("ct", encode(ct))
            .toString()
    }
}
