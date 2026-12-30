package ru.shreklabs.universe.ui

import androidx.compose.foundation.layout.*
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject
import ru.shreklabs.universe.data.*
import ru.shreklabs.universe.ui.theme.Palette
import ru.shreklabs.universe.ui.theme.textStyle

@Composable
fun Phrasebook(book: JSONObject) {
    val languages = book.arr("languages")
    if (languages.isEmpty()) {
        Paragraph("Разговорник пока пуст")
        return
    }
    val model = LocalUniverse.current
    val connection = model.connection
    val scope = rememberCoroutineScope()
    var saved by remember(connection) { mutableStateOf<LanguagePreference?>(null) }
    var pending by remember(connection) { mutableStateOf<LanguageChange?>(null) }
    var busy by remember(connection) { mutableStateOf(false) }
    var error by remember(connection) { mutableStateOf("") }

    suspend fun sync() {
        if (busy) return
        busy = true
        error = ""
        try {
            val change = pending
            if (change != null) {
                try {
                    model.api.setLanguagePreference(connection, change)
                } catch (e: ApiException) {
                    if (e.status != 409 && e.status != 400) throw e
                    error = "Выбор изменился. Выберите язык ещё раз."
                    model.refresh()
                }
                pending = null
            }
            saved = model.api.languagePreference(connection)
        } catch (e: Exception) {
            if (e is CancellationException) throw e
            if (e is ApiException && e.requiresLogin) model.refresh()
            error = if (pending != null) "Сохранение языка не подтверждено."
                else "Не удалось получить выбранный язык."
        } finally {
            busy = false
        }
    }

    val owner = LocalLifecycleOwner.current
    LaunchedEffect(connection, owner) {
        owner.lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
            while (true) {
                sync()
                delay(60_000)
            }
        }
    }
    val selected = pending?.id ?: saved?.id
    val language = if (selected == null) languages.first() else languages.find { it.str("id") == selected }
    val missing = saved != null && language == null
    LaunchedEffect(missing) { if (missing) model.refresh() }
    if (saved != null && language != null) {
        Chips(languages.map { it.str("id") to it.str("label") }, language.str("id"), "teal") { id ->
            val preference = saved
            if (preference != null && !busy && pending == null && id != preference.id) {
                pending = LanguageChange(id, preference.revision)
                scope.launch { sync() }
            }
        }
        if (busy && pending != null) Meta("Сохраняем выбор языка…")
        key(language.str("id")) { PhraseRows(book, language) }
    } else if (busy) Meta("Открываем разговорник…")
    if (error.isNotEmpty() || missing) {
        Paragraph(error.ifEmpty { "Не удалось согласовать книгу и выбранный язык." }, 14)
        SmallButton("Повторить", {
            model.refresh()
            scope.launch { sync() }
        }, Palette.focus)
    }
}

@Composable
private fun PhraseRows(book: JSONObject, language: JSONObject) {
    var query by remember { mutableStateOf("") }
    Input(query, { query = it }, "Найти слово, перевод или произношение")
    val rows = remember(book, language, query) { phraseResults(book, language, query) }
    if (rows.isEmpty()) {
        Paragraph(if (query.isBlank()) "Для этого языка пока нет фраз" else "Совпадений нет")
        return
    }
    val rtl = language.str("direction") == "rtl"
    for (category in book.arr("categories")) {
        val items = rows.filter { it.phrase.str("categoryId") == category.str("id") }
        if (items.isEmpty()) continue
        Label(category.str("title"), 16, Palette.bright, FontWeight.Medium, Modifier.padding(top = 12.dp))
        items.forEach { row -> key(row.phrase.str("id")) {
            var expanded by remember(query) { mutableStateOf(false) }
            val visible = if (expanded) row.shown + row.more else row.shown
            visible.forEach { variant ->
                Column(Modifier.padding(vertical = 6.dp)) {
                    Text(variant.str("text"), color = Palette.text,
                        style = textStyle(17).copy(textDirection = if (rtl) TextDirection.Rtl else TextDirection.Ltr))
                    Label(row.phrase.str("meaning"), 15, Palette.bright)
                    Label(variant.str("pronunciation"), 14, Palette.muted)
                    if (expanded) {
                        val register = when (variant.str("register")) {
                            "polite" -> "Вежливо"
                            "neutral" -> "Нейтрально"
                            "casual" -> "Разговорное"
                            else -> ""
                        }
                        Paragraph(listOf(register, variant.str("usageNote")).filter(String::isNotEmpty).joinToString(" · "), 14)
                    }
                }
            }
            val context = row.phrase.str("context")
            if (expanded) Paragraph(context, 14)
            if (row.more.isNotEmpty() || context.isNotEmpty() ||
                row.shown.any { it.str("register").isNotEmpty() || it.str("usageNote").isNotEmpty() })
                SmallButton(if (expanded) "Скрыть подробности" else "Подробнее", { expanded = !expanded })
            HorizontalDivider(color = Palette.border)
        } }
    }
}
