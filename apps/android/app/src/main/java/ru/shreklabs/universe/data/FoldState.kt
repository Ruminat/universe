package ru.shreklabs.universe.data

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.json.JSONObject

private val foldKeyCharacters = Regex("[\\p{L}\\p{Nd}._: -]+")

private fun validFoldKey(key: String) = key.toByteArray(Charsets.UTF_8).size <= 200 && foldKeyCharacters.matches(key)

internal fun tripFoldKey(id: String): String {
    val legacy = "travel.$id"
    return if (validFoldKey(legacy)) legacy else "travel:${storageDigest(id)}"
}

private fun validFoldChanges(changes: Map<String, Boolean>): Map<String, Boolean> = buildMap {
    for ((key, value) in changes) {
        if (validFoldKey(key)) put(key, value)
        else if (key.startsWith("travel.")) {
            val normalized = tripFoldKey(key.removePrefix("travel."))
            if (normalized !in changes) put(normalized, value)
        }
    }
}

class PendingState {
    private var clock = 0L
    private val revisions = mutableMapOf<String, Long>()
    val values = mutableMapOf<String, Boolean>()

    fun record(changes: Map<String, Boolean>) {
        for ((key, value) in changes) {
            values[key] = value
            revisions[key] = ++clock
        }
    }

    fun snapshot(): Pair<Map<String, Boolean>, Map<String, Long>> =
        values.toMap() to revisions.toMap()

    fun acknowledge(sent: Map<String, Long>) {
        for ((key, rev) in sent) if (revisions[key] == rev) {
            revisions.remove(key)
            values.remove(key)
        }
    }
}

class FoldState(
    private val storage: SecureStorage,
    private val connection: Connection,
    private val api: Api,
) {
    private val key = "folds.${connection.storageScope}"
    val values = mutableStateMapOf<String, Boolean>()
    private val pending = PendingState()
    private val mutex = Mutex()
    private var active = true
    private var batchSize = 200
    var status by mutableStateOf("Загружаю состояние")
        private set

    var offline by mutableStateOf(false)
        private set

    init {
        val saved = runCatching { JSONObject(storage.read(key)) }.getOrDefault(JSONObject())
        restore(saved.obj("values"), saved.obj("pending"))
    }

    private fun legacyPreferences(context: Context) =
        (listOf(connection.server) + previousProductionServers(context, connection.server)).map { server ->
            context.getSharedPreferences("folds.${storageDigest(server)}", Context.MODE_PRIVATE)
        }

    fun hasLegacyState(context: Context): Boolean = legacyPreferences(context).any { it.all.isNotEmpty() }

    fun migrate(context: Context, belongsToSession: Boolean) {
        if (!active || !belongsToSession) return
        for (prefs in legacyPreferences(context)) {
            if (prefs.all.isEmpty()) continue
            fun legacy(name: String) = runCatching { JSONObject(prefs.getString(name, "{}")!!) }
                .getOrDefault(JSONObject())
            values.putAll(validFoldChanges(parse(legacy("values"))).filterKeys { it !in values })
            pending.record(validFoldChanges(parse(legacy("pending"))).filterKeys { it !in pending.values })
            values.putAll(pending.values)
            persist()
            check(prefs.edit().clear().commit())
        }
    }

    private fun restore(cached: JSONObject, queued: JSONObject) {
        values.putAll(validFoldChanges(parse(cached)))
        pending.record(validFoldChanges(parse(queued)))
        values.putAll(pending.values)
    }

    fun set(changes: Map<String, Boolean>) {
        if (!active) return
        val valid = validFoldChanges(changes)
        if (valid.isEmpty()) return
        values.putAll(valid)
        pending.record(valid)
        persist()
        status = "Сохраняю…"
    }

    fun open(id: String, default: Boolean = false) = values[id] ?: default

    private fun persist() {
        storage.write(key, JSONObject()
            .put("values", JSONObject(values.toMap()))
            .put("pending", JSONObject(pending.values)).toString())
    }

    fun close(clear: Boolean) {
        active = false
        values.clear()
        pending.acknowledge(pending.snapshot().second)
        if (clear) storage.write(key, "")
    }

    suspend fun sync(): Unit = mutex.withLock {
        if (!active) return@withLock
        val (queued, revisions) = pending.snapshot()
        val sent = queued.entries.take(batchSize).associate { it.toPair() }
        val sentRevisions = revisions.filterKeys { it in sent }
        try {
            val server =
                api.request(
                    connection,
                    if (sent.isEmpty()) "GET" else "PATCH",
                    "/api/state",
                    if (sent.isEmpty()) null else JSONObject(sent),
                )
            if (!active) return@withLock
            pending.acknowledge(sentRevisions)
            values.clear()
            values.putAll(parse(server))
            values.putAll(pending.values)
            persist()
            offline = false
            status = if (pending.values.isEmpty()) "Синхронизировано" else "Сохраняю…"
        } catch (error: Exception) {
            if (error is kotlinx.coroutines.CancellationException) throw error
            if (!active) return@withLock
            if (error is ApiException && error.requiresLogin) throw error
            if (error is ApiException && error.status in listOf(400, 413) && sent.isNotEmpty()) {
                if (sent.size > 1) batchSize = (sent.size + 1) / 2
                else {
                    pending.acknowledge(sentRevisions)
                    persist()
                }
                status = "Сохраняю…"
                return@withLock
            }
            offline = true
            status = "Нет связи · изменения сохранены на устройстве"
        }
    }

    private fun parse(json: JSONObject): Map<String, Boolean> =
        json
            .keys()
            .asSequence()
            .mapNotNull { k -> (json.opt(k) as? Boolean)?.let { k to it } }
            .toMap()
}
