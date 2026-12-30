package ru.shreklabs.universe.vault

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import ru.shreklabs.universe.data.Api
import ru.shreklabs.universe.data.Connection
import ru.shreklabs.universe.data.objects
import ru.shreklabs.universe.data.str

data class VaultCardInfo(val id: String, val kind: String, val name: String, val icon: String = "lock") {
    init {
        require(kind == "pin" || kind == "device")
        require((id == "secrets" && kind == "pin") || id.matches(Regex("[a-fA-F0-9]{32}")))
    }

    val endpoint get() = if (id == "secrets") "/api/vault" else "/api/v1/cards/$kind/$id"

    companion object {
        fun draft() = VaultCardInfo(java.util.UUID.randomUUID().toString().replace("-", ""), "pin", "Секреты")
        fun from(row: JSONObject) = VaultCardInfo(
            row.getString("id"), row.getString("kind"), row.str("name"),
            row.str("icon").takeIf { it in setOf("key", "star", "card", "folder") } ?: "lock",
        )
    }
}

internal fun vaultReadPath(doc: JSONObject, endpoint: String = "/api/vault"): String {
    val rev = doc.optLong("rev")
    return if (rev > 0 && doc.str("blob").isNotEmpty()) "$endpoint?since=$rev" else endpoint
}

// A confirmation is valid only for the exact copy sent with this request.
internal fun vaultReply(cached: JSONObject, reply: JSONObject): JSONObject {
    val rev = reply.getLong("rev")
    if (reply.optBoolean("unchanged")) {
        require(rev > 0 && rev == cached.optLong("rev") && cached.str("blob").isNotEmpty())
        return cached
    }
    val blob = reply.getString("blob")
    require(rev >= 0 && (rev == 0L) == blob.isEmpty())
    return JSONObject().put("rev", rev).put("blob", blob)
}

internal sealed class VaultConflictResolution {
    class Rebased(
        val doc: JSONObject,
        val data: JSONObject,
        val conflict: Boolean,
        val message: String,
    ) : VaultConflictResolution()

    class NeedsUnlock(
        val doc: JSONObject?,
        val data: JSONObject?,
        val message: String,
    ) : VaultConflictResolution()
}

internal fun resolveVaultConflict(
    cached: JSONObject,
    errorDoc: JSONObject,
    session: VaultSession,
    base: JSONObject,
    draft: JSONObject,
): VaultConflictResolution {
    var latest: JSONObject? = null
    var latestData: JSONObject? = null
    return try {
        val nextDoc = vaultReply(cached, errorDoc)
        latest = nextDoc
        val fresh = VaultCipher.reopen(nextDoc.str("blob"), session)
        latestData = fresh
        val rebased = VaultTree.merge(base, draft, fresh)
        val hasConflict = rebased.conflicts.isNotEmpty()
        val message =
            if (hasConflict)
                "На сервере изменены те же данные: ${rebased.conflicts.joinToString()}. Черновик сохранён в этом окне."
            else
                "Загружена свежая версия. Черновик сохранён; нажми «Сохранить» ещё раз."
        VaultConflictResolution.Rebased(nextDoc, fresh, hasConflict, message)
    } catch (failure: Exception) {
        if (failure is CancellationException) throw failure
        VaultConflictResolution.NeedsUnlock(
            latest,
            latestData,
            "На другом устройстве сменили пин или ключ. Черновик остаётся в окне; для загрузки сервера нужно открыть сейф заново.",
        )
    }
}

internal class VaultCreated(val session: VaultSession, val plain: JSONObject, val saved: JSONObject)

internal class VaultSync(private val api: Api, private val connection: Connection) {
    suspend fun listCards(): Pair<List<VaultCardInfo>, Boolean> {
        var fileMode = false
        val listed =
            api.requestArray(connection, "/api/v1/cards") {
                fileMode = it.getHeaderField("X-Universe-Vault-File") == "1"
            }.objects()
                .filter { it.str("kind") in listOf("pin", "device") }
                .map(VaultCardInfo::from)
        return listed to fileMode
    }

    suspend fun fetch(endpoint: String, cached: JSONObject): JSONObject {
        val reply = api.request(connection, "GET", vaultReadPath(cached, endpoint))
        return vaultReply(cached, reply)
    }

    suspend fun delete(endpoint: String, revision: Long) {
        api.request(connection, "DELETE", endpoint, JSONObject().put("rev", revision))
    }

    suspend fun open(blob: String, pin: String, key: String, deviceOnly: Boolean): Pair<VaultSession, JSONObject> =
        withContext(Dispatchers.Default) {
            if (deviceOnly) VaultCipher.openDevice(blob, key)
            else VaultCipher.open(blob, pin, key)
        }

    suspend fun create(
        endpoint: String,
        revision: Long,
        pin: String,
        separateKey: Boolean,
        store: VaultStore,
        isCurrent: () -> Boolean,
    ): VaultCreated? {
        val key = VaultCipher.newDevice()
        val next = withContext(Dispatchers.Default) { VaultCipher.create(pin, key) }
        var handedOff = false
        try {
            if (!isCurrent()) return null
            val plain = JSONObject().put("items", JSONArray())
            val blob = withContext(Dispatchers.Default) { VaultCipher.seal(next, plain) }
            if (!isCurrent()) return null
            // Concurrent creations must retain each recovery key, including a lost PUT response.
            store.stageDeviceKey(next.device, key)
            val reply =
                api.request(
                    connection,
                    "PUT",
                    endpoint + "?pinRev=0" + if (separateKey) "&separateKey=1" else "",
                    JSONObject().put("rev", revision).put("blob", blob),
                )
            // Persist the recovery key even if the screen closed while the server accepted creation.
            store.promoteDeviceKey(key)
            val saved = JSONObject().put("rev", reply.getLong("rev")).put("blob", blob)
            store.clearPendingDeviceKey()
            if (!isCurrent()) return null
            handedOff = true
            return VaultCreated(next, plain, saved)
        } finally {
            if (!handedOff) next.destroy()
        }
    }

    suspend fun put(
        endpoint: String,
        revision: Long,
        data: JSONObject,
        session: VaultSession,
        separatePin: Boolean,
        isCurrent: () -> Boolean,
    ): JSONObject? {
        val copy =
            VaultSession(
                session.key.copyOf(),
                session.salt,
                session.iter,
                session.device,
                session.pinLength,
            )
        try {
            val blob = withContext(Dispatchers.Default) { VaultCipher.seal(copy, data) }
            if (!isCurrent()) return null
            val reply =
                api.request(
                    connection,
                    "PUT",
                    endpoint + if (separatePin) "?separatePin=1" else "",
                    JSONObject().put("rev", revision).put("blob", blob),
                )
            if (!isCurrent()) return null
            return JSONObject().put("rev", reply.getLong("rev")).put("blob", blob)
        } finally {
            copy.destroy()
        }
    }
}
