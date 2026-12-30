@file:OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)

package ru.shreklabs.universe.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.HorizontalDivider
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.json.JSONObject
import ru.shreklabs.universe.data.*
import ru.shreklabs.universe.ui.theme.*

fun bosniakTone(value: String) =
    when {
        value.startsWith("4") -> "red"
        value == "III" || value.startsWith("3") -> "orange"
        value == "IIF" -> "yellow"
        else -> "muted"
    }

@Composable
fun Kidney(data: JSONObject) {
    val studies = data.arr("studies")
    val dates = studies.mapNotNull { runCatching { java.time.LocalDate.parse(it.str("date")) }.getOrNull() }
    val chartStart = dates.minOrNull()?.minusDays(15)
    val chartEnd = dates.maxOrNull()?.plusDays(15)
    val chartDays = if (chartStart != null && chartEnd != null) days(chartStart.toString(), chartEnd.toString()) else 30L
    val maxSize = studies.maxOfOrNull {
        maxOf(it.limit("size") ?: 0.0, it.limit("adrenal") ?: 0.0)
    } ?: 0.0
    val axisTop = (kotlin.math.ceil(maxSize / 10) * 10).coerceAtLeast(30.0)
    val measure = rememberTextMeasurer()
    Column {
        Box(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(top = 4.dp)) {
            Canvas(
                Modifier.width(540.dp).height(168.75.dp).semantics {
                    contentDescription =
                        "Размер образования правой почки и аденомы левого надпочечника по датам. Значения перечислены под графиком."
                },
            ) {
                val u = size.width / 640f
                fun x(date: String) =
                    (34 + days(chartStart.toString(), date).toFloat() / chartDays * 590) * u
                fun y(mm: Double) = (172 - mm / axisTop * 146).toFloat() * u
                fun label(
                    text: String,
                    x: Float,
                    y: Float,
                    color: androidx.compose.ui.graphics.Color = Palette.muted,
                    center: Boolean = true,
                ) {
                    val layout =
                        measure.measure(
                            text,
                            textStyle(10)
                                .copy(
                                    fontSize = (10 * u / density).sp,
                                    lineHeight = (15 * u / density).sp,
                                    color = color,
                                ),
                        )
                    drawText(
                        layout,
                        topLeft =
                            Offset(
                                x -
                                    if (center) layout.size.width / 2f
                                    else layout.size.width.toFloat(),
                                y - layout.size.height / 2f,
                            ),
                    )
                }
                for (step in 0..3) {
                    val mm = axisTop * step / 3
                    drawLine(
                        Palette.border,
                        Offset(34 * u, y(mm)),
                        Offset(624 * u, y(mm)),
                        u,
                    )
                    label(number(kotlin.math.round(mm)), 28 * u, y(mm), center = false)
                }
                label("мм", 28 * u, 14 * u, center = false)
                if (chartStart == null) return@Canvas
                for (step in 0..3) {
                    val tick = chartStart.plusDays(chartDays * step / 3).toString()
                    label(date(tick, false), x(tick), 192 * u)
                }
                val datedStudies = studies.filter { row -> dates.any { it.toString() == row.str("date") } }
                for ((field, tone) in listOf("adrenal" to "yellow", "size" to "orange")) {
                    val points = datedStudies.filter { !it.isNull(field) }
                    val path = Path()
                    points.forEachIndexed { i, s ->
                        if (i == 0) path.moveTo(x(s.str("date")), y(s.getDouble(field)))
                        else path.lineTo(x(s.str("date")), y(s.getDouble(field)))
                    }
                    drawPath(
                        path,
                        Palette.tone(tone).copy(alpha = if (field == "adrenal") .6f else 1f),
                        style =
                            Stroke(
                                1.5f * u,
                                pathEffect =
                                    if (field == "size")
                                        PathEffect.dashPathEffect(floatArrayOf(4 * u, 3 * u))
                                    else null,
                            ),
                    )
                    for (s in points) {
                        val color =
                            Palette.tone(
                                if (field == "size") bosniakTone(s.str("bosniak")) else tone,
                            )
                        val center = Offset(x(s.str("date")), y(s.getDouble(field)))
                        drawCircle(Palette.panel, if (field == "size") 7 * u else 6 * u, center)
                        drawCircle(color, if (field == "size") 5 * u else 4 * u, center)
                        if (field == "size")
                            label(s.str("bosniak"), center.x, center.y + 20 * u, color)
                    }
                }
                datedStudies
                    .filter { it.isNull("size") }
                    .forEach {
                        val pos = Offset(x(it.str("date")), y(15.0))
                        drawCircle(Palette.muted, 5 * u, pos, style = Stroke(1.5f * u))
                        label("?", pos.x, pos.y + 20 * u)
                    }
            }
        }
        for ((tone, label) in
            listOf(
                "orange" to "образование правой почки, подпись — класс Bosniak",
                "yellow" to "аденома левого надпочечника",
                "muted" to "не описано",
            )) Row(
            Modifier.padding(vertical = 2.dp),
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(Modifier.width(14.dp).height(2.dp).background(Palette.tone(tone)))
            Label(label, 12, Palette.muted)
        }
        Spacer(Modifier.height(12.dp))
        studies.withIndex().reversed().forEach { (index, item) ->
            Mark("med.kidney.item.$index") {
                Column(Modifier.padding(vertical = 8.dp)) {
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        Label(date(item.str("date")), 13, Palette.tone("number"))
                        Badge(
                            if (item.str("bosniak") == "—") "—"
                            else "Bosniak ${item.str("bosniak")}",
                            bosniakTone(item.str("bosniak")),
                        )
                    }
                    Label("${item.str("kind")} · ${item.str("place")}", 14, Palette.bright)
                    Label(item.str("dims"), 14, Palette.tone("number"))
                    Label(item.str("note"), 13, Palette.muted)
                    HorizontalDivider(Modifier.padding(top = 8.dp), color = Palette.border)
                }
            }
        }
        data.arr("consults").reversed().forEach { consult ->
            Fold(
                Section(
                    "med.kidney.consult.${consult.str("id")}",
                    "${date(consult.str("date"))} · ${consult.str("who")}",
                    consult.str("place"),
                    "orange",
                ),
                nested = true,
            ) {
                Paragraph(consult.str("diagnosis"))
                BulletList(consult.strings("plan"))
            }
        }
        Fold(
            Section(
                "med.kidney.bosniak",
                "Что значит Bosniak",
                "Справка, не из документов",
                "blue",
            ),
            nested = true,
        ) {
            for ((title, text, tone) in
                listOf(
                    Triple("I–II", "Простые кисты, доброкачественные", "muted"),
                    Triple("IIF", "Скорее доброкачественная, наблюдают в динамике", "yellow"),
                    Triple(
                        "III",
                        "Неопределённая: примерно половина злокачественные, обычно обсуждают операцию",
                        "orange",
                    ),
                    Triple(
                        "IV",
                        "Высокая вероятность злокачественности, обычно рекомендуют операцию",
                        "red",
                    ),
                )) {
                Badge(title, tone)
                Paragraph(text)
            }
        }
        Fold(
            Section(
                "med.kidney.other",
                "Попутные находки",
                tone = "blue",
                count = data.strings("other").size,
            ),
            nested = true,
        ) {
            MarkedBulletList("med.kidney.other", data.strings("other"))
        }
    }
}

@Composable
fun Labs(content: Content) {
    val model = LocalUniverse.current
    var flag by rememberSaveable { mutableStateOf("flagged") }
    var categories by remember { mutableStateOf(emptyList<String>()) }
    var query by remember { mutableStateOf("") }
    LaunchedEffect(model.revealVersion) {
        if (model.target?.folds?.contains("med.labs") == true) {
            flag = "all"
            categories = emptyList()
            query = ""
        }
    }
    val dates = content.medicine.arr("labDates")
    val filtered =
        content.labs.filter {
            (flag == "all" || it.flagged) &&
                (categories.isEmpty() || it.raw.str("cat") in categories) &&
                it.raw.str("name").contains(query.trim(), ignoreCase = true)
        }
    Column(Modifier.padding(top = 4.dp)) {
        Chips(
            listOf(
                "flagged" to "Вне нормы ${content.labs.count { it.flagged }}",
                "all" to "Все ${content.labs.size}",
            ),
            flag,
            "blue",
            { flag = it },
        )
        Chips(
            content.medicine.arr("labCategories").map { it.str("id") to it.str("title") },
            categories.toSet(),
            "blue",
            { categories = if (it in categories) categories - it else categories + it },
        )
        Input(
            query,
            {
                query = it
                if (it.isNotBlank()) flag = "all"
            },
            "Найти показатель",
        )
        if (filtered.isEmpty()) Meta("Ничего не нашлось")
        content.medicine.arr("labCategories").forEach { cat ->
            val rows = filtered.filter { it.raw.str("cat") == cat.str("id") }
            if (rows.isNotEmpty()) {
                Label(
                    cat.str("title"),
                    13,
                    Palette.tone("blue"),
                    FontWeight.Normal,
                    Modifier.padding(top = 12.dp, bottom = 2.dp),
                )
                rows.forEach { row ->
                    Mark("lab.${row.raw.str("id")}") {
                        Column(Modifier.fillMaxWidth().padding(top = 6.dp)) {
                            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                Label(
                                    row.raw.str("name"),
                                    16,
                                    modifier = Modifier.alignByBaseline(),
                                )
                                if (row.raw.str("unit").isNotEmpty())
                                    Label(
                                        row.raw.str("unit"),
                                        12,
                                        Palette.muted,
                                        modifier = Modifier.alignByBaseline(),
                                    )
                            }
                            if (row.raw.str("note").isNotEmpty())
                                Label(row.raw.str("note"), 12, Palette.tone("green"))
                            if (row.raw.str("text").isNotEmpty()) Label(row.raw.str("text"), 13)
                            else {
                                FlowRow(
                                    Modifier.padding(top = 4.dp),
                                    horizontalArrangement = Arrangement.spacedBy(16.dp),
                                ) {
                                    row.cells.forEachIndexed { index, cell ->
                                        if (cell != null)
                                            Row(
                                                horizontalArrangement = Arrangement.spacedBy(4.dp),
                                            ) {
                                                Label(
                                                    dates[index].str("label"),
                                                    11,
                                                    Palette.muted,
                                                    if (cell.state == "ok") FontWeight.Normal
                                                    else FontWeight.SemiBold,
                                                    Modifier.alignByBaseline(),
                                                )
                                                Label(
                                                    number(cell.value) +
                                                        when (cell.state) {
                                                            "high" -> " ↑"
                                                            "low" -> " ↓"
                                                            else -> ""
                                                        },
                                                    13,
                                                    if (cell.state == "ok") Palette.text
                                                    else Palette.tone("orange"),
                                                    if (cell.state == "ok") FontWeight.Normal
                                                    else FontWeight.SemiBold,
                                                    Modifier.alignByBaseline(),
                                                )
                                            }
                                    }
                                }
                                LabRange(row)
                            }
                            HorizontalDivider(Modifier.padding(top = 6.dp), color = Palette.border)
                        }
                    }
                }
            }
        }
        content.medicine.arr("otherTests").forEachIndexed { i, item ->
            Mark("med.labs.other.$i") {
                Paragraph(
                    "${item.str("name")} · ${date(item.str("date"))} — ${item.str("result")}",
                    14,
                )
            }
        }
        Footnote(
            "Шкала: зелёная полоса — норма, отметка — последнее значение. Норма — по последней лаборатории; если старая лаборатория давала другую, значение сравнивается с её нормой.",
        )
    }
}

@Composable
private fun LabRange(row: Lab) {
    val lo = row.raw.limit("lo")
    val hi = row.raw.limit("hi")
    val ref =
        when {
            lo != null && hi != null ->
                if (lo == 0.0) "< ${number(hi)}" else "${number(lo)}–${number(hi)}"
            hi != null -> "< ${number(hi)}"
            lo != null -> "> ${number(lo)}"
            else -> "не указан"
        }
    Row(
        Modifier.fillMaxWidth().padding(top = 4.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Canvas(Modifier.weight(1f).height(14.dp)) {
            val latest = row.latest
            if (latest == null || (lo == null && hi == null)) {
                drawLine(
                    Palette.border,
                    Offset(0f, size.height / 2),
                    Offset(size.width, size.height / 2),
                )
                return@Canvas
            }
            val l = latest.lo
            val h = latest.hi
            val min = if (l != null && h != null && l != 0.0) l - (h - l) * .4 else 0.0
            val max =
                if (l != null && h != null) h + (h - l) * .4
                else if (h != null) h * 1.6 else (l ?: 1.0) * 2
            fun pos(v: Double) = ((v - min) / (max - min)).toFloat().coerceIn(0f, 1f) * size.width
            drawRoundRect(
                Palette.color("hover"),
                Offset(0f, 4.dp.toPx()),
                Size(size.width, 6.dp.toPx()),
                androidx.compose.ui.geometry.CornerRadius(3.dp.toPx()),
            )
            drawRoundRect(
                Palette.tone("green").copy(alpha = .55f),
                Offset(pos(l ?: min), 4.dp.toPx()),
                Size(pos(h ?: max) - pos(l ?: min), 6.dp.toPx()),
                androidx.compose.ui.geometry.CornerRadius(3.dp.toPx()),
            )
            drawLine(
                if (latest.state == "ok") Palette.bright else Palette.tone("orange"),
                Offset(pos(latest.value), 0f),
                Offset(pos(latest.value), size.height),
                3.dp.toPx(),
                cap = androidx.compose.ui.graphics.StrokeCap.Round,
            )
        }
        Box(Modifier.widthIn(min = 72.dp), contentAlignment = Alignment.CenterEnd) {
            Label("$ref  ${row.trend}", 12, Palette.muted)
        }
    }
}
