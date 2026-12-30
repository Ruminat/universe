package ru.shreklabs.universe.vault

import android.os.SystemClock
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import ru.shreklabs.universe.data.Api
import ru.shreklabs.universe.data.ApiException
import ru.shreklabs.universe.data.Connection
import ru.shreklabs.universe.data.SecureStorage
import ru.shreklabs.universe.data.deepCopy
import ru.shreklabs.universe.data.requiresLogin
import ru.shreklabs.universe.data.str

class VaultModel internal constructor(
    readLocal: (String) -> String,
    writeLocal: (String, String) -> Unit,
    private val api: Api,
    private val connection: Connection,
    private val scope: CoroutineScope,
    private val now: () -> Long,
    previousServers: List<String> = emptyList(),
    private val loginRequired: () -> Unit = {},
) {
    constructor(
        storage: SecureStorage,
        api: Api,
        connection: Connection,
        scope: CoroutineScope,
        previousServers: List<String> = emptyList(),
        loginRequired: () -> Unit = {},
    ) : this(storage::read, storage::write, api, connection, scope, SystemClock::elapsedRealtime, previousServers, loginRequired)

    private val store = VaultStore(readLocal, writeLocal, connection, previousServers)
    private val sync = VaultSync(api, connection)
    var cards by mutableStateOf(store.cachedCards())
        private set
    var selected by mutableStateOf(cards.firstOrNull() ?: VaultCardInfo("secrets", "pin", "Секреты"))
        private set
    private var doc = store.docFor(selected.endpoint)
    private var draft = false
    private var fileVault = false
    private var session: VaultSession? = null
    private var generation = 0
    private var active = true
    private var openedAt = 0L
    private var activeAt = 0L

    var data by mutableStateOf<JSONObject?>(null)
        private set

    var phase by mutableStateOf("loading")
        private set

    var busy by mutableStateOf(false)
        private set

    var message by mutableStateOf("")
        private set

    var showKey by mutableStateOf(false)
    var sensitiveInput by mutableStateOf(false)
    var conflict by mutableStateOf(false)
        private set

    var needsUnlock by mutableStateOf(false)
        private set

    var needsAccess by mutableStateOf(false)
        private set

    val editing = mutableStateOf<SecretDraft?>(null)
    val groupEditing = mutableStateOf<GroupDraft?>(null)

    fun close(clear: Boolean) {
        active = false
        lock()
        doc = JSONObject()
        if (clear) store.clearBlob()
    }

    val pinLength: Int?
        get() = runCatching {
            JSONObject(doc.str("blob")).optInt("pl").takeIf { it > 0 }
        }
            .getOrNull()

    fun deviceKey(): String = if (active) store.deviceKey(doc) else ""

    private suspend fun verifyAccount(ticket: Int) {
        if (!store.sessionChecked && connection.token.isNotEmpty()) {
            val verified = api.sessionAccount(connection)
            if (ticket != generation) throw CancellationException()
            store.saveAccount(verified)
        }
    }

    private suspend fun fetchVault(ticket: Int): JSONObject {
        verifyAccount(ticket)
        return sync.fetch(selected.endpoint, doc)
    }

    private fun remember(fresh: JSONObject) {
        if (doc === fresh) return
        doc = fresh
        store.persist(selected.endpoint, fresh, cards)
    }

    private fun idlePhase(): String {
        if (doc.str("blob").isEmpty()) return if (draft) "setup" else "error"
        val key = deviceKey()
        return if (
            VaultCipher.validDevice(key) &&
                VaultCipher.fingerprint(key) == JSONObject(doc.str("blob")).str("dk")
        )
            "locked"
        else "import"
    }

    fun start() {
        if (!active || busy || data != null) return
        perform { ticket ->
            verifyAccount(ticket)
            val (listed, fileMode) = sync.listCards()
            if (ticket != generation) return@perform
            fileVault = fileMode
            cards = listed
            store.prune(listed.map { it.endpoint }.toSet())
            val preferred = listed.firstOrNull { it.id != "secrets" }
            val current = listed.find { it.id == selected.id && (it.id != "secrets" || preferred == null) }
            loadCard(current ?: preferred ?: listed.firstOrNull(), ticket)
        }
    }

    fun select(card: VaultCardInfo?) {
        if (!active || busy || (card != null && card !in cards)) return
        if (card == null && cards.any { it.kind == "pin" }) return
        lock()
        perform { ticket -> loadCard(card, ticket) }
    }

    private suspend fun loadCard(card: VaultCardInfo?, ticket: Int) {
        selected = card ?: if (fileVault) VaultCardInfo("secrets", "pin", "Секреты") else VaultCardInfo.draft()
        draft = card == null
        doc = store.docFor(selected.endpoint)
        phase = "loading"
        store.persist(selected.endpoint, doc, cards)
        if (!draft) {
            val fresh = fetchVault(ticket)
            if (ticket != generation) return
            remember(fresh)
        }
        phase = idlePhase()
    }

    fun deleteCard() {
        if (!active || busy || data == null || selected !in cards) return
        perform { ticket ->
            sync.delete(selected.endpoint, doc.getLong("rev"))
            if (ticket != generation) return@perform
            store.remove(selected.endpoint)
            cards = cards - selected
            doc = JSONObject()
            store.persist(selected.endpoint, doc, cards)
            lock()
            start()
        }
    }

    fun importKey(raw: String) {
        if (!active) return
        try {
            val value = raw.trim().substringAfter("#vault-key=")
            require(VaultCipher.validDevice(value)) { "Это не похоже на ключ устройства" }
            val fingerprint = VaultCipher.fingerprint(value)
            require(fingerprint == JSONObject(doc.str("blob")).str("dk")) {
                "Это ключ другого сейфа"
            }
            store.saveDeviceKey(fingerprint, value)
            phase = "locked"
            message = "Ключ сохранён на этом устройстве"
        } catch (error: Exception) {
            message = error.message.orEmpty()
        }
    }

    fun unlock(pin: String) {
        if (busy) return
        perform { ticket ->
            val fresh =
                try {
                    fetchVault(ticket)
                } catch (error: java.io.IOException) {
                    if (doc.str("blob").isEmpty() || (!store.sessionChecked && connection.token.isNotEmpty())) throw error
                    doc
                }
            if (ticket != generation) return@perform
            remember(fresh)
            if (idlePhase() != "locked") {
                phase = idlePhase()
                return@perform
            }
            val (next, plain) = sync.open(fresh.str("blob"), pin, deviceKey(), selected.kind == "device")
            if (ticket != generation) {
                next.destroy()
                return@perform
            }
            session?.destroy()
            session = next
            data = plain
            phase = "open"
            openedAt = now()
            activeAt = openedAt
            conflict = false
            needsUnlock = false
        }
    }

    fun create(pin: String) {
        if (busy || !draft) return
        perform { ticket ->
            val latest = fetchVault(ticket)
            if (ticket != generation) return@perform
            if (latest.str("blob").isNotEmpty() || latest.optLong("rev") != doc.optLong("rev")) {
                remember(latest)
                phase = idlePhase()
                message = "Сейф изменился на сервере. Проверь его перед созданием нового."
                return@perform
            }
            val created =
                sync.create(
                    selected.endpoint,
                    latest.getLong("rev"),
                    pin,
                    cards.isNotEmpty(),
                    store,
                ) { ticket == generation } ?: return@perform
            draft = false
            cards = cards + selected
            remember(created.saved)
            session = created.session
            data = created.plain
            phase = "open"
            showKey = true
            openedAt = now()
            activeAt = openedAt
        }
    }

    suspend fun save(
        nextData: JSONObject,
        replacement: VaultSession? = null,
        base: JSONObject? = data,
        overwrite: Boolean = false,
    ): Boolean {
        val current = replacement ?: session ?: return false
        if (busy || needsUnlock || (replacement != null && selected.kind != "pin")) return false
        val merged =
            if (base != null && data != null) VaultTree.merge(base, nextData, data!!, overwrite)
            else VaultMerge(nextData.deepCopy(), emptyList())
        if (merged.conflicts.isNotEmpty() && !overwrite) {
            conflict = true
            message =
                "На сервере изменены те же данные: ${merged.conflicts.joinToString()}. Черновик сохранён в этом окне."
            return false
        }
        busy = true
        val ticket = generation
        val revision = doc.getLong("rev")
        val originalSession = session
        needsAccess = false
        try {
            val saved =
                sync.put(
                    selected.endpoint,
                    revision,
                    merged.data,
                    current,
                    replacement != null,
                ) { ticket == generation } ?: return false
            remember(saved)
            if (replacement != null) {
                session?.destroy()
                session = replacement
            }
            data = merged.data.deepCopy()
            conflict = false
            message = "Сохранено"
            return true
        } catch (error: Exception) {
            if (error is CancellationException) throw error
            if (ticket == generation) {
                needsAccess = error is ApiException && error.requiresLogin
                if (needsAccess) loginRequired()
                if (error is ApiException && error.status == 409 && originalSession != null) {
                    // Keep the current ciphertext even when the PIN changed or the vault was deleted.
                    when (
                        val resolved =
                            resolveVaultConflict(doc, error.document, originalSession, base ?: nextData, nextData)
                    ) {
                        is VaultConflictResolution.Rebased -> {
                            remember(resolved.doc)
                            data = resolved.data
                            conflict = resolved.conflict
                            message = resolved.message
                        }
                        is VaultConflictResolution.NeedsUnlock -> {
                            resolved.doc?.let(::remember)
                            resolved.data?.let { data = it }
                            conflict = true
                            needsUnlock = true
                            message = resolved.message
                        }
                    }
                } else message = error.message ?: "Не удалось сохранить"
            }
            return false
        } finally {
            if (ticket == generation) busy = false
        }
    }

    suspend fun deleteSecret(id: String, displayed: JSONObject): Boolean {
        if (busy || data !== displayed) {
            message = "Сейф изменился. Проверь запись и повтори удаление."
            return false
        }
        val next = displayed.deepCopy()
        if (VaultTree.detach(next.getJSONArray("items"), id) == null) {
            message = "Запись уже удалена."
            return false
        }
        return save(next, base = displayed)
    }

    suspend fun changePin(pin: String): Boolean {
        if (selected.kind != "pin") return false
        val plain = data ?: return false
        val ticket = generation
        val key = deviceKey()
        val next = withContext(Dispatchers.Default) { VaultCipher.create(pin, key) }
        if (ticket != generation) {
            next.destroy()
            return false
        }
        var saved = false
        return try {
            save(plain, next, base = plain).also { saved = it }
        } finally {
            if (!saved) next.destroy()
        }
    }

    fun lock() {
        generation++
        session?.destroy()
        session = null
        data = null
        editing.value = null
        groupEditing.value = null
        showKey = false
        sensitiveInput = false
        busy = false
        conflict = false
        needsUnlock = false
        needsAccess = false
        phase = runCatching { idlePhase() }.getOrDefault("error")
        message = ""
    }

    fun activity() {
        checkExpiry()
        activeAt = now()
    }

    fun checkExpiry() {
        if (data != null && (now() - activeAt >= 300_000 || now() - openedAt >= 3_600_000)) {
            lock()
            message = "Секреты скрыты. Введи пин снова"
        }
    }

    private fun perform(action: suspend (Int) -> Unit) {
        if (!active) return
        busy = true
        message = ""
        val ticket = generation
        scope.launch {
            try {
                action(ticket)
            } catch (error: Exception) {
                if (error is CancellationException) throw error
                if (ticket == generation) {
                    if (error is ApiException && error.requiresLogin) loginRequired()
                    message = error.message ?: "Не удалось открыть сейф"
                    if (phase == "loading")
                        phase = if (doc.str("blob").isNotEmpty()) idlePhase() else "error"
                }
            } finally {
                if (ticket == generation) busy = false
            }
        }
    }
}
