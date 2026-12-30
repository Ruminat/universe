package ru.shreklabs.universe.vault

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import org.json.JSONArray
import org.json.JSONObject
import ru.shreklabs.universe.data.arr
import ru.shreklabs.universe.data.deepCopy
import ru.shreklabs.universe.data.str

class SecretDraft(val initial: JSONObject, val initialGroup: String?, val base: JSONObject) {
    val name = mutableStateOf(initial.str("name"))
    val value = mutableStateOf(initial.str("value"))
    val fields = mutableStateOf(initial.arr("fields").map { it.deepCopy() })
    val group = mutableStateOf(initialGroup)
    val error = mutableStateOf("")
    var template by mutableStateOf(SecretTemplate.Custom)
        private set
    var removedField by mutableStateOf<Pair<Int, JSONObject>?>(null)
        private set

    fun useTemplate(next: SecretTemplate) {
        if (next == template) return
        val kept = fields.value.filter { it.str("value").isNotBlank() || it.str("name") !in template.labels }
        val existing = kept.map { it.str("name").trim().lowercase() }.toSet()
        fields.value = kept + next.labels.filter { it.lowercase() !in existing }.map { label ->
            newField(label, label in next.hidden)
        }
        template = next
    }

    fun addField() { fields.value = fields.value + newField("", false) }

    fun moveField(index: Int, shift: Int) {
        val moved = fields.value.toMutableList()
        val next = index + shift
        if (index !in moved.indices || next !in moved.indices) return
        moved.add(next, moved.removeAt(index))
        fields.value = moved
    }

    fun removeField(index: Int) {
        val next = fields.value.toMutableList()
        removedField = index to next.removeAt(index)
        fields.value = next
    }

    fun restoreField() {
        val (index, field) = removedField ?: return
        fields.value = fields.value.toMutableList().apply { add(index.coerceAtMost(size), field) }
        removedField = null
    }

    private fun newField(label: String, hidden: Boolean): JSONObject =
        JSONObject().put("id", java.util.UUID.randomUUID().toString())
            .put("name", label).put("value", "").put("hidden", hidden)
}

enum class SecretTemplate(
    val title: String,
    val mainLabel: String,
    val labels: List<String> = emptyList(),
    val hidden: Set<String> = emptySet(),
) {
    Card("Карта", "Номер карты", listOf("Срок действия", "CVC", "Секретное слово", "Банк", "Держатель"),
        setOf("CVC", "Секретное слово")),
    Passport("Паспорт", "Серия и номер", listOf("ФИО", "Дата рождения", "Кем выдан", "Код подразделения", "Дата выдачи")),
    International("Загранпаспорт", "Номер", listOf("Legal Name", "Дата рождения", "Кем выдан", "Дата выдачи", "Срок действия")),
    Account("Аккаунт", "Пароль", listOf("Логин", "Сайт", "Резервные коды"), setOf("Резервные коды")),
    Phone("Номер телефона", "Номер телефона"),
    Custom("Свои поля", "Значение"),
}

class GroupDraft(val base: JSONObject) {
    val data = mutableStateOf(base.deepCopy())
    val name = mutableStateOf("")
    val parent = mutableStateOf<String?>(null)
    val error = mutableStateOf("")
    val names = mutableStateOf<Map<String, String>>(emptyMap())
    var history by mutableStateOf<List<JSONObject>>(emptyList())
        private set

    fun change(block: (JSONArray) -> Unit) {
        val before = data.value
        val next = before.deepCopy()
        block(next.getJSONArray("items"))
        if (next.toString() == before.toString()) return
        history = history + before
        data.value = next
    }

    fun undo() {
        val previous = history.lastOrNull() ?: return
        history = history.dropLast(1)
        data.value = previous
        names.value = emptyMap()
    }
}
