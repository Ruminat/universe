package ru.shreklabs.universe.data

import android.content.Context
import java.net.URI
import org.json.JSONObject

const val PRODUCTION_SERVER = "https://universe.shrek-labs.dev"
internal const val LEGACY_PRODUCTION_SERVER = "https://universe.shrek-labs.ru"

internal fun isLegacyProduction(raw: String): Boolean {
    val uri = runCatching { URI(raw.trim().trimEnd('/')) }.getOrNull() ?: return false
    return uri.scheme.equals("https", ignoreCase = true) &&
        uri.host.equals("universe.shrek-labs.ru", ignoreCase = true) &&
        uri.port in listOf(-1, 443) && uri.rawUserInfo == null && uri.rawPath.isNullOrEmpty() &&
        uri.rawQuery == null && uri.rawFragment == null
}

internal fun restoreServer(context: Context, secure: SecureStorage, default: String): String {
    val settings = context.getSharedPreferences("settings", Context.MODE_PRIVATE)
    val saved = settings.getString("server", null) ?: return default
    if (!isLegacyProduction(saved)) return saved
    val previous = saved.trim().trimEnd('/')
    secure.moveProductionSession(previous)
    check(settings.edit().putString("server", PRODUCTION_SERVER)
        .putString("previousProductionServer", previous).commit())
    return PRODUCTION_SERVER
}

// Account-specific key names are hashes. Some can only be found after the next email sign-in.
internal fun previousProductionServers(context: Context, server: String): List<String> {
    if (server != PRODUCTION_SERVER) return emptyList()
    val saved = context.getSharedPreferences("settings", Context.MODE_PRIVATE)
        .getString("previousProductionServer", null)
    return listOfNotNull(saved?.takeIf(::isLegacyProduction), LEGACY_PRODUCTION_SERVER).distinct()
}

internal data class ProductionSessionMove(
    val changes: Map<String, String?>,
    val needsLogin: Boolean = false,
)

/** Preference names and encrypted values to commit atomically. A null value removes the entry. */
internal fun productionSessionChanges(
    previous: String,
    ciphertext: (String) -> String?,
    decrypt: (String) -> String,
    encrypt: (String) -> String,
): ProductionSessionMove {
    require(isLegacyProduction(previous))
    val oldSession = "session.$previous"
    val newSession = "session.$PRODUCTION_SERVER"
    val saved = ciphertext(oldSession)
    fun token(value: String?) = value?.let { runCatching { decrypt(it) }.getOrNull() }?.takeIf { it.isNotEmpty() }
    val oldToken = token(saved)
    val newToken = token(ciphertext(newSession))
    // The two origins may have been used by different people. Only a fresh sign-in can select an account.
    if (newToken != null && newToken != oldToken) return ProductionSessionMove(emptyMap(), needsLogin = true)
    val changes = mutableMapOf(
        oldSession to null,
        newSession to saved?.takeIf { oldToken != null },
        "vault-blob.$previous" to null, // Obsolete cache predating account isolation.
    )
    if (oldToken == null) return ProductionSessionMove(changes)

    val source = Connection(previous, oldToken).storageScope
    val target = Connection(PRODUCTION_SERVER, oldToken).storageScope
    val oldFolds = ciphertext("folds.$source")
    if (oldFolds != null) {
        val newFolds = ciphertext("folds.$target")
        changes["folds.$target"] = if (newFolds == null) oldFolds else {
            fun decodeFolds(value: String) = runCatching { JSONObject(decrypt(value)) }.getOrDefault(JSONObject())
            val legacy = decodeFolds(oldFolds)
            val current = decodeFolds(newFolds)
            for (field in listOf("values", "pending")) {
                val merged = current.obj(field)
                val prior = legacy.obj(field)
                for (name in prior.keys()) merged.put(name, prior.get(name))
                current.put(field, merged)
            }
            encrypt(current.toString())
        }
    }
    changes["folds.$source"] = null
    val oldBlob = ciphertext("vault-blob.$source")
    if (oldBlob != null && ciphertext("vault-blob.$target") == null) changes["vault-blob.$target"] = oldBlob
    changes["vault-blob.$source"] = null
    return ProductionSessionMove(changes)
}
