package ru.shreklabs.universe.data

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.security.KeyStore
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

class SecureStorage(context: Context) {
    private val prefs = context.getSharedPreferences("secure", Context.MODE_PRIVATE)
    private val alias = "universe.local"
    private val productionLogin = "confirm-production-account"

    fun savedSessionServers(): List<String> =
        prefs.all.keys.filter { it.startsWith("session.") }.map { it.removePrefix("session.") }

    private fun key(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(alias, null) as? SecretKey)?.let {
            return it
        }
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
            .apply {
                init(
                    KeyGenParameterSpec.Builder(
                            alias,
                            KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
                        )
                        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                        .build(),
                )
            }
            .generateKey()
    }

    fun read(name: String): String = prefs.getString(name, null)?.let(::decrypt).orEmpty()

    private fun decrypt(encoded: String): String {
        val bytes = Base64.getDecoder().decode(encoded)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, bytes.copyOfRange(0, 12)))
        return cipher.doFinal(bytes.copyOfRange(12, bytes.size)).toString(Charsets.UTF_8)
    }

    private fun encrypt(value: String): String {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key())
        return Base64.getEncoder().encodeToString(cipher.iv + cipher.doFinal(value.toByteArray(Charsets.UTF_8)))
    }

    fun write(name: String, value: String) {
        val edit = prefs.edit()
        if (value.isEmpty()) edit.remove(name) else edit.putString(name, encrypt(value))
        check(edit.commit()) { "Не удалось сохранить ключ на устройстве" }
    }

    fun sessionToken(server: String): String {
        if (server == PRODUCTION_SERVER && prefs.getBoolean(productionLogin, false)) return ""
        return read("session.$server")
    }

    fun saveSession(server: String, token: String) {
        val edit = prefs.edit()
        if (token.isEmpty()) edit.remove("session.$server")
        else edit.putString("session.$server", encrypt(token))
        if (server == PRODUCTION_SERVER) edit.remove(productionLogin)
        check(edit.commit()) { "Не удалось сохранить сеанс на устройстве" }
    }

    internal fun moveProductionSession(previous: String) {
        require(isLegacyProduction(previous))
        val completed = "migrated-server.$previous"
        if (prefs.getBoolean(completed, false)) return
        val move = productionSessionChanges(previous, { prefs.getString(it, null) }, ::decrypt, ::encrypt)
        val edit = prefs.edit()
        for ((name, value) in move.changes) {
            if (value == null) edit.remove(name) else edit.putString(name, value)
        }
        edit.putBoolean(productionLogin, move.needsLogin)
        // A restart between committing these preferences and the selected address must be safe.
        check(edit.putBoolean(completed, true).commit())
    }
}
