package ru.shreklabs.universe.ui

import androidx.compose.foundation.layout.*
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import org.json.JSONObject
import ru.shreklabs.universe.data.*
import ru.shreklabs.universe.ui.theme.*

@Composable
fun TripCard(section: Section, trip: JSONObject, today: String) {
    val from = trip.str("from")
    val isPast = today > lastDay(trip)
    val count = days(today, from)
    val badge =
        when {
            isPast -> ""
            today >= from -> "сейчас"
            count == 1L -> "завтра"
            else -> "через ${plural(count, "день", "дня", "дней") }"
        }
    Fold(
        section,
        dimmed = isPast,
        trailing = if (badge.isNotEmpty()) ({ Badge(badge, section.tone, today < from) }) else null,
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            val items = trip.arr("items").withIndex().sortedByDescending { it.value.str("date") }
            for ((i, item) in items) {
                Mark("${section.id}.$i") { TripItem(item) }
            }
        }
        if (trip.str("drive").isNotEmpty()) {
            Spacer(Modifier.height(12.dp))
            Link("Документы на Google Drive", trip.str("drive"), 13)
        }
    }
}

@Composable
private fun TripItem(item: JSONObject) {
    val kind = item.str("kind")
    val tone =
        when (kind) {
            "flight" -> "blue"
            "hotel" -> "purple"
            "event" -> "yellow"
            "other" -> "muted"
            else -> "teal"
        }
    Row(
        Modifier.fillMaxWidth()
            .drawBorderLeft(Palette.tone(tone))
            .padding(horizontal = 10.dp, vertical = 6.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Label(
            date(item.str("date"), false),
            12,
            Palette.muted,
            modifier = Modifier.width(52.dp).padding(top = 1.dp),
        )
        Glyph(kind, 16, Palette.tone(tone), Modifier.padding(top = 2.dp))
        Column(Modifier.weight(1f)) {
            when (kind) {
                "hotel",
                "event" -> {
                    PlaceText(listOf(item.str("name") to item.str("map")))
                    if (kind == "hotel")
                        Label(
                            "${plural(days(item.str("date"), item.str("to")), "ночь", "ночи", "ночей")}, до ${date(item.str("to"), false)}",
                            13,
                            Palette.tone("number"),
                        )
                    else if (item.str("time").isNotEmpty())
                        Label(item.str("time"), 13, Palette.tone("number"))
                    Subline(listOf(item.str("city"), item.str("note")))
                }
                "other" -> {
                    PlaceText(listOf(item.str("title") to item.str("map")))
                    Subline(listOf(item.str("note")))
                }
                else -> {
                    PlaceText(
                        listOf(
                            item.str("from") to routeMap(item, "from"),
                            " → " to "",
                            item.str("to") to routeMap(item, "to"),
                        ),
                    )
                    val dep = item.str("dep")
                    val arr = item.str("arr")
                    val arrivalDate =
                        item.str("arrDate").takeIf { it.isNotEmpty() && it != item.str("date") }
                    val timing =
                        when {
                            dep.isNotEmpty() && arr.isNotEmpty() -> "$dep → $arr"
                            dep.isNotEmpty() -> "в $dep"
                            arr.isNotEmpty() -> "прибытие $arr"
                            else -> ""
                        }
                    if (timing.isNotEmpty())
                        Label(
                            timing + (arrivalDate?.let { " (${date(it, false)})" } ?: ""),
                            13,
                            Palette.tone("number"),
                        )
                    Subline(listOf(item.str("carrier"), item.str("number"), item.str("note")))
                }
            }
            travelDocuments(item).forEach { Link(it.str("label"), it.str("url"), 13) }
        }
    }
}

@Composable
private fun Subline(values: List<String>) {
    val text = values.filter { it.isNotEmpty() }.joinToString(" · ")
    if (text.isNotEmpty())
        Text(
            text,
            color = Palette.muted,
            style =
                textStyle(13)
                    .copy(
                        lineHeight =
                            androidx.compose.ui.unit.TextUnit(
                                18f,
                                androidx.compose.ui.unit.TextUnitType.Sp,
                            ),
                    ),
        )
}

@Composable
private fun PlaceText(pieces: List<Pair<String, String>>) {
    val open = externalLinkOpener()
    val text = buildAnnotatedString {
        for ((title, url) in pieces) {
            if (url.isNotEmpty())
                withLink(
                    LinkAnnotation.Url(
                        url,
                        TextLinkStyles(
                            SpanStyle(
                                color = Palette.text,
                                textDecoration = TextDecoration.Underline,
                            ),
                        ),
                        linkInteractionListener = { open(url) },
                    ),
                ) {
                    append(title)
                }
            else
                withStyle(SpanStyle(color = if (title == " → ") Palette.muted else Palette.text)) {
                    append(title)
                }
        }
    }
    Text(
        text,
        style =
            textStyle()
                .copy(
                    lineHeight =
                        androidx.compose.ui.unit.TextUnit(
                            20f,
                            androidx.compose.ui.unit.TextUnitType.Sp,
                        ),
                ),
    )
}
