package ru.shreklabs.universe.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.unit.dp
import ru.shreklabs.universe.ui.theme.Palette

@Composable
fun Glyph(
    name: String,
    size: Int = 16,
    color: Color = Palette.muted,
    modifier: Modifier = Modifier,
) {
    Canvas(modifier.size(size.dp)) {
        scale(this.size.width / 24, this.size.height / 24, pivot = Offset.Zero) {
            val stroke = Stroke(1.6f, cap = StrokeCap.Round)
            fun line(x1: Float, y1: Float, x2: Float, y2: Float) =
                drawLine(color, Offset(x1, y1), Offset(x2, y2), 1.6f, StrokeCap.Round)
            fun path(vararg coords: Float) {
                val p =
                    Path().apply {
                        moveTo(coords[0], coords[1])
                        for (i in 2 until coords.size step 2) lineTo(coords[i], coords[i + 1])
                    }
                drawPath(p, color, style = stroke)
            }
            when (name) {
                "menu" -> {
                    line(4f, 6f, 20f, 6f)
                    line(4f, 12f, 20f, 12f)
                    line(4f, 18f, 20f, 18f)
                }
                "close" -> {
                    line(5f, 5f, 19f, 19f)
                    line(19f, 5f, 5f, 19f)
                }
                "search" -> {
                    drawCircle(color, 7f, Offset(10f, 10f), style = stroke)
                    line(15f, 15f, 21f, 21f)
                }
                "right" -> path(9f, 6f, 15f, 12f, 9f, 18f)
                "down" -> path(6f, 9f, 12f, 15f, 18f, 9f)
                "up" -> path(6f, 15f, 12f, 9f, 18f, 15f)
                "general" ->
                    for (x in listOf(3f, 14f)) for (y in listOf(3f, 14f)) drawRoundRect(
                        color,
                        Offset(x, y),
                        Size(7f, 7f),
                        CornerRadius(1f),
                        style = stroke,
                    )
                "medicine" -> path(2f, 12f, 7f, 12f, 10f, 6f, 15f, 18f, 18f, 12f, 22f, 12f)
                "travel", "globe" -> {
                    drawCircle(color, 10f, Offset(12f, 12f), style = stroke)
                    drawOval(
                        color,
                        Offset(7f, 2f),
                        Size(10f, 20f),
                        style = stroke,
                    )
                    line(2f, 12f, 22f, 12f)
                }
                "catalog" -> {
                    path(2f, 7f, 22f, 7f, 22f, 20f, 2f, 20f, 2f, 7f)
                    path(8f, 7f, 8f, 4f, 16f, 4f, 16f, 7f)
                    line(2f, 12f, 22f, 12f)
                }
                "random" -> {
                    drawRoundRect(
                        color,
                        Offset(2f, 2f),
                        Size(20f, 20f),
                        CornerRadius(4f),
                        style = stroke,
                    )
                    for ((x, y) in
                        listOf(8f to 8f, 16f to 8f, 12f to 12f, 8f to 16f, 16f to 16f)) drawCircle(
                        color,
                        1.2f,
                        Offset(x, y),
                    )
                }
                "copy" -> {
                    drawRoundRect(
                        color,
                        Offset(8f, 8f),
                        Size(12f, 12f),
                        CornerRadius(2f),
                        style = stroke,
                    )
                    path(6f, 16f, 4f, 16f, 4f, 4f, 16f, 4f, 16f, 6f)
                }
                "key" -> {
                    drawCircle(color, 5f, Offset(16f, 8f), style = stroke)
                    path(12f, 12f, 3f, 21f, 3f, 17f)
                    line(7f, 17f, 10f, 20f)
                }
                "star" -> path(
                    12f, 2f, 15f, 9f, 22f, 9f, 17f, 14f, 19f, 21f, 12f, 17f,
                    5f, 21f, 7f, 14f, 2f, 9f, 9f, 9f, 12f, 2f,
                )
                "card" -> {
                    path(2f, 5f, 22f, 5f, 22f, 19f, 2f, 19f, 2f, 5f)
                    line(2f, 10f, 22f, 10f)
                    line(5f, 15f, 9f, 15f)
                }
                "lock" -> {
                    drawRoundRect(
                        color,
                        Offset(5f, 10f),
                        Size(14f, 11f),
                        CornerRadius(2f),
                        style = stroke,
                    )
                    drawArc(
                        color,
                        180f,
                        180f,
                        false,
                        Offset(8f, 2f),
                        Size(8f, 15f),
                        style = stroke,
                    )
                }
                "folder" -> path(2f, 6f, 9f, 6f, 11f, 9f, 22f, 9f, 22f, 20f, 2f, 20f, 2f, 6f)
                "airplane", "flight" ->
                    path(
                        3f,
                        7f,
                        11f,
                        9f,
                        18f,
                        2f,
                        21f,
                        2f,
                        21f,
                        5f,
                        14f,
                        12f,
                        17f,
                        21f,
                        14f,
                        20f,
                        10f,
                        15f,
                        6f,
                        18f,
                        6f,
                        21f,
                        3f,
                        18f,
                        3f,
                        15f,
                        8f,
                        12f,
                        3f,
                        9f,
                        3f,
                        7f,
                    )
                "train" -> {
                    drawRoundRect(
                        color,
                        Offset(5f, 3f),
                        Size(14f, 14f),
                        CornerRadius(3f),
                        style = stroke,
                    )
                    line(5f, 11f, 19f, 11f)
                    drawCircle(color, 1f, Offset(8.5f, 14f))
                    drawCircle(color, 1f, Offset(15.5f, 14f))
                    line(8f, 17f, 6f, 21f)
                    line(16f, 17f, 18f, 21f)
                    line(7f, 19.5f, 17f, 19.5f)
                }
                "bus" -> {
                    drawRoundRect(
                        color,
                        Offset(4f, 4f),
                        Size(16f, 13f),
                        CornerRadius(2.5f),
                        style = stroke,
                    )
                    line(8f, 7f, 16f, 7f)
                    line(4f, 11f, 20f, 11f)
                    drawCircle(color, 1f, Offset(7.5f, 14f))
                    drawCircle(color, 1f, Offset(16.5f, 14f))
                    line(7f, 17f, 7f, 20f)
                    line(17f, 17f, 17f, 20f)
                }
                "boat", "ferry" -> {
                    line(12f, 4f, 12f, 7f)
                    path(7f, 12f, 7f, 7f, 17f, 7f, 17f, 12f)
                    path(3f, 12f, 21f, 12f, 18.5f, 18f, 5.5f, 18f, 3f, 12f)
                    path(3f, 21f, 6f, 19.5f, 9f, 21f, 12f, 19.5f, 15f, 21f, 18f, 19.5f, 21f, 21f)
                }
                "car" -> {
                    path(6f, 11f, 8f, 6f, 16f, 6f, 18f, 11f)
                    drawRoundRect(
                        color,
                        Offset(3f, 11f),
                        Size(18f, 6f),
                        CornerRadius(2f),
                        style = stroke,
                    )
                    drawCircle(color, 1f, Offset(6.5f, 14f))
                    drawCircle(color, 1f, Offset(17.5f, 14f))
                    line(6f, 17f, 6f, 20f)
                    line(18f, 17f, 18f, 20f)
                }
                "mountains" -> {
                    path(2f, 19f, 9f, 6f, 14f, 14f, 17f, 10f, 22f, 19f, 2f, 19f)
                    path(6.5f, 11f, 9f, 12.5f, 11.5f, 11f)
                }
                "island" -> {
                    drawArc(
                        color,
                        180f,
                        180f,
                        false,
                        Offset(4f, 17f),
                        Size(16f, 6f),
                        style = stroke,
                    )
                    path(12f, 17f, 12.5f, 12f, 14f, 8f)
                    path(14f, 8f, 10f, 6f, 7f, 8f)
                    path(14f, 8f, 12f, 4.5f, 9.5f, 4f)
                    path(14f, 8f, 17.5f, 6f, 20f, 8.5f)
                    path(14f, 8f, 17.5f, 9.5f, 19f, 12f)
                }
                "sun" -> {
                    drawCircle(color, 4.5f, Offset(12f, 12f), style = stroke)
                    line(12f, 2.5f, 12f, 5f)
                    line(12f, 19f, 12f, 21.5f)
                    line(2.5f, 12f, 5f, 12f)
                    line(19f, 12f, 21.5f, 12f)
                    line(5.3f, 5.3f, 7.1f, 7.1f)
                    line(16.9f, 16.9f, 18.7f, 18.7f)
                    line(18.7f, 5.3f, 16.9f, 7.1f)
                    line(7.1f, 16.9f, 5.3f, 18.7f)
                }
                "buildings" -> {
                    path(4f, 20f, 4f, 4f, 13f, 4f, 13f, 20f)
                    path(13f, 10f, 20f, 10f, 20f, 20f)
                    line(2f, 20f, 22f, 20f)
                    line(7f, 8f, 10f, 8f)
                    line(7f, 12f, 10f, 12f)
                    line(7f, 16f, 10f, 16f)
                    line(16f, 14f, 17.5f, 14f)
                    line(16f, 17f, 17.5f, 17f)
                }
                "compass" -> {
                    drawCircle(color, 9.5f, Offset(12f, 12f), style = stroke)
                    path(15.5f, 8.5f, 13.5f, 13.5f, 8.5f, 15.5f, 10.5f, 10.5f, 15.5f, 8.5f)
                }
                "suitcase" -> {
                    drawRoundRect(
                        color,
                        Offset(3f, 7f),
                        Size(18f, 13f),
                        CornerRadius(2f),
                        style = stroke,
                    )
                    path(9f, 7f, 9f, 4.5f, 15f, 4.5f, 15f, 7f)
                    line(8f, 7f, 8f, 20f)
                    line(16f, 7f, 16f, 20f)
                }
                "map-pin" -> {
                    drawArc(
                        color,
                        180f,
                        180f,
                        false,
                        Offset(5.5f, 3f),
                        Size(13f, 13f),
                        style = stroke,
                    )
                    path(5.5f, 9.5f, 12f, 21f, 18.5f, 9.5f)
                    drawCircle(color, 2.2f, Offset(12f, 9.5f), style = stroke)
                }
                "hotel" -> {
                    path(3f, 5f, 3f, 20f)
                    path(3f, 15f, 21f, 15f, 21f, 20f)
                    path(10f, 15f, 10f, 10f, 19f, 10f, 21f, 12f, 21f, 15f)
                    drawCircle(color, 2f, Offset(6.5f, 11f), style = stroke)
                }
                "plus" -> {
                    line(12f, 4f, 12f, 20f)
                    line(4f, 12f, 20f, 12f)
                }
                "check" -> path(4f, 12f, 9f, 17f, 20f, 6f)
                else -> {
                    path(6f, 3f, 14f, 3f, 19f, 8f, 19f, 21f, 6f, 21f, 6f, 3f)
                    path(14f, 3f, 14f, 8f, 19f, 8f)
                    line(9f, 12f, 16f, 12f)
                    line(9f, 16f, 16f, 16f)
                }
            }
        }
    }
}
