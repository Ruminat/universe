package ru.shreklabs.universe.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.HorizontalDivider
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import org.json.JSONArray
import org.json.JSONObject
import ru.shreklabs.universe.data.Section
import ru.shreklabs.universe.data.arr
import ru.shreklabs.universe.data.objects
import ru.shreklabs.universe.data.str
import ru.shreklabs.universe.ui.theme.Palette
import ru.shreklabs.universe.vault.VaultTree
import ru.shreklabs.universe.vault.parseVaultPhone

@Composable
internal fun VaultNodes(
    items: JSONArray,
    parent: String?,
    onEdit: (JSONObject, String?) -> Unit,
    onDelete: (JSONObject) -> Unit,
    onAdd: (String) -> Unit,
) {
    val context = LocalContext.current
    items.objects().forEach { node ->
        key(node.str("id")) {
            if (node.has("items"))
                Fold(
                    Section(
                        "secrets.group.${node.str("id")}",
                        node.str("name"),
                        tone = "teal",
                        defaultOpen = true,
                        count = VaultTree.countSecrets(node.getJSONArray("items")),
                    ),
                    nested = true,
                    trailing = {
                        IconButton(
                            "plus",
                            "Добавить в ${node.str("name")}",
                            { onAdd(node.str("id")) },
                            small = true,
                        )
                    },
                ) {
                    if (node.getJSONArray("items").length() == 0) Meta("Пусто")
                    VaultNodes(node.getJSONArray("items"), node.str("id"), onEdit, onDelete, onAdd)
                }
            else {
                var visible by remember { mutableStateOf(false) }
                val value = node.str("value")
                val phone = remember(value, node.str("type")) {
                    if (node.str("type") == "phone") parseVaultPhone(value) else null
                }
                Column(Modifier.fillMaxWidth().padding(vertical = 6.dp)) {
                    Label(node.str("name"), 15, Palette.bright, FontWeight.Medium)
                    if (node.str("value").isNotEmpty()) Row(verticalAlignment = Alignment.CenterVertically) {
                        Label(
                            phone?.full ?: if (visible) value else "••••••••",
                            14,
                            modifier = Modifier.weight(1f),
                        )
                        if (phone == null) SmallButton(if (visible) "Скрыть" else "Показать", { visible = !visible })
                        IconButton(
                            "copy",
                            "Скопировать ${node.str("name")}",
                            { copy(context, phone?.full ?: value, true) },
                            small = true,
                        )
                    }
                    var details by remember { mutableStateOf(false) }
                    val fields = node.arr("fields")
                    val fieldCount = fields.size + if (phone == null) 0 else 2
                    if (fieldCount > 0) SmallButton(
                        if (details) "Скрыть поля" else "Поля ($fieldCount)", { details = !details },
                    )
                    if (details) {
                        if (phone != null) {
                            SecretField(JSONObject().put("name", "Без плюса").put("value", phone.digits))
                            SecretField(JSONObject().put("name", "Без кода").put("value", phone.national))
                        }
                        fields.forEach { field -> key(field.str("id")) { SecretField(field) } }
                    }
                    Row {
                        SmallButton("Изменить", { onEdit(node, parent) })
                        SmallButton("Удалить", { onDelete(node) })
                    }
                    HorizontalDivider(color = Palette.border)
                }
            }
        }
    }
}

@Composable
private fun SecretField(field: JSONObject) {
    val context = LocalContext.current
    var visible by remember { mutableStateOf(false) }
    val hidden = field.optBoolean("hidden")
    Row(verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Label(field.str("name"), 12, Palette.muted)
            Label(if (hidden && !visible) "••••••" else field.str("value"), 14)
        }
        if (hidden) SmallButton(if (visible) "Скрыть" else "Показать", { visible = !visible })
        IconButton(
            "copy", "Скопировать ${field.str("name")}",
            { copy(context, field.str("value"), true) }, small = true,
        )
    }
}
