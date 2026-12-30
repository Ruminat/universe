package ru.shreklabs.universe.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import ru.shreklabs.universe.data.arr
import ru.shreklabs.universe.data.deepCopy
import ru.shreklabs.universe.data.str
import ru.shreklabs.universe.ui.theme.Palette
import ru.shreklabs.universe.vault.SecretDraft
import ru.shreklabs.universe.vault.SecretTemplate
import ru.shreklabs.universe.vault.VaultTree
import ru.shreklabs.universe.vault.parseVaultPhone

@Composable
internal fun VaultSecretEditor(
    draft: SecretDraft,
    data: JSONObject,
    close: () -> Unit,
    save: suspend (JSONObject, String?, Boolean) -> Boolean,
) {
    val initial = draft.initial
    val initialGroup = draft.initialGroup
    var name by draft.name
    var value by draft.value
    var fields by draft.fields
    var group by draft.group
    var busy by remember { mutableStateOf(false) }
    var error by draft.error
    var overwriteConfirm by remember { mutableStateOf(false) }
    var discard by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val vault = LocalUniverse.current.vault
    val filled = fields.filter { it.str("value").isNotBlank() }
    val isPhone = initial.str("type") == "phone" || draft.template == SecretTemplate.Phone
    val phone = remember(value, isPhone) { if (isPhone) parseVaultPhone(value) else null }
    val valid = name.isNotBlank() &&
        (if (isPhone) phone != null else value.isNotBlank() || filled.isNotEmpty()) &&
        filled.all { it.str("name").isNotBlank() }
    val dirty =
        name != initial.str("name") ||
            value != initial.str("value") ||
            group != initialGroup ||
            filled.joinToString() != initial.arr("fields").filter { it.str("value").isNotBlank() }.joinToString()
    fun dismiss() {
        if (dirty) discard = true else close()
    }
    fun submit(overwrite: Boolean) {
        scope.launch {
            busy = true
            try {
                val node = initial.deepCopy().put("name", name.trim())
                    .put("value", phone?.full ?: value.trimEnd('\r', '\n'))
                if (isPhone) node.put("type", "phone")
                if (filled.isEmpty()) node.remove("fields")
                else node.put("fields", JSONArray(filled.map { field ->
                    field.deepCopy().put("name", field.str("name").trim())
                        .put("value", field.str("value").trimEnd('\r', '\n'))
                }))
                if (save(node, group, overwrite)) close()
                else error = vault.message.ifEmpty { "Не удалось сохранить" }
            } catch (e: Exception) {
                error = e.message.orEmpty()
            } finally {
                busy = false
            }
        }
    }
    AppDialog(
        if (initial.has("name")) "Изменить секрет" else "Новый секрет",
        ::dismiss,
        secure = true,
    ) {
        if (!initial.has("name")) {
            var choosing by remember { mutableStateOf(false) }
            Box {
                SmallButton("Шаблон: ${draft.template.title}", { choosing = true })
                DropdownMenu(choosing, { choosing = false }) {
                    SecretTemplate.entries.forEach { template ->
                        DropdownMenuItem(text = { Label(template.title, 14) }, onClick = {
                            draft.useTemplate(template)
                            choosing = false
                        })
                    }
                }
            }
        }
        Input(name, { name = it }, "Название")
        Input(
            value, { value = it }, if (isPhone) "Номер телефона" else draft.template.mainLabel,
            secret = !isPhone, singleLine = isPhone,
        )
        if (isPhone && value.isNotBlank() && phone == null)
            Meta("Введи полный номер с + и кодом страны")
        VaultGroupSelector(group, VaultTree.groups(data.getJSONArray("items")), { group = it })
        fields.forEachIndexed { index, field ->
            key(field.str("id")) {
                fun update(k: String, v: Any) {
                    fields = fields.mapIndexed { i, f ->
                        if (i == index) f.deepCopy().put(k, v) else f
                    }
                }
                Input(field.str("name"), { update("name", it) }, "Название поля")
                Input(
                    field.str("value"),
                    { update("value", it) },
                    "Значение поля",
                    secret = field.optBoolean("hidden"),
                )
                Row {
                    SmallButton(
                        if (field.optBoolean("hidden")) "Скрытое поле" else "Открытое поле",
                        { update("hidden", !field.optBoolean("hidden")) },
                    )
                    SmallButton(
                        "Убрать поле",
                        { draft.removeField(index) },
                    )
                }
                if (fields.size > 1) Row {
                    SmallButton("Вверх", { draft.moveField(index, -1) }, enabled = index > 0)
                    SmallButton("Вниз", { draft.moveField(index, 1) }, enabled = index < fields.lastIndex)
                }
            }
        }
        SmallButton("Добавить поле", draft::addField)
        draft.removedField?.let { (_, removed) ->
            SmallButton("Вернуть поле «${removed.str("name").ifBlank { "Без названия" }}»", draft::restoreField)
        }
        if (error.isNotEmpty()) Label(error, 14, Palette.tone("orange"))
        VaultRecovery(
            !busy && !vault.busy && valid,
        ) {
            overwriteConfirm = true
        }
        SmallButton(
            "Сохранить",
            { submit(false) },
            Palette.focus,
            !busy &&
                !vault.busy &&
                !vault.needsUnlock &&
                valid,
        )
    }
    if (overwriteConfirm)
        VaultConfirmDialog(
            "Заменить конфликтующие изменения?",
            "Поля, которые изменили одновременно здесь и на сервере, будут сохранены в твоём варианте. Черновик останется открыт при новом конфликте.",
            { overwriteConfirm = false },
        ) {
            overwriteConfirm = false
            submit(true)
        }
    if (discard)
        VaultConfirmDialog(
            "Закрыть без сохранения?",
            "Изменения этого секрета будут потеряны.",
            { discard = false },
            close,
        )
}
