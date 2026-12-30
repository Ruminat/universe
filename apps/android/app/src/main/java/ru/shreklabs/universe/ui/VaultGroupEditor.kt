package ru.shreklabs.universe.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.HorizontalDivider
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import java.util.UUID
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import ru.shreklabs.universe.data.objects
import ru.shreklabs.universe.data.str
import ru.shreklabs.universe.ui.theme.Palette
import ru.shreklabs.universe.vault.GroupDraft
import ru.shreklabs.universe.vault.VaultTree

@Composable
internal fun VaultGroupEditor(
    state: GroupDraft,
    close: () -> Unit,
    save: suspend (JSONObject, Boolean) -> Boolean,
) {
    val initial = state.base
    val draft by state.data
    var name by state.name
    var parent by state.parent
    var busy by remember { mutableStateOf(false) }
    var error by state.error
    var overwriteConfirm by remember { mutableStateOf(false) }
    var discard by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val vault = LocalUniverse.current.vault
    fun dismiss() {
        if (
            draft.toString() != initial.toString() ||
                name.isNotBlank() ||
                parent != null ||
                state.names.value.isNotEmpty()
        )
            discard = true
        else close()
    }
    fun submit(overwrite: Boolean) {
        scope.launch {
            busy = true
            try {
                if (save(draft, overwrite)) close() else error = vault.message
            } finally {
                busy = false
            }
        }
    }
    AppDialog("Группы и порядок", ::dismiss, secure = true) {
        SmallButton("Отменить последнее", state::undo, enabled = state.history.isNotEmpty() && !busy)
        GroupRows(draft.getJSONArray("items"), draft.getJSONArray("items"), 0, state, state::change)
        Input(name, { name = it }, "Название новой группы")
        VaultGroupSelector(parent, VaultTree.groups(draft.getJSONArray("items")), { parent = it })
        SmallButton(
            "Создать группу",
            {
                state.change {
                    VaultTree.insert(
                        it,
                        parent,
                        JSONObject()
                            .put("id", UUID.randomUUID().toString())
                            .put("name", name.trim())
                            .put("items", JSONArray()),
                    )
                }
                name = ""
            },
            Palette.tone("teal"),
            name.isNotBlank(),
        )
        if (error.isNotEmpty()) Label(error, 14, Palette.tone("orange"))
        VaultRecovery(!busy && !vault.busy) { overwriteConfirm = true }
        SmallButton(
            "Сохранить порядок",
            { submit(false) },
            Palette.focus,
            !busy && !vault.busy && !vault.needsUnlock,
        )
    }
    if (overwriteConfirm)
        VaultConfirmDialog(
            "Заменить конфликтующие изменения?",
            "Имена, перемещения и порядок, изменённые одновременно здесь и на сервере, будут сохранены в твоём варианте. Значения секретов берутся из свежей версии.",
            { overwriteConfirm = false },
        ) {
            overwriteConfirm = false
            submit(true)
        }
    if (discard)
        VaultConfirmDialog(
            "Закрыть без сохранения?",
            "Изменения групп будут потеряны.",
            { discard = false },
            close,
        )
}

@Composable
private fun GroupRows(
    items: JSONArray,
    root: JSONArray,
    depth: Int,
    state: GroupDraft,
    mutate: ((JSONArray) -> Unit) -> Unit,
) {
    items.objects().forEachIndexed { index, node ->
        key(node.str("id")) {
            val id = node.str("id")
            val rename = state.names.value.containsKey(id)
            val title = state.names.value[id] ?: node.str("name")
            val isGroup = node.has("items")
            Column(Modifier.padding(start = (depth.coerceAtMost(4) * 10).dp)) {
                Label(node.str("name"), 14, if (isGroup) Palette.tone("teal") else Palette.text)
                Row {
                    SmallButton("Вверх", { mutate { reorder(it, id, -1) } }, enabled = index > 0)
                    SmallButton(
                        "Вниз",
                        { mutate { reorder(it, id, 1) } },
                        enabled = index < items.length() - 1,
                    )
                    if (isGroup)
                        SmallButton(
                            "Имя",
                            {
                                state.names.value =
                                    if (rename) state.names.value - id
                                    else state.names.value + (id to title)
                            },
                        )
                }
                if (rename) {
                    Input(
                        title,
                        { state.names.value = state.names.value + (id to it) },
                        "Название группы",
                    )
                    SmallButton(
                        "Применить",
                        {
                            mutate { VaultTree.find(it, id)?.put("name", title.trim()) }
                            state.names.value = state.names.value - id
                        },
                        enabled = title.isNotBlank(),
                    )
                }
                val excluded =
                    if (isGroup)
                        (VaultTree.groups(node.getJSONArray("items")).map { it.first } + id).toSet()
                    else emptySet()
                val currentParent = findParent(root, id)
                VaultGroupSelector(
                    currentParent,
                    VaultTree.groups(root).filter { it.first !in excluded },
                    { nextParent ->
                        mutate { tree ->
                            val detached = VaultTree.detach(tree, id)
                            if (detached != null) VaultTree.insert(tree, nextParent, detached)
                        }
                    },
                )
                if (isGroup) {
                    SmallButton(
                        "Убрать группу, сохранив содержимое",
                        { mutate { tree -> VaultTree.dissolveGroup(tree, id) } },
                    )
                    GroupRows(node.getJSONArray("items"), root, depth + 1, state, mutate)
                }
                HorizontalDivider(color = Palette.border)
            }
        }
    }
}

private fun findParent(items: JSONArray, id: String, parent: String? = null): String? {
    for (node in items.objects()) {
        if (node.str("id") == id) return parent
        if (node.has("items") && VaultTree.find(node.getJSONArray("items"), id) != null)
            return findParent(node.getJSONArray("items"), id, node.str("id"))
    }
    return null
}

private fun reorder(items: JSONArray, id: String, shift: Int): Boolean {
    for (i in 0 until items.length()) {
        val node = items.getJSONObject(i)
        if (node.str("id") == id) {
            val next = i + shift
            if (next in 0 until items.length()) {
                val other = items.get(next)
                items.put(next, node)
                items.put(i, other)
            }
            return true
        }
        if (node.has("items") && reorder(node.getJSONArray("items"), id, shift)) return true
    }
    return false
}
