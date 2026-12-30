package ru.shreklabs.universe.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.*
import androidx.compose.material3.HorizontalDivider
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.dp
import org.json.JSONObject
import ru.shreklabs.universe.data.*
import ru.shreklabs.universe.ui.theme.Palette

@Composable
fun WidgetBody(id: String, content: Content) {
    when (id) {
        "billing" -> Billing(content.billing)
        "files" -> Documents(content.docs)
        "politics" -> Politics(content.politics)
        "naming" -> Naming(content.naming)
        else -> MedicineWidget(id, content)
    }
}

@Composable
private fun Billing(data: JSONObject) {
    val context = LocalContext.current
    Column {
        if (data.str("note").isNotEmpty()) Meta(data.str("note"))
        val rows =
            data.arr("fields") +
                listOf(
                    JSONObject().put("label", "Одной строкой").put("value", data.str("oneLine")),
                    JSONObject().put("label", "По-русски").put("value", data.str("local")),
                )
        rows.filter { it.str("value").isNotEmpty() }.forEachIndexed { i, row ->
            Mark("billing.item.$i") {
                Column(Modifier.padding(vertical = 6.dp)) {
                    Label(row.str("label"), 14, Palette.tone("lightblue"))
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Label(
                            row.str("value"),
                            14,
                            Palette.tone("orange"),
                            modifier = Modifier.weight(1f, fill = false),
                        )
                        Box(
                            Modifier.width(36.dp).height(26.dp),
                            contentAlignment = Alignment.Center,
                        ) {
                            IconButton(
                                "copy",
                                "Скопировать: ${row.str("label")}",
                                { copy(context, row.str("value")) },
                                small = true,
                            )
                        }
                    }
                }
            }
        }
        if (data.str("source").isNotEmpty()) {
            Spacer(Modifier.height(12.dp))
            Link("Источник адреса", data.str("source"), 13)
        }
    }
}

private fun matchesDoc(node: JSONObject, query: String): Boolean =
    if (node.str("type") == "file") {
        listOf("title", "name", "gist", "date", "path").any {
            node.str(it).contains(query, ignoreCase = true)
        }
    } else node.arr("children").any { matchesDoc(it, query) }

private fun countDocs(node: JSONObject, query: String): Int =
    if (node.str("type") == "file") (if (matchesDoc(node, query)) 1 else 0)
    else node.arr("children").sumOf { countDocs(it, query) }

private fun docYears(node: JSONObject): String =
    listOf(node.str("from").take(4), node.str("to").take(4))
        .filter { it.isNotEmpty() }
        .distinct()
        .joinToString("–")

@Composable
private fun Documents(docs: JSONObject) {
    val model = LocalUniverse.current
    var query by remember { mutableStateOf("") }
    LaunchedEffect(model.revealVersion) {
        if (model.target?.folds?.firstOrNull() == "files") query = ""
    }
    Column {
        Row(
            Modifier.padding(top = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Box(Modifier.weight(1f)) { Input(query, { query = it }, "Поиск по документам") }
            if (query.isNotBlank())
                Label(
                    "найдено: ${docs.arr("tops").sumOf { countDocs(it, query.trim()) }}",
                    13,
                    Palette.muted,
                )
        }
        Spacer(Modifier.height(8.dp))
        val tops = docs.arr("tops").filter { query.isBlank() || matchesDoc(it, query.trim()) }
        if (tops.isEmpty()) Meta("Ничего не найдено")
        for (top in tops) {
            val section =
                Section(
                    "files.${top.str("name")}",
                    top.str("name"),
                    docYears(top),
                    "yellow",
                    count = top.optInt("count"),
                )
            Fold(section, nested = true, forceOpen = query.isNotBlank()) {
                DocNodes(top.arr("children"), query)
            }
        }
        if (docs.str("source").isNotEmpty()) Footnote("Источник: ${docs.str("source")}.")
    }
}

@Composable
private fun DocNodes(nodes: List<JSONObject>, query: String) {
    val model = LocalUniverse.current
    Column {
        for (node in nodes.filter { query.isBlank() || matchesDoc(it, query.trim()) }) key(
            node.str("key").ifEmpty { node.str("src") },
        ) {
            if (node.str("type") != "file") {
                val id = "docs.${node.str("key")}"
                var expanded by remember(id) { mutableStateOf(false) }
                LaunchedEffect(model.revealVersion) {
                    if (model.target?.folds?.contains(id) == true) expanded = true
                }
                val open = expanded || query.isNotBlank()
                Column(
                    Modifier.fillMaxWidth()
                        .semantics { stateDescription = if (open) "Развёрнуто" else "Свёрнуто" }
                        .clickable(
                            role = Role.Button,
                            enabled = query.isBlank(),
                            onClickLabel = if (open) "Свернуть папку" else "Развернуть папку",
                        ) {
                            expanded = !expanded
                        }
                        .heightIn(min = 36.dp)
                        .padding(horizontal = 4.dp, vertical = 3.dp),
                ) {
                    Row(
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Glyph(if (open) "down" else "right", 16, Palette.tone("yellow"))
                        Label(node.str("name"), 14, Palette.bright, modifier = Modifier.weight(1f))
                        Label(docYears(node), 12, Palette.tone("number"))
                    }
                    Label(
                        plural(node.optLong("count"), "файл", "файла", "файлов"),
                        12,
                        Palette.muted,
                        modifier = Modifier.padding(start = 24.dp),
                    )
                }
                if (open)
                    Box(
                        Modifier.padding(start = 8.dp)
                            .drawBorderLeft(Palette.border, 1f)
                            .padding(start = 11.dp),
                    ) {
                        DocNodes(node.arr("children"), query)
                    }
            } else
                Mark("doc.${node.str("src")}") {
                    var details by remember { mutableStateOf(false) }
                    LaunchedEffect(model.revealVersion) {
                        if (model.target?.target == "doc.${node.str("src")}") details = true
                    }
                    val tone =
                        when (node.str("kind")) {
                            "pdf" -> "red"
                            "image" -> "purple"
                            "sheet" -> "green"
                            "archive" -> "yellow"
                            "doc" -> "blue"
                            else -> "muted"
                        }
                    Row(
                        Modifier.combinedClickable(
                                onClick = { details = !details },
                                onLongClickLabel = "Подробности документа",
                                onLongClick = { details = !details },
                            )
                            .heightIn(min = 36.dp)
                            .padding(horizontal = 4.dp, vertical = 3.dp),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Glyph("file", 16, Palette.tone(tone), Modifier.padding(top = 3.dp))
                        Column(Modifier.weight(1f)) {
                            Row(
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Box(Modifier.weight(1f)) {
                                    if (node.str("url").isNotEmpty())
                                        Link(
                                            node.str("title"),
                                            node.str("url"),
                                            14,
                                            Palette.tone("lightblue"),
                                        )
                                    else Label(node.str("title"), 14, Palette.muted)
                                }
                                if (node.str("date").isNotEmpty())
                                    Label(date(node.str("date")), 12, Palette.tone("number"))
                            }
                            if (node.str("gist").isNotEmpty())
                                Label(
                                    node.str("gist"),
                                    12,
                                    Palette.muted,
                                    maxLines = if (details) Int.MAX_VALUE else 2,
                                )
                            if (details) {
                                Label(node.str("path"), 12, Palette.muted)
                                Label(
                                    "${number(node.optDouble("size") / 1024)} КБ",
                                    12,
                                    Palette.muted,
                                )
                                node.arr("sigs").forEachIndexed { index, sig ->
                                    if (sig.str("url").isNotEmpty())
                                        Link("Подпись ${index + 1}", sig.str("url"), 12)
                                    else Label("Есть электронная подпись", 12, Palette.muted)
                                }
                                node.strings("same").forEach { Label(it, 12, Palette.muted) }
                            }
                        }
                    }
                }
        }
    }
}

@Composable
private fun Naming(data: JSONObject) {
    Column {
        data.arr("rules").forEachIndexed { index, rule ->
            Mark("naming.$index") {
                Column {
                    if (index > 0) HorizontalDivider(color = Palette.border)
                    Row(
                        Modifier.padding(vertical = 7.dp),
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        Label(
                            (index + 1).toString(),
                            13,
                            Palette.muted,
                            modifier = Modifier.width(24.dp),
                        )
                        Column {
                            Label(rule.str("title"), color = Palette.bright)
                            Label(rule.str("text"))
                            rule.strings("ex").forEach { Badge(it, "orange") }
                        }
                    }
                }
            }
        }
        Fold(Section("naming.examples", "Было → стало", "для примера", "teal"), nested = true) {
            data.arr("examples").forEachIndexed { i, item ->
                Mark("naming.examples.$i") {
                    Column(Modifier.padding(vertical = 6.dp)) {
                        Label(item.str("bad"), 12, Palette.muted)
                        Label("→ ${item.str("good")}", 12, Palette.tone("green"))
                    }
                }
            }
        }
    }
}
