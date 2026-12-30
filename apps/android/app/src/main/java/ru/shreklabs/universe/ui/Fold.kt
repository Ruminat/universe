@file:OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)

package ru.shreklabs.universe.ui

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import ru.shreklabs.universe.data.Section
import ru.shreklabs.universe.ui.theme.Palette

@Composable
private fun searchHighlight(id: String): Modifier {
    val model = LocalUniverse.current
    val hit = model.target?.target == id
    var highlighted by remember { mutableStateOf(false) }
    val requester = remember { BringIntoViewRequester() }
    LaunchedEffect(hit, model.revealVersion) {
        highlighted = hit
        if (hit) {
            delay(400)
            requester.bringIntoView()
            delay(1800)
            highlighted = false
        }
    }
    return Modifier.bringIntoViewRequester(requester).then(
        if (highlighted) Modifier.background(Palette.tone("yellow").copy(alpha = .12f), RoundedCornerShape(4.dp))
        else Modifier,
    )
}

@Composable
fun Mark(id: String, content: @Composable () -> Unit) {
    Box(searchHighlight(id)) { content() }
}

@Composable
fun Fold(
    section: Section,
    nested: Boolean = false,
    forceOpen: Boolean = false,
    icon: String? = section.icon,
    dimmed: Boolean = false,
    trailing: (@Composable () -> Unit)? = null,
    content: @Composable ColumnScope.() -> Unit,
) {
    val model = LocalUniverse.current
    val defaultOpen = section.legacyId?.let { model.state.open(it, section.defaultOpen) } ?: section.defaultOpen
    val expanded = forceOpen || model.state.open(section.id, defaultOpen)
    val toneColor = Palette.tone(section.tone).let { if (dimmed) it.copy(alpha = 0.78f) else it }
    val shape = RoundedCornerShape(8.dp)
    Column(
        Modifier.fillMaxWidth()
            .then(
                if (!nested)
                    Modifier.clip(shape)
                        .background(Palette.panel)
                        .border(1.dp, Palette.border, shape)
                        .padding(1.dp)
                else Modifier,
            ),
    ) {
        Row(
            Modifier.fillMaxWidth().then(if (nested) searchHighlight(section.id) else Modifier),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Row(
                Modifier.weight(1f)
                    .clickable(role = Role.Button) {
                        model.setFolds(mapOf(section.id to !expanded))
                    }
                    .semantics { stateDescription = if (expanded) "Развёрнуто" else "Свёрнуто" }
                    .padding(
                        horizontal = if (nested) 8.dp else 14.dp,
                        vertical = if (nested) 9.dp else 12.dp,
                    ),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                val angle by animateFloatAsState(
                    targetValue = if (expanded) 90f else 0f,
                    animationSpec = tween(120),
                    label = "Fold arrow",
                )
                Glyph(
                    "right",
                    color = if (expanded) toneColor else Palette.muted,
                    modifier = Modifier.padding(top = if (nested) 3.dp else 5.dp)
                        .graphicsLayer { rotationZ = angle },
                )
                Row(
                    Modifier.weight(1f),
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    if (!icon.isNullOrEmpty()) {
                        Glyph(
                            icon,
                            size = if (nested) 15 else 16,
                            color = toneColor,
                            modifier = Modifier.padding(top = if (nested) 3.dp else 5.dp),
                        )
                    }
                    FlowRow(Modifier.weight(1f), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        Label(
                            section.title,
                            if (nested) 15 else 17,
                            toneColor,
                            FontWeight.Medium,
                            Modifier.alignByBaseline(),
                        )
                        section.count?.let {
                            Label(
                                it.toString(),
                                if (nested) 12 else 14,
                                Palette.tone("number"),
                                modifier = Modifier.alignByBaseline(),
                            )
                        }
                        if (section.date.isNotEmpty())
                            Label(
                                section.date,
                                14,
                                Palette.tone("number"),
                                modifier = Modifier.alignByBaseline(),
                            )
                        if (section.summary.isNotEmpty())
                            Label(
                                section.summary,
                                14,
                                Palette.muted,
                                modifier = Modifier.alignByBaseline(),
                            )
                    }
                }
            }
            if (trailing != null) Box(Modifier.padding(end = 12.dp)) { trailing() }
        }
        if (expanded) {
            Column(
                Modifier.then(
                    if (nested)
                        Modifier.padding(start = 15.dp)
                            .drawBehindGuide(toneColor)
                            .padding(start = 19.dp, bottom = 8.dp)
                    else Modifier.padding(start = 14.dp, end = 14.dp, top = 10.dp, bottom = 18.dp),
                ),
                content = content,
            )
        }
    }
}

fun Modifier.drawBehindGuide(color: Color): Modifier =
    this.then(Modifier.drawBorderLeft(color.copy(alpha = .45f), 1f))

fun Modifier.drawBorderLeft(color: Color, width: Float = 2f): Modifier =
    this.then(
        Modifier.drawBehind {
            drawLine(
                color,
                Offset(width.dp.toPx() / 2, 0f),
                Offset(width.dp.toPx() / 2, size.height),
                width.dp.toPx(),
            )
        },
    )
