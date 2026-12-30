package ru.shreklabs.universe.ui

import androidx.compose.foundation.layout.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import ru.shreklabs.universe.data.*
import ru.shreklabs.universe.ui.theme.Palette

@Composable
fun CatalogCard(section: Section) {
    val context = LocalContext.current
    val entry = requireNotNull(section.record)
    val specs = entry.arr("specs")
    Fold(section, trailing = {
        IconButton("copy", "Скопировать все характеристики — ${section.title}", {
            val rows = specs.joinToString("\n") { "- ${it.str("label")}: ${it.str("value")}" }
            copy(context, "${section.title}\n\n$rows")
        })
    }) {
        specs.forEachIndexed { index, spec ->
            Mark("${section.id}.spec.$index") {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f).padding(vertical = 4.dp)) {
                        Label(spec.str("label"), 14, Palette.muted)
                        Label(spec.str("value"))
                    }
                    IconButton("copy", "Скопировать — ${spec.str("label")}", { copy(context, spec.str("value")) })
                }
            }
        }
        if (entry.str("note").isNotEmpty()) Footnote(entry.str("note"))
        val source = entry.obj("source")
        if (source.str("url").isNotEmpty()) Link(source.str("label"), source.str("url"), 14)
    }
}
