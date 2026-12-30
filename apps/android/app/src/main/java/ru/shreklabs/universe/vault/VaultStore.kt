package ru.shreklabs.universe.vault

import org.json.JSONArray
import org.json.JSONObject
import ru.shreklabs.universe.data.Connection
import ru.shreklabs.universe.data.PRODUCTION_SERVER
import ru.shreklabs.universe.data.SessionAccount
import ru.shreklabs.universe.data.arr
import ru.shreklabs.universe.data.isLegacyProduction
import ru.shreklabs.universe.data.storageDigest
import ru.shreklabs.universe.data.str

internal fun vaultDeviceKeyNames(
    connection: Connection,
    account: SessionAccount?,
    previousServers: List<String>,
): List<String> {
    fun accountKey(server: String, id: String) = "vault-device.${storageDigest("$server\naccount:$id")}"
    val id = account?.userId.orEmpty()
    val legacyOwner = account?.legacyOwner == true
    val names = linkedSetOf(when {
        id.isNotEmpty() -> accountKey(connection.server, id)
        legacyOwner || (connection.token.isEmpty() && connection.local) -> "vault-device.${connection.server}"
        else -> "vault-device.${connection.storageScope}"
    })
    if (legacyOwner) names.add("vault-device.${connection.server}")
    if (connection.server == PRODUCTION_SERVER) {
        for (server in previousServers.filter(::isLegacyProduction)) {
            if (id.isNotEmpty()) names.add(accountKey(server, id))
            // Releases before multi-user support saved only the original owner's key by origin.
            if (legacyOwner) names.add("vault-device.$server")
        }
    }
    return names.toList()
}

internal fun matchingVaultDeviceKey(
    fingerprint: String,
    names: List<String>,
    read: (String) -> String,
): Pair<String, String>? {
    if (fingerprint.isEmpty()) return null
    for (name in names) {
        for (entry in listOf("$name.device.$fingerprint", "$name.pending", name)) {
            val key = runCatching { read(entry) }.getOrNull() ?: continue
            if (VaultCipher.validDevice(key) && VaultCipher.fingerprint(key) == fingerprint) return name to key
        }
    }
    return null
}

internal class VaultStore(
    private val readLocal: (String) -> String,
    private val writeLocal: (String, String) -> Unit,
    private val connection: Connection,
    private val previousServers: List<String>,
) {
    private val accountName = "vault-account.${connection.storageScope}"
    private var account = runCatching {
        SessionAccount.from(JSONObject(readLocal(accountName)))
    }.getOrNull()
    var sessionChecked = account?.userId?.isNotEmpty() == true
        private set
    private val keyNames: List<String>
        get() = vaultDeviceKeyNames(connection, account, previousServers)
    private val keyName: String
        get() = keyNames.first()
    private val blobName = "vault-blob.${connection.storageScope}"
    private val cache = runCatching { JSONObject(readLocal(blobName)) }.getOrDefault(JSONObject()).let {
        if (it.has("rev")) JSONObject().put("/api/vault", it) else it
    }

    fun cachedCards(): List<VaultCardInfo> =
        runCatching { cache.arr("cards").map(VaultCardInfo::from) }.getOrDefault(emptyList())

    fun docFor(endpoint: String): JSONObject =
        cache.optJSONObject(endpoint) ?: JSONObject().put("rev", 0).put("blob", "")

    fun prune(validEndpoints: Set<String>) {
        cache.keys().asSequence().toList().filter { it !in validEndpoints }.forEach { cache.remove(it) }
    }

    fun remove(endpoint: String) {
        cache.remove(endpoint)
    }

    fun clearBlob() {
        writeLocal(blobName, "")
    }

    fun saveAccount(verified: SessionAccount) {
        account = verified
        sessionChecked = true
        writeLocal(
            accountName,
            JSONObject()
                .put("authenticated", true)
                .put("userId", verified.userId)
                .put("legacyOwner", verified.legacyOwner)
                .toString(),
        )
    }

    fun persist(endpoint: String, fresh: JSONObject, cards: List<VaultCardInfo>) {
        if (fresh.str("blob").isEmpty()) cache.remove(endpoint)
        else cache.put(endpoint, fresh)
        val index = JSONArray()
        for (card in cards) {
            index.put(
                JSONObject()
                    .put("id", card.id)
                    .put("kind", card.kind)
                    .put("name", card.name)
                    .put("icon", card.icon),
            )
        }
        cache.put("cards", index)
        val body = cache.toString()
        // The server has already accepted this version. A cache failure cannot undo it.
        try {
            writeLocal(blobName, body)
        } catch (_: Exception) {
            runCatching { writeLocal(blobName, "") }
        }
    }

    fun deviceKey(doc: JSONObject): String {
        val fingerprint =
            if (doc.str("blob").isNotEmpty()) JSONObject(doc.str("blob")).str("dk") else ""
        val names = keyNames
        val (source, key) = matchingVaultDeviceKey(fingerprint, names, readLocal) ?: return ""
        val target = names.first()
        if (source != target) {
            writeLocal("$target.device.$fingerprint", key)
            if (readLocal(target).isEmpty()) writeLocal(target, key)
        }
        return key
    }

    fun stageDeviceKey(fingerprint: String, value: String) {
        writeLocal("$keyName.device.$fingerprint", value)
    }

    fun promoteDeviceKey(value: String) {
        if (readLocal(keyName).isEmpty()) writeLocal(keyName, value)
    }

    fun saveDeviceKey(fingerprint: String, value: String) {
        stageDeviceKey(fingerprint, value)
        promoteDeviceKey(value)
    }

    fun clearPendingDeviceKey() {
        writeLocal("$keyName.pending", "")
    }
}
