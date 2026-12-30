package ru.shreklabs.universe

import android.app.Application
import android.content.Context
import android.os.SystemClock
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import ru.shreklabs.universe.data.*
import ru.shreklabs.universe.ui.theme.Palette
import ru.shreklabs.universe.vault.VaultModel

class ConnectionDraft(connection: Connection) {
    var server by mutableStateOf(connection.server)
    var error by mutableStateOf("")
    var email by mutableStateOf("")
    var code by mutableStateOf("")
    var challenge by mutableStateOf("")
    var busy by mutableStateOf(false)
    var resendAfter = 0L
}

class UniverseModel(application: Application) : AndroidViewModel(application) {
    private val preferences = application.getSharedPreferences("settings", Context.MODE_PRIVATE)
    val secure = SecureStorage(application)
    val api = Api()
    private val savedServer = restoreServer(application, secure, BuildConfig.DEFAULT_SERVER)
    var connection by mutableStateOf(Connection(savedServer, savedAccessToken(savedServer)))
        private set

    var state by mutableStateOf(FoldState(secure, connection, api))
        private set

    var content by mutableStateOf(Content())
        private set
    var contentReady by mutableStateOf(false)
        private set
    private var readyContent by mutableStateOf<Map<Page, Content>>(emptyMap())
    var contentError by mutableStateOf("")
        private set
    var connectionVersion by mutableIntStateOf(0)
        private set
    private var sessionRejected by mutableStateOf(false)
    val canConnect: Boolean
        get() = !sessionRejected && (connection.token.isNotEmpty() || (BuildConfig.DEBUG && connection.local))

    private var contentJob: Job? = null
    private var contentSnapshot: ContentSnapshot? = null
    private var stateJob: Job? = null

    var page by
        mutableStateOf(
            Page.entries.firstOrNull { it.name == preferences.getString("page", "General") }
                ?: Page.General,
        )
        private set

    var target by mutableStateOf<SearchHit?>(null)
    var revealVersion by mutableIntStateOf(0)
    var search by mutableStateOf<List<SearchHit>>(emptyList())
        private set
    var connectionDraft: ConnectionDraft? = null
    var vault by mutableStateOf(vaultModel(connection))
        private set

    init {
        for (server in secure.savedSessionServers() - connection.server) {
            secure.write("vault-blob.$server", "")
        }
        application.assets.open("palette.json").bufferedReader().use {
            Palette.load(org.json.JSONObject(it.readText()))
        }
    }

    private fun vaultModel(value: Connection) = VaultModel(
        secure, api, value, viewModelScope, previousProductionServers(getApplication(), value.server),
    ) {
        rejectSession(value)
    }

    private fun rejectSession(value: Connection) {
        if (connection == value && value.token.isNotEmpty()) configure(value.server, "", rejected = true)
    }

    fun navigate(next: Page) {
        if (page != next) vault.lock()
        page = next
        preferences.edit().putString("page", next.name).apply()
        target = null
    }

    fun pageContent(page: Page): Content? = readyContent[page] ?: content.takeIf { contentReady }

    fun setFolds(changes: Map<String, Boolean>) {
        if (changes["secrets"] == false) vault.lock()
        state.set(changes)
        sync()
    }

    fun sync() {
        if (!canConnect || stateJob?.isActive == true) return
        val activeState = state
        val activeConnection = connection
        stateJob = viewModelScope.launch {
            try {
                val context = getApplication<Application>()
                if (activeState.hasLegacyState(context)) {
                    val legacyOwner =
                        if (activeConnection.token.isEmpty()) BuildConfig.DEBUG && activeConnection.local
                        else try {
                            api.sessionAccount(activeConnection).legacyOwner
                        } catch (error: ApiException) {
                            if (error.requiresLogin) throw error
                            false
                        } catch (error: java.io.IOException) {
                            false
                        }
                    if (state !== activeState) return@launch
                    activeState.migrate(context, legacyOwner)
                }
                do {
                    activeState.sync()
                } while (activeState.status == "Сохраняю…")
            } catch (error: ApiException) {
                if (state === activeState && error.requiresLogin) rejectSession(activeConnection)
            }
        }
    }

    fun refresh() {
        sync()
        if (!canConnect || contentJob?.isActive == true) return
        val active = connection
        val previous = contentSnapshot
        val firstPage = page
        contentJob = viewModelScope.launch {
            contentError = ""
            try {
                val snapshot = withContext(Dispatchers.Default) {
                    api.refreshContent(active, previous, firstPage) { page, loaded ->
                        withContext(Dispatchers.Main.immediate) {
                            if (connection == active) readyContent = readyContent + (page to loaded)
                        }
                    }
                }
                if (connection != active) return@launch
                if (snapshot.content !== previous?.content) {
                    val hits = withContext(Dispatchers.Default) { snapshot.content.searchIndex() }
                    if (connection != active) return@launch
                    content = snapshot.content
                    search = hits
                }
                contentSnapshot = snapshot
                contentReady = true
                readyContent = emptyMap()
            } catch (error: Exception) {
                if (error is CancellationException) throw error
                if (connection != active) return@launch
                if (error is ApiException && error.requiresLogin) {
                    rejectSession(active)
                    contentError = "Нужен вход"
                } else {
                    contentError = if (error is ApiException && error.status == 404)
                        "На сервере пока недоступен новый API"
                    else "Не удалось загрузить данные"
                }
            }
        }
    }

    fun reveal(hit: SearchHit) {
        navigate(hit.page)
        setFolds(hit.folds.filterNot { it.startsWith("docs.") }.associateWith { true })
        target = hit
        revealVersion++
    }

    fun configure(server: String, token: String) = configure(server, token, rejected = false)

    private fun configure(server: String, token: String, rejected: Boolean) {
        val url = validateServer(server, BuildConfig.DEBUG)
        require(token.none { it == '\r' || it == '\n' || it == ';' }) { "Некорректный пропуск" }
        require(token.isNotBlank() || BuildConfig.DEBUG || url == connection.server)
        val next = Connection(url, token.trim())
        sessionRejected = rejected
        if (next != connection) {
            val previousToken = savedAccessToken(url)
            val replacesCredential = previousToken != next.token
            val sameServer = url == connection.server
            contentJob?.cancel()
            contentJob = null
            contentSnapshot = null
            stateJob?.cancel()
            stateJob = null
            content = Content()
            contentReady = false
            readyContent = emptyMap()
            contentError = ""
            search = emptyList()
            target = null
            connectionVersion++
            state.close(clear = sameServer)
            vault.close(clear = sameServer)
            if (replacesCredential && !sameServer) {
                val previousScope = Connection(url, previousToken).storageScope
                secure.write("folds.$previousScope", "")
                secure.write("vault-blob.$previousScope", "")
            }
            secure.saveSession(url, next.token)
            preferences.edit().putString("server", url).apply()
            connection = next
            state = FoldState(secure, next, api)
            vault = vaultModel(next)
        }
        refresh()
    }

    fun savedAccessToken(server: String): String = runCatching {
        secure.sessionToken(validateServer(server, BuildConfig.DEBUG))
    }
        .getOrDefault("")

    fun login(draft: ConnectionDraft, verify: Boolean, done: () -> Unit = {}) {
        if (draft.busy) return
        if (!verify && draft.challenge.isNotEmpty() && SystemClock.elapsedRealtime() < draft.resendAfter) {
            draft.error = "Новый код можно запросить через минуту."
            return
        }
        draft.busy = true
        draft.error = ""
        viewModelScope.launch {
            try {
                val server = validateServer(draft.server, BuildConfig.DEBUG)
                val body = org.json.JSONObject()
                if (verify) {
                    body.put("challenge", draft.challenge).put("code", draft.code.trim())
                    val result = api.request(Connection(server), "POST", "/api/login/verify", body)
                    configure(server, result.getString("token"))
                    draft.code = ""
                    draft.challenge = ""
                    done()
                } else {
                    body.put("email", draft.email.trim())
                    val result = api.request(Connection(server), "POST", "/api/login/request", body)
                    draft.challenge = result.getString("challenge")
                    draft.resendAfter = SystemClock.elapsedRealtime() +
                        result.optLong("resendAfterSeconds", 60).coerceIn(0, 600) * 1_000
                    draft.code = ""
                    draft.error = "Если вход доступен для этой почты, придёт код. Проверь и папку «Спам». Код действует до 10 минут."
                }
            } catch (error: Exception) {
                if (error is CancellationException) throw error
                draft.error = error.message ?: "Нет связи с сервером"
            } finally {
                draft.busy = false
            }
        }
    }

    fun logout(draft: ConnectionDraft, all: Boolean) {
        if (draft.busy) return
        draft.busy = true
        draft.error = ""
        viewModelScope.launch {
            try {
                val current = connection
                configure(current.server, "")
                draft.challenge = ""
                draft.code = ""
                try {
                    api.request(current, "POST", if (all) "/api/login/logout-all" else "/api/login/logout", org.json.JSONObject())
                    draft.error = "Выход выполнен"
                } catch (error: Exception) {
                    if (error is CancellationException) throw error
                    draft.error = if (error is ApiException && error.status == 401 && !all)
                        "Выход выполнен"
                    else "Выход на этом устройстве выполнен. Отзыв сессии на сервере не подтверждён."
                }
            } catch (error: Exception) {
                if (error is CancellationException) throw error
                draft.error = error.message ?: "Нет связи с сервером"
            } finally {
                draft.busy = false
            }
        }
    }

    override fun onCleared() {
        vault.lock()
    }
}
