@file:OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)

package ru.shreklabs.universe.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.SecureFlagPolicy
import ru.shreklabs.universe.BuildConfig
import ru.shreklabs.universe.ConnectionDraft
import ru.shreklabs.universe.R
import ru.shreklabs.universe.data.Connection
import ru.shreklabs.universe.data.searchHits
import ru.shreklabs.universe.data.validateServer
import ru.shreklabs.universe.ui.theme.Palette

@Composable
fun AppDialog(
    title: String,
    onClose: () -> Unit,
    secure: Boolean = false,
    content: @Composable ColumnScope.() -> Unit,
) {
    val model = LocalUniverse.current
    Dialog(
        onDismissRequest = onClose,
        properties =
            DialogProperties(
                usePlatformDefaultWidth = false,
                securePolicy =
                    if (secure) SecureFlagPolicy.SecureOn else SecureFlagPolicy.Inherit,
            ),
    ) {
        Column(
            Modifier.pointerInput(model.vault) {
                    awaitPointerEventScope {
                        while (true) {
                            awaitPointerEvent(PointerEventPass.Initial)
                            model.vault.activity()
                        }
                    }
                }
                .fillMaxWidth()
                .padding(16.dp)
                .heightIn(max = 700.dp)
                .imePadding()
                .background(Palette.panel, RoundedCornerShape(8.dp))
                .padding(16.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Label(title, 18, Palette.bright, FontWeight.Medium, Modifier.weight(1f))
                IconButton("close", "Закрыть", onClose)
            }
            Column(
                Modifier.verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(8.dp),
                content = content,
            )
        }
    }
}

@Composable
fun ConnectionDialog(close: () -> Unit) {
    val model = LocalUniverse.current
    var accountOpen by remember(model.connectionVersion) { mutableStateOf(false) }
    if (accountOpen) {
        key(model.connectionVersion) { AccountSettings { accountOpen = false } }
        return
    }
    val draft = remember {
        model.connectionDraft
            ?: ConnectionDraft(model.connection).also { model.connectionDraft = it }
    }
    fun dismiss() {
        model.connectionDraft = null
        close()
    }
    AppDialog("Подключение", ::dismiss, secure = true) {
        if (draft.busy) {
            Paragraph("Подключаюсь…", 14, Palette.muted)
        } else {
            Input(draft.server, {
                draft.server = it
                draft.challenge = ""
                draft.code = ""
            }, "Адрес сервера")
            Input(draft.email, {
                draft.email = it
                draft.challenge = ""
                draft.code = ""
            }, "Почта")
            SmallButton("Получить код", { model.login(draft, false) }, Palette.focus)
            if (draft.challenge.isNotEmpty()) {
                Input(
                    draft.code,
                    { draft.code = it.filter { digit -> digit in '0'..'9' }.take(6) },
                    "Код из письма",
                    digits = true,
                )
                SmallButton(
                    "Войти",
                    { model.login(draft, true, ::dismiss) },
                    Palette.focus,
                    enabled = draft.code.length == 6,
                )
            }
            if (model.connection.token.isNotEmpty()) {
                SmallButton("Настройки аккаунта", { accountOpen = true }, Palette.focus)
                SmallButton("Выйти", { model.logout(draft, false) }, Palette.focus)
                SmallButton("Выйти на всех устройствах", { model.logout(draft, true) }, Palette.focus)
            }
            if (
                BuildConfig.DEBUG &&
                    runCatching { Connection(validateServer(draft.server, true)).local }
                        .getOrDefault(false)
            ) {
                SmallButton(
                    "Подключиться без входа (локально)",
                    {
                        runCatching { model.configure(draft.server, "") }
                            .onSuccess { dismiss() }
                            .onFailure { draft.error = it.message.orEmpty() }
                    },
                    Palette.focus,
                )
            }
        }
        if (draft.error.isNotEmpty()) Paragraph(draft.error, 14, Palette.muted)
        if (
            !draft.busy && model.connection.token.isEmpty() && draft.challenge.isEmpty() &&
                !WindowInsets.isImeVisible
        ) {
            Image(
                painterResource(R.drawable.login_orbit),
                contentDescription = null,
                modifier = Modifier.align(Alignment.CenterHorizontally).height(72.dp),
            )
        }
    }
}

@Composable
internal fun SearchDialog(close: () -> Unit) {
    val model = LocalUniverse.current
    var query by remember { mutableStateOf("") }
    var visibleResults by remember(query, model.search) { mutableIntStateOf(40) }
    val results = remember(query, model.search) { searchHits(model.search, query) }
    AppDialog("Поиск", close) {
        Input(query, { query = it }, "Найти на всех страницах")
        if (!model.contentReady) {
            Label(
                if (model.canConnect) model.contentError.ifEmpty { "Загружаю данные…" }
                else "Нужен вход",
                14,
                Palette.muted,
            )
        } else if (query.isNotBlank() && results.isEmpty()) {
            Label("Ничего не нашлось", 14, Palette.muted)
        }
        if (results.isNotEmpty()) Label("Найдено: ${results.size}", 13, Palette.muted)
        results.take(visibleResults).forEach { hit ->
            Column(
                Modifier.fillMaxWidth()
                    .clickable {
                        model.reveal(hit)
                        close()
                    }
                    .padding(vertical = 8.dp),
            ) {
                Label("${hit.page.name} · ${hit.title}", 15, Palette.bright)
                Label(hit.detail, 13, Palette.muted, maxLines = 3)
            }
        }
        if (results.size > visibleResults) {
            SmallButton("Показать ещё", { visibleResults += 40 }, Palette.focus)
        }
    }
}
