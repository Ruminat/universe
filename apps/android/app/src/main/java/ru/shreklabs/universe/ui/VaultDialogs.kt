package ru.shreklabs.universe.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.heightIn
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import org.json.JSONObject
import ru.shreklabs.universe.data.str
import ru.shreklabs.universe.ui.theme.Palette

@Composable
internal fun VaultDeviceKeyDialog(close: () -> Unit) {
    val model = LocalUniverse.current
    val vault = model.vault
    val context = LocalContext.current
    AppDialog("Ключ устройства", close, secure = true) {
        Paragraph(
            "Сохрани ключ отдельно от пина. Он нужен, чтобы открыть этот же сейф на другом устройстве.",
            14,
        )
        Input(vault.deviceKey(), {}, "Ключ устройства", secret = true)
        SmallButton(
            "Скопировать ключ",
            { copy(context, vault.deviceKey(), sensitive = true) },
            Palette.focus,
        )
        SmallButton(
            "Скопировать ссылку для веба",
            {
                copy(
                    context,
                    "${model.connection.server}/#vault-key=${vault.deviceKey()}",
                    sensitive = true,
                )
            },
        )
    }
}

@Composable
internal fun VaultPinDialog(close: () -> Unit, save: suspend (String) -> Boolean) {
    var pin by remember { mutableStateOf("") }
    var repeat by remember { mutableStateOf("") }
    var error by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val vault = LocalUniverse.current.vault
    AppDialog("Сменить пин", close, secure = true) {
        Paragraph("Новый пин — от 4 до 12 цифр", 14)
        Input(
            pin,
            { pin = it.filter(Char::isDigit).take(12) },
            "Новый пин",
            secret = true,
            digits = true,
        )
        Input(
            repeat,
            { repeat = it.filter(Char::isDigit).take(12) },
            "Повтори пин",
            secret = true,
            digits = true,
        )
        if (error.isNotEmpty()) Label(error, 14, Palette.tone("orange"))
        VaultRecovery(!busy && !vault.busy)
        SmallButton(
            "Сменить пин",
            {
                scope.launch {
                    busy = true
                    try {
                        if (save(pin)) close() else error = vault.message
                    } catch (e: Exception) {
                        error = e.message.orEmpty()
                    } finally {
                        busy = false
                    }
                }
            },
            Palette.focus,
            !busy && pin.length >= 4 && pin == repeat,
        )
    }
}

@Composable
internal fun VaultDeleteSecretDialog(item: JSONObject, data: JSONObject, close: () -> Unit) {
    val vault = LocalUniverse.current.vault
    val scope = rememberCoroutineScope()
    val displayed = remember(item) { data }
    var deletingNow by remember(item) { mutableStateOf(false) }
    var error by remember(item) { mutableStateOf("") }
    AppDialog("Удалить «${item.str("name")}»?", { if (!deletingNow) close() }, secure = true) {
        Paragraph("Это действие нельзя отменить.", 14)
        if (error.isNotEmpty()) Label(error, 14, Palette.tone("orange"))
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            SmallButton("Отмена", close, enabled = !deletingNow)
            SmallButton(
                "Удалить",
                {
                    deletingNow = true
                    scope.launch {
                        try {
                            if (vault.deleteSecret(item.str("id"), displayed)) close()
                            else error = vault.message
                        } finally {
                            deletingNow = false
                        }
                    }
                },
                Palette.tone("red"),
                enabled = !deletingNow,
            )
        }
    }
}

@Composable
internal fun VaultGroupSelector(
    selected: String?,
    choices: List<Pair<String, String>>,
    onSelect: (String?) -> Unit,
) {
    var expanded by remember { mutableStateOf(false) }
    Box {
        SmallButton(
            "Группа: ${choices.firstOrNull { it.first == selected }?.second ?: "Без группы"}",
            { expanded = true },
            Palette.tone("teal"),
        )
        DropdownMenu(expanded, { expanded = false }, modifier = Modifier.heightIn(max = 300.dp)) {
            DropdownMenuItem(
                text = { Label("Без группы", 14) },
                onClick = {
                    onSelect(null)
                    expanded = false
                },
            )
            choices.forEach { (id, name) ->
                DropdownMenuItem(
                    text = { Label(name, 14) },
                    onClick = {
                        onSelect(id)
                        expanded = false
                    },
                )
            }
        }
    }
}

@Composable
internal fun VaultRecovery(enabled: Boolean, overwrite: (() -> Unit)? = null) {
    val vault = LocalUniverse.current.vault
    var access by rememberSaveable { mutableStateOf(false) }
    if (vault.needsAccess)
        SmallButton("Обновить пропуск", { access = true }, Palette.focus, enabled)
    if (vault.conflict && !vault.needsUnlock && overwrite != null)
        SmallButton("Сохранить мой вариант", overwrite, Palette.focus, enabled)
    if (access) ConnectionDialog { access = false }
}

@Composable
internal fun VaultConfirmDialog(title: String, text: String, close: () -> Unit, confirm: () -> Unit) {
    AppDialog(title, close, secure = true) {
        Paragraph(text, 14)
        Row {
            SmallButton("Отмена", close)
            SmallButton("Подтвердить", confirm, Palette.focus)
        }
    }
}
