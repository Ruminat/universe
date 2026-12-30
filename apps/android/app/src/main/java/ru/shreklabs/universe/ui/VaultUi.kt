package ru.shreklabs.universe.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import java.util.UUID
import org.json.JSONObject
import ru.shreklabs.universe.data.deepCopy
import ru.shreklabs.universe.ui.theme.Palette
import ru.shreklabs.universe.vault.GroupDraft
import ru.shreklabs.universe.vault.SecretDraft
import ru.shreklabs.universe.vault.VaultTree

@Composable
fun VaultCard() {
    val model = LocalUniverse.current
    val vault = model.vault
    var pin by remember(vault) { mutableStateOf("") }
    var repeat by remember(vault) { mutableStateOf("") }
    var imported by remember(vault) { mutableStateOf("") }
    var editing by vault.editing
    var groupEditor by vault.groupEditing
    var repin by remember(vault) { mutableStateOf(false) }
    var deleting by remember(vault) { mutableStateOf<JSONObject?>(null) }
    var deleteCard by remember(vault.selected) { mutableStateOf(false) }
    var reloadConfirm by remember(vault) { mutableStateOf(false) }
    val open = vault.data != null || model.state.open("secrets")
    LaunchedEffect(vault, open) {
        if (open) vault.start()
    }
    SideEffect {
        vault.sensitiveInput = imported.isNotEmpty() || pin.isNotEmpty() || repeat.isNotEmpty()
    }
    DisposableEffect(vault) { onDispose { vault.sensitiveInput = false } }
    LaunchedEffect(vault.phase, vault.selected) {
        pin = ""
        repeat = ""
        imported = ""
        if (vault.data == null) {
            editing = null
            groupEditor = null
            deleteCard = false
            repin = false
            deleting = null
        }
    }
    val tone = Palette.tone(if (vault.data == null) "red" else "teal")
    Column(
        Modifier.fillMaxWidth()
            .background(Palette.panel, RoundedCornerShape(8.dp))
            .border(1.dp, tone.copy(alpha = .45f), RoundedCornerShape(8.dp)),
    ) {
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Row(
                Modifier.weight(1f).clickable { model.setFolds(mapOf("secrets" to !open)) },
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Glyph(vault.selected.icon, 16, tone)
                Label(vault.selected.name.ifBlank { "Секреты" }, 17, tone, FontWeight.Medium, maxLines = 2)
            }
            if (vault.phase == "locked") {
                if (vault.selected.kind == "pin") Box(Modifier.width(80.dp)) {
                    Input(
                        pin,
                        {
                            pin = it
                            if (it.length == vault.pinLength) {
                                vault.unlock(it)
                                pin = ""
                            }
                        },
                        "Пин",
                        secret = true,
                        digits = vault.pinLength != null,
                    )
                }
                SmallButton(
                    "Открыть",
                    {
                        vault.unlock(pin)
                        pin = ""
                    },
                    Palette.text,
                    !vault.busy,
                )
            } else if (vault.data != null) {
                IconButton(
                    "plus",
                    "Добавить секрет",
                    {
                        val base = vault.data?.deepCopy() ?: return@IconButton
                        editing =
                            SecretDraft(
                                JSONObject().put("id", UUID.randomUUID().toString()),
                                null,
                                base,
                            )
                    },
                    tone,
                    true,
                )
                IconButton(
                    "folder",
                    "Группы",
                    { vault.data?.let { groupEditor = GroupDraft(it.deepCopy()) } },
                    tone,
                    true,
                )
                IconButton("lock", "Скрыть секреты", { vault.lock() }, tone, true)
            }
        }
        if (open)
            Column(
                Modifier.padding(start = 14.dp, end = 14.dp, bottom = 18.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                if (vault.cards.size > 1 || vault.cards.any { it.kind == "device" }) {
                    vault.cards.forEachIndexed { index, card ->
                        val title = card.name.ifBlank { "Сейф ${index + 1}" }
                        val kind = if (card.kind == "pin") "ПИН" else "Ключ устройства"
                        SmallButton(
                            "$title · $kind",
                            { vault.select(card) },
                            if (card == vault.selected) Palette.focus else Palette.muted,
                            !vault.busy && card != vault.selected,
                        )
                    }
                    if (vault.cards.none { it.kind == "pin" } && vault.phase != "setup")
                        SmallButton("Создать сейф с ПИН и отдельным ключом", { vault.select(null) }, enabled = !vault.busy)
                }
                when (vault.phase) {
                    "loading" -> Label("Загружаю…", 14, Palette.muted)
                    "error" -> SmallButton("Повторить", { vault.start() })
                    "setup" -> {
                        Paragraph("Создай пин из 4–12 цифр для нового сейфа", 14)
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
                        SmallButton(
                            "Создать сейф",
                            {
                                vault.create(pin)
                                pin = ""
                                repeat = ""
                            },
                            Palette.focus,
                            !vault.busy && pin.length >= 4 && pin == repeat,
                        )
                    }
                    "import" -> {
                        Paragraph(
                            "На этом устройстве нет ключа сейфа. Скопируй ключ или ссылку из настроек открытого сейфа на другом устройстве.",
                            14,
                        )
                        Input(
                            imported,
                            { imported = it },
                            "Ключ устройства или ссылка",
                            secret = true,
                        )
                        SmallButton(
                            "Сохранить ключ",
                            {
                                vault.importKey(imported)
                                imported = ""
                            },
                            Palette.focus,
                        )
                    }
                    "open" -> {
                        val data = vault.data
                        if (data != null) {
                            VaultNodes(
                                data.getJSONArray("items"),
                                null,
                                onEdit = { item, group ->
                                    editing = SecretDraft(item.deepCopy(), group, data.deepCopy())
                                },
                                onDelete = { deleting = it },
                                onAdd = { group ->
                                    editing =
                                        SecretDraft(
                                            JSONObject().put("id", UUID.randomUUID().toString()),
                                            group,
                                            data.deepCopy(),
                                        )
                                },
                            )
                            if (data.getJSONArray("items").length() == 0)
                                Meta("Пока пусто. Нажми «Добавить» в заголовке.")
                        }
                        Row {
                            SmallButton("Ключ устройства", { vault.showKey = true })
                            if (vault.selected.kind == "pin") SmallButton("Сменить пин", { repin = true })
                        }
                        SmallButton("Удалить сейф", { deleteCard = true }, Palette.tone("red"), !vault.busy)
                        Label(
                            "Секреты скроются через 5 минут без действий или через час после открытия.",
                            12,
                            Palette.muted,
                        )
                    }
                }
                if (vault.busy) Label("Подожди…", 13, Palette.muted)
                if (vault.message.isNotEmpty())
                    Label(
                        vault.message,
                        14,
                        if (vault.conflict || vault.phase != "open") Palette.tone("orange")
                        else Palette.muted,
                    )
                if (vault.needsUnlock)
                    SmallButton(
                        "Загрузить версию с сервера",
                        { reloadConfirm = true },
                        Palette.focus,
                    )
            }
    }
    if (vault.message.isNotEmpty() && !open && vault.phase == "locked")
        Label(vault.message, 13, Palette.tone("orange"))
    val data = vault.data
    if (vault.showKey) VaultDeviceKeyDialog { vault.showKey = false }
    if (editing != null && data != null)
        VaultSecretEditor(
            editing!!,
            data,
            { editing = null },
            { node, group, overwrite ->
                val base = editing?.base ?: return@VaultSecretEditor false
                val next = base.deepCopy()
                vault.data?.let {
                    VaultTree.includeGroup(
                        next.getJSONArray("items"),
                        group,
                        it.getJSONArray("items"),
                    )
                }
                VaultTree.update(next.getJSONArray("items"), group, node)
                vault.save(next, base = base, overwrite = overwrite)
            },
        )
    if (groupEditor != null && data != null) {
        val draft = groupEditor!!
        VaultGroupEditor(
            draft,
            { groupEditor = null },
            { next, overwrite ->
                vault.save(next, base = draft.base, overwrite = overwrite)
            },
        )
    }
    if (repin && data != null) VaultPinDialog({ repin = false }, { vault.changePin(it) })
    if (deleting != null && data != null)
        VaultDeleteSecretDialog(deleting!!, data) { deleting = null }
    if (deleteCard && data != null)
        VaultConfirmDialog(
            "Удалить «${vault.selected.name.ifBlank { "Секреты" }}»?",
            "Все записи этого сейфа будут удалены без возможности восстановления.",
            { deleteCard = false },
        ) {
            deleteCard = false
            vault.deleteCard()
        }
    if (reloadConfirm)
        VaultConfirmDialog(
            "Загрузить версию с сервера?",
            "Несохранённые изменения будут закрыты. Понадобится снова ввести пин.",
            { reloadConfirm = false },
        ) {
            reloadConfirm = false
            vault.lock()
            vault.start()
        }
}
