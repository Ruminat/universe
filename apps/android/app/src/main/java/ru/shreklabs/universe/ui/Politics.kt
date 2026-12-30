package ru.shreklabs.universe.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.*
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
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

@Composable
fun Politics(data: JSONObject) {
    val compass = data.optJSONObject("compass")
    val x = compass?.optInt("economic") ?: 0
    val y = compass?.optInt("social") ?: 0
    val measure = rememberTextMeasurer()
    fun signed(n: Int) = if (n > 0) "+$n" else n.toString().replace('-', '−')
    Column {
        if (compass != null) Canvas(
            Modifier.padding(top = 8.dp, bottom = 12.dp).size(200.dp).semantics {
                contentDescription =
                    "Политический компас: экономика ${signed(x)}, власть ${signed(y)}"
            },
        ) {
            val unit = size.width / 188
            val origin = Offset(14 * unit, 14 * unit)
            val half = 80 * unit
            listOf("orange", "blue", "green", "purple").forEachIndexed { index, tone ->
                drawRect(
                    Palette.tone(tone).copy(alpha = .12f),
                    origin + Offset((index % 2) * half, (index / 2) * half),
                    Size(half, half),
                )
            }
            for (i in 0..4) {
                val color = if (i % 2 == 0) Palette.guide else Palette.border
                drawLine(
                    color,
                    origin + Offset(i * 40 * unit, 0f),
                    origin + Offset(i * 40 * unit, 160 * unit),
                    unit,
                )
                drawLine(
                    color,
                    origin + Offset(0f, i * 40 * unit),
                    origin + Offset(160 * unit, i * 40 * unit),
                    unit,
                )
            }
            for ((title, position) in
                listOf(
                    "власть" to Offset(80f, 0f),
                    "свобода" to Offset(80f, 175f),
                    "Л" to Offset(0f, 84f),
                    "П" to Offset(179f, 84f),
                )) {
                val text = measure.measure(title, textStyle(10).copy(color = Palette.muted))
                drawText(text, topLeft = Offset(position.x * unit, position.y * unit))
            }
            val point = origin + Offset(half + x / 10f * half, half - y / 10f * half)
            drawCircle(Palette.tone("teal").copy(alpha = .22f), 9 * unit, point)
            drawCircle(Palette.tone("teal"), 4 * unit, point)
        }
        if (data.str("label").isNotEmpty()) Text(
            data.str("label"),
            style = textStyle(22, FontWeight.SemiBold).copy(lineHeight = 28.6.sp),
            color = Palette.bright,
        )
        if (data.str("principle").isNotEmpty()) Label(
            "// ${data.str("principle")}",
            14,
            Palette.tone("green"),
            modifier = Modifier.padding(top = 4.dp, bottom = 16.dp),
        )
        if (compass != null) Row(horizontalArrangement = Arrangement.spacedBy(28.dp)) {
            for ((label, value) in listOf("экономика" to x, "власть" to y)) Column {
                Label(label, 13, Palette.tone("lightblue"))
                Label(signed(value), 22, Palette.tone("number"), FontWeight.Medium)
            }
        }
        HorizontalDivider(Modifier.padding(top = 18.dp, bottom = 8.dp), color = Palette.border)
        data.arr("sections").forEach { section ->
            Fold(
                Section(
                    "politics.${section.str("id")}",
                    section.str("title"),
                    section.str("summary"),
                    section.str("color"),
                ),
                nested = true,
            ) {
                section.arr("items").forEachIndexed { i, item ->
                    Mark("politics.${section.str("id")}.$i") {
                        Column(Modifier.padding(vertical = 7.dp)) {
                            Label(item.str("topic"), 14, Palette.muted)
                            Label(item.str("position"))
                        }
                    }
                }
            }
        }
        if (data.str("updated").isNotEmpty()) Footnote("Обновлено ${date(data.str("updated"))}")
    }
}
