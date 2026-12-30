package ru.shreklabs.universe.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlin.math.sqrt
import org.json.JSONObject
import ru.shreklabs.universe.data.*
import ru.shreklabs.universe.ui.theme.*

@Composable
fun MarkedBulletList(id: String, items: List<String>) {
    items.forEachIndexed { i, item -> Mark("$id.$i") { BulletList(listOf(item)) } }
}

@Composable
fun MedicineWidget(id: String, content: Content) {
    val data = content.medicine
    when (id) {
        "med.kidney" -> Kidney(data.obj("kidney"))
        "med.labs" -> Labs(content)
        "med.gi" -> Gi(data.obj("gi"))
        "med.allergy" -> Allergy(data.obj("allergy"))
        "med.meds" -> Meds(data.obj("meds"), data.obj("recentCare"))
        "med.thirst" -> Thirst(data.obj("thirst"))
        "med.teeth" ->
            Column {
                data.arr("teeth").sortedByDescending { it.str("date") }.forEachIndexed { i, item ->
                    Mark("med.teeth.$i") {
                        Row(
                            Modifier.padding(vertical = 5.dp),
                            horizontalArrangement = Arrangement.spacedBy(12.dp),
                        ) {
                            Label(
                                date(item.str("date")),
                                13,
                                Palette.tone("number"),
                                modifier = Modifier.width(130.dp),
                            )
                            Column {
                                Label(item.str("what"))
                                Label(item.str("how"), 14, Palette.muted)
                            }
                        }
                    }
                }
            }
        "med.insurance" -> Insurance(data.obj("insurance"))
        "med.history" -> Timeline(data)
        "med.files" ->
            Column {
                Meta(
                    "Оригиналы недавних обследований — на Google Drive. Ниже — архивный список из прежней папки medicine.",
                )
                data.arr("newDriveDocuments").sortedByDescending { it.str("date") }.forEachIndexed { index, doc ->
                    Mark("med.files.document.$index") {
                        Column(Modifier.padding(vertical = 5.dp)) {
                            if (doc.str("date").isNotEmpty())
                                Label(date(doc.str("date")), 12, Palette.tone("number"))
                            Link(doc.str("name"), doc.str("url"), 14)
                        }
                    }
                }
                Spacer(Modifier.height(10.dp))
                Label("Архивные записи", 15, Palette.bright, FontWeight.Medium)
                data.arr("files").forEach { folder ->
                    Fold(
                        Section(
                            "med.files.${folder.str("id")}",
                            folder.str("folder"),
                            count = folder.strings("items").size,
                        ),
                        nested = true,
                    ) {
                        MarkedBulletList("med.files.${folder.str("id")}", folder.strings("items"))
                    }
                }
                Footnote("Всего ${data.arr("files").sumOf { it.strings("items").size }} позиций")
            }
    }
}

@Composable
fun Countdown(iso: String) {
    val n = countdownDays(iso)
    Badge(
        if (n < 0) "срок закончился" else plural(n, "день", "дня", "дней"),
        if (n < 0) "red" else if (n <= 30) "orange" else "teal",
    )
}

@Composable
private fun Gi(data: JSONObject) {
    Column {
        data.arr("diagnoses").forEachIndexed { i, item ->
            Mark("med.gi.diagnosis.$i") {
                Row(
                    Modifier.padding(vertical = 4.dp),
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Label(
                        item.str("code").ifEmpty { "—" },
                        13,
                        Palette.tone("yellow"),
                        modifier = Modifier.width(56.dp),
                    )
                    Label(item.str("text"), modifier = Modifier.weight(1f))
                }
            }
        }
        Mark("med.gi.complaints") { Paragraph(data.str("complaints"), color = Palette.muted) }
        Fold(
            Section(
                "med.gi.stool",
                "Копрограмма",
                "хуже стало: ${data.arr("stool").count { it.optBoolean("bad") }}",
                "yellow",
            ),
            nested = true,
        ) {
            Row(Modifier.fillMaxWidth()) {
                Spacer(Modifier.weight(1f))
                data.strings("stoolDates").forEach {
                    Label(date(it), 12, Palette.muted, modifier = Modifier.width(84.dp))
                }
            }
            data.arr("stool").forEachIndexed { i, row ->
                Mark("med.gi.stool.$i") {
                    Column {
                        HorizontalDivider(color = Palette.border)
                        Row(
                            Modifier.padding(vertical = 4.dp),
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            Label(row.str("name"), 14, modifier = Modifier.weight(1f))
                            Label(row.str("a"), 14, modifier = Modifier.width(76.dp))
                            Label(
                                row.str("b"),
                                14,
                                if (row.optBoolean("bad")) Palette.tone("orange") else Palette.text,
                                modifier = Modifier.width(76.dp),
                            )
                        }
                    }
                }
            }
        }
        Mark("med.gi.diet") { Paragraph(data.str("diet"), 14, Palette.muted) }
    }
}

@Composable
private fun Meds(data: JSONObject, care: JSONObject) {
    Column {
        Meta(date(care.str("date")) + " · " + care.str("doctor"))
        Paragraph(care.str("prescription"))
        Label("Дальнейшие действия", 13, Palette.bright)
        MarkedBulletList("med.meds.followup", care.strings("followup"))
        Spacer(Modifier.height(12.dp))
        Meta("Прежние рекомендации · " + date(data.str("date")) + " · " + data.str("doctor"))
        data.arr("items").forEachIndexed { index, item ->
            Mark("med.meds.item.$index") {
                Column(
                    Modifier.fillMaxWidth()
                        .padding(bottom = 4.dp)
                        .drawBorderLeft(
                            if (item.optBoolean("ongoing")) Palette.tone("green")
                            else Palette.border,
                        )
                        .padding(start = 12.dp, top = 7.dp, bottom = 7.dp),
                ) {
                    Label(item.str("name"), color = Palette.bright)
                    Label(item.str("dose"), 14)
                    Label(
                        "${if (item.optBoolean("ongoing")) "постоянно" else "курс"} · ${item.str("duration")}",
                        13,
                        if (item.optBoolean("ongoing")) Palette.tone("green") else Palette.muted,
                    )
                }
            }
        }
        Fold(
            Section(
                "med.meds.risks",
                "Факторы риска",
                tone = "orange",
                count = data.strings("risks").size,
            ),
            nested = true,
        ) {
            MarkedBulletList("med.meds.risks", data.strings("risks"))
        }
        Fold(
            Section("med.meds.lifestyle", "Рекомендации", "Питание, вода, движение", "green"),
            nested = true,
        ) {
            MarkedBulletList("med.meds.lifestyle", data.strings("lifestyle"))
        }
    }
}

@Composable
private fun Insurance(data: JSONObject) {
    val current = data.obj("current")
    Column {
        Label("ДМС ${current.str("company")}", color = Palette.bright, weight = FontWeight.Medium)
        Label(
            "${date(current.str("from"))} — ${date(current.str("to"))} · ${current.str("city")} · через ${current.str("via")}",
            14,
            Palette.muted,
        )
        if (current.str("to").isNotEmpty()) Countdown(current.str("to"))
        Spacer(Modifier.height(10.dp))
        current.arr("phones").forEachIndexed { index, phone ->
            Mark("med.insurance.phone.$index") {
                Column {
                    Label(phone.str("label"), color = Palette.muted)
                    Link(phone.str("value"), "tel:${phone.str("value").replace(Regex("[^\\d+]"), "")}")
                }
            }
        }
        Spacer(Modifier.height(10.dp))
        MarkedBulletList("med.insurance.cover", current.strings("covers"))
        Mark("med.insurance.accident") { Paragraph(current.str("accident"), 14) }
        Footnote(data.str("previous"))
    }
}

@Composable
private fun Allergy(data: JSONObject) {
    val model = LocalUniverse.current
    var group by remember { mutableStateOf("") }
    LaunchedEffect(model.revealVersion) {
        if (model.target?.folds?.contains("med.allergy") == true) group = ""
    }
    val items = data.arr("items")
    val max = items.maxOfOrNull { it.getDouble("value") }?.coerceAtLeast(1.0) ?: 1.0
    Column {
        Meta(
            "${data.str("test")}, ${date(data.str("date"))} · положительных ${data.str("positiveCount")} · общий IgE ${data.str("ige")} kU/L",
        )
        Chips(
            listOf("" to "Все") + items.map { it.str("group") }.distinct().map { it to it },
            group,
            "purple",
            { group = it },
        )
        for (item in items.filter { group.isEmpty() || it.str("group") == group }) Mark(
            "allergy.${item.str("name")}",
        ) {
            val value = item.getDouble("value")
            val tone =
                if (value >= 15) "red"
                else if (value >= 5) "orange" else if (value >= 1) "yellow" else "green"
            Row(
                Modifier.padding(vertical = 3.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Text(
                    androidx.compose.ui.text.buildAnnotatedString {
                        append(item.str("name"))
                        append(" ")
                        pushStyle(
                            androidx.compose.ui.text.SpanStyle(
                                color = Palette.muted,
                                fontSize = 11.sp,
                            ),
                        )
                        append(item.str("molecule"))
                        pop()
                    },
                    Modifier.width(120.dp),
                    color = Palette.text,
                    style = textStyle(),
                    maxLines = 1,
                    overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis,
                )
                Box(
                    Modifier.weight(1f)
                        .height(8.dp)
                        .background(Palette.color("hover"), RoundedCornerShape(4.dp)),
                ) {
                    Box(
                        Modifier.fillMaxWidth((value / max).toFloat().coerceAtLeast(.02f))
                            .fillMaxHeight()
                            .background(Palette.tone(tone), RoundedCornerShape(4.dp)),
                    )
                }
                Box(Modifier.width(44.dp), contentAlignment = Alignment.CenterEnd) {
                    Label(number(value), 13, Palette.tone(tone))
                }
            }
        }
        FlowRow(
            Modifier.padding(top = 8.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            Label("kUA/L ·", 12, Palette.muted)
            for ((text, tone) in
                listOf(
                    "≥ 15 очень высокий" to "red",
                    "5–15 высокий" to "orange",
                    "1–5 средний" to "yellow",
                    "0,3–1 низкий" to "green",
                )) Label(text, 12, Palette.tone(tone))
        }
        Spacer(Modifier.height(12.dp))
        MarkedBulletList("med.allergy.note", data.strings("notes"))
    }
}

@Composable
private fun Thirst(data: JSONObject) {
    var selected by remember { mutableStateOf("") }
    Column {
        Mark("med.thirst.summary") { Paragraph(data.str("summary")) }
        data.arr("days").sortedByDescending { it.str("date") }.forEach { day ->
            Row(
                Modifier.padding(top = 6.dp, bottom = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Label(
                    date(day.str("date")),
                    13,
                    Palette.tone("number"),
                    modifier = Modifier.weight(1f),
                )
                Label("${number(day.getDouble("total") / 1000)} л", 14, Palette.bright)
                Label("  ночью ${day.str("night")} мл", 11, Palette.muted)
            }
            val entries = day.getJSONArray("entries")
            Canvas(
                Modifier.fillMaxWidth()
                    .height(36.dp)
                    .background(Palette.color("hover"), RoundedCornerShape(4.dp))
                    .semantics { contentDescription = "Дневник питья за ${date(day.str("date"))}" }
                    .clickable(role = Role.Button, onClickLabel = "Открыть записи") {
                        selected =
                            (0 until entries.length()).joinToString("\n") {
                                val e = entries.getJSONArray(it)
                                "${e.getString(0)} — ${e.getInt(1)} мл"
                            }
                    },
            ) {
                drawRect(
                    Palette.bg.copy(alpha = .7f),
                    Offset(size.width * .75f, 0f),
                    Size(size.width * .25f, size.height),
                )
                for (i in 0 until entries.length()) {
                    val e = entries.getJSONArray(i)
                    val time = e.getString(0).split(':').map(String::toInt)
                    val x = ((time[0] * 60 + time[1] - 360 + 1440) % 1440) / 1440f * size.width
                    drawCircle(
                        Palette.tone("teal").copy(alpha = .55f),
                        11.dp.toPx() * sqrt(e.getDouble(1) / 400).toFloat(),
                        Offset(x, size.height / 2),
                    )
                }
            }
        }
        Footnote(
            "Точка — один приём, размер — объём; тёмная зона — ночь. Нажми на полосу, чтобы увидеть записи.",
        )
    }
    if (selected.isNotEmpty()) AppDialog("Дневник питья", { selected = "" }) { Label(selected, 14) }
}

@Composable
private fun Timeline(data: JSONObject) {
    val model = LocalUniverse.current
    var topic by remember { mutableStateOf("") }
    LaunchedEffect(model.revealVersion) {
        if (model.target?.folds?.contains("med.history") == true) topic = ""
    }
    val topics = data.arr("topics")
    val events = data.arr("timeline").sortedByDescending { it.str("date") }
    Column {
        Chips(
            listOf("" to "Все") + topics.map { it.str("id") to it.str("title") },
            topic,
            topics.firstOrNull { it.str("id") == topic }?.str("color") ?: "blue",
            { topic = if (topic == it) "" else it },
        )
        var previousYear = ""
        events.forEachIndexed { index, event ->
            if (topic.isEmpty() || event.str("topic") == topic) {
                val year = event.str("date").take(4)
                if (year != previousYear) {
                    Label(
                        year,
                        13,
                        Palette.muted,
                        FontWeight.Medium,
                        Modifier.padding(vertical = 8.dp),
                    )
                    previousYear = year
                }
                Mark("med.history.item.$index") {
                    val color =
                        Palette.tone(
                            topics.firstOrNull { it.str("id") == event.str("topic") }?.str("color")
                                ?: "muted",
                        )
                    Row(
                        Modifier.drawBorderLeft(color)
                            .padding(start = 10.dp, top = 6.dp, bottom = 6.dp),
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        Label(
                            if (event.optBoolean("approx"))
                                date(event.str("date")).substringAfter(' ')
                            else date(event.str("date"), false),
                            12,
                            Palette.tone("number"),
                            modifier = Modifier.width(55.dp),
                        )
                        Column(Modifier.weight(1f)) {
                            Label(event.str("title"), 15, Palette.bright)
                            val topicName = topics.firstOrNull { it.str("id") == event.str("topic") }?.str("title").orEmpty()
                            val place = listOf(topicName, event.str("place")).filter(String::isNotEmpty).joinToString(" · ")
                            if (place.isNotEmpty()) Label(place, 13, Palette.muted)
                            Label(event.str("text"), 14, Palette.muted)
                            if (event.str("followup") == "recentCare") {
                                Label("Дальнейшие действия", 13, Palette.bright)
                                data.obj("recentCare").strings("followup").forEach {
                                    Label("· " + it, 13, Palette.muted)
                                }
                            }
                            val document = data.arr("newDriveDocuments").firstOrNull {
                                it.str("name") == event.str("document")
                            }
                            if (document != null)
                                Link("Открыть документ · PDF", document.str("url"), 13)
                        }
                    }
                }
            }
        }
    }
}
