package ru.shreklabs.universe.ui

import android.net.Uri
import androidx.compose.runtime.*
import java.text.DateFormat
import java.util.Date
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import org.json.JSONObject
import ru.shreklabs.universe.data.ApiException
import ru.shreklabs.universe.data.objects
import ru.shreklabs.universe.ui.theme.Palette

private const val connectionsPath = "/api/v1/oauth/connections"
private const val allowlistPath = "/api/v1/admin/allowlist"

@Composable
internal fun AccountSettings(close: () -> Unit) {
    val model = LocalUniverse.current
    val connection = model.connection
    var session by remember { mutableStateOf<JSONObject?>(null) }
    var failure by remember { mutableStateOf(false) }
    var reload by remember { mutableIntStateOf(0) }
    LaunchedEffect(connection, reload) {
        failure = false
        try {
            session = model.api.request(connection, "GET", "/api/login/session")
            if (session?.optBoolean("authenticated") != true) model.refresh()
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            failure = true
        }
    }
    AppDialog("Настройки аккаунта", close, secure = true) {
        val account = session
        when {
            failure -> {
                Paragraph("Не удалось загрузить настройки аккаунта")
                SmallButton("Повторить", { reload++ }, Palette.focus)
            }
            account == null -> Paragraph("Загружаю настройки…")
            !account.optBoolean("authenticated") -> Paragraph("Нужен вход по почте")
            else -> {
                Paragraph(account.optString("email"))
                if (account.optString("userId").isNotEmpty()) {
                    AccessList(admin = false, canInvite = false)
                }
                if (account.optBoolean("admin")) {
                    AccessList(admin = true, canInvite = account.optBoolean("canInvite"))
                }
            }
        }
    }
}

private fun localDate(epochSeconds: Long): String =
    DateFormat.getDateTimeInstance().format(Date(epochSeconds * 1000))

@Composable
private fun AccessList(admin: Boolean, canInvite: Boolean) {
    val model = LocalUniverse.current
    val api = model.api
    val connection = model.connection
    val path = if (admin) allowlistPath else connectionsPath
    val scope = rememberCoroutineScope()
    var rows by remember { mutableStateOf<List<JSONObject>>(emptyList()) }
    var reload by remember { mutableIntStateOf(0) }
    var loading by remember { mutableStateOf(true) }
    var updating by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf(false) }
    var message by remember { mutableStateOf("") }
    var email by remember { mutableStateOf("") }
    var confirm by remember { mutableStateOf("") }

    LaunchedEffect(connection, reload) {
        loading = true
        failed = false
        rows = emptyList()
        try {
            rows = api.requestArray(connection, path).objects()
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            failed = true
        } finally {
            loading = false
        }
    }

    fun update(success: String, action: suspend () -> Unit) {
        if (updating || loading) return
        updating = true
        confirm = ""
        message = ""
        scope.launch {
            try {
                action()
                message = success
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                message = when ((error as? ApiException)?.status) {
                    400 -> "Проверь адрес почты."
                    401 -> "Нужен вход по почте."
                    403 -> "Недостаточно прав."
                    409 -> "У этой почты уже есть доступ."
                    else -> "Операция не подтверждена. Проверь список перед повтором."
                }
            } finally {
                updating = false
                reload++
            }
        }
    }

    Label(if (admin) "Администрирование" else "Доступ Codex и ChatGPT", 17, Palette.bright)
    if (canInvite) {
        Input(email, { email = it.take(254) }, "Почта нового пользователя")
        SmallButton("Разрешить вход", {
            val address = email.trim()
            update("Вход разрешён. Передай ссылку на вход.") {
                api.request(connection, "POST", "/api/login/invite", JSONObject().put("email", address))
                if (email.trim() == address) email = ""
            }
        }, Palette.focus, enabled = email.isNotBlank() && !loading && !updating)
    }
    if (admin) Label("Белый список", 15)
    when {
        loading -> Paragraph("Загружаю…", 14, Palette.muted)
        failed -> {
            Paragraph("Не удалось загрузить список", 14, Palette.muted)
            SmallButton("Повторить загрузку", { reload++ }, Palette.focus)
        }
        rows.isEmpty() -> Paragraph(if (admin) "Белый список пуст." else "Нет активных подключений.", 14, Palette.muted)
    }
    for (item in rows) {
        if (admin) {
            val address = item.getString("email")
            val activated = item.isNull("expiresAt")
            Label(address)
            Paragraph(if (activated) "Доступ активирован" else "Приглашение до " + localDate(item.getLong("expiresAt")), 14, Palette.muted)
            if (confirm == address) {
                Paragraph("Закрыть доступ для $address и завершить все сеансы?")
                SmallButton("Отмена", { confirm = "" })
            }
            SmallButton(if (confirm == address) "Закрыть доступ" else "Удалить", {
                if (activated && confirm != address) confirm = address
                else update("Адрес удалён из белого списка.") {
                    api.request(connection, "DELETE", path, JSONObject().put("email", address))
                }
            }, Palette.focus, enabled = !updating)
        } else {
            val grant = item.getString("scope")
            val title = when (grant) {
                "read:travel" -> "ChatGPT · Чтение поездок"
                "read:universe" -> "ChatGPT · Чтение всех разделов"
                "manage:universe" -> "Все разделы Universe"
                else -> "Разбор документов"
            }
            Label(title)
            Paragraph(if (title == "Разбор документов") "До " + localDate(item.optLong("expiresAt")) else "До отключения", 14, Palette.muted)
            SmallButton("Отключить", {
                update("Доступ отключён.") {
                    api.request(connection, "DELETE", "/api/v1/agents/" + Uri.encode(item.getString("id")))
                }
            }, Palette.focus, enabled = !updating)
        }
    }
    if (!admin && rows.count { it.optString("scope") !in setOf("read:travel", "read:universe") } > 1) {
        SmallButton("Отключить все подключения Codex", {
            update("Все подключения Codex отключены.") { api.request(connection, "DELETE", connectionsPath) }
        }, Palette.focus, enabled = !updating)
    }
    Paragraph(if (updating) "Сохраняю…" else message, 14, Palette.muted)
}
