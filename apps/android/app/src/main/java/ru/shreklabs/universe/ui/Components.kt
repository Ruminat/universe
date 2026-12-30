@file:OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)

package ru.shreklabs.universe.ui

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.os.Build
import android.os.PersistableBundle
import android.widget.Toast
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import ru.shreklabs.universe.UniverseModel
import ru.shreklabs.universe.data.isExternalLink
import ru.shreklabs.universe.ui.theme.Palette
import ru.shreklabs.universe.ui.theme.textStyle

val LocalUniverse = staticCompositionLocalOf<UniverseModel> { error("UniverseModel required") }

@Composable
fun Label(
    text: String,
    size: Int = 16,
    color: Color = Palette.text,
    weight: FontWeight = FontWeight.Normal,
    modifier: Modifier = Modifier,
    maxLines: Int = Int.MAX_VALUE,
) {
    Text(
        text,
        modifier,
        color,
        style = textStyle(size, weight),
        maxLines = maxLines,
        overflow = TextOverflow.Ellipsis,
    )
}

@Composable
fun Paragraph(text: String, size: Int = 16, color: Color = Palette.text) {
    if (text.isNotEmpty()) Label(text, size, color, modifier = Modifier.padding(vertical = 4.dp))
}

@Composable
fun Footnote(text: String) {
    Label(text, 13, Palette.muted, modifier = Modifier.padding(top = 12.dp))
}

@Composable
fun Meta(text: String) {
    Label(text, 14, Palette.muted, modifier = Modifier.padding(top = 2.dp, bottom = 10.dp))
}

@Composable
fun BulletList(items: List<String>) {
    items.forEach {
        Row(Modifier.padding(vertical = 2.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Label("•", color = Palette.muted)
            Label(it, modifier = Modifier.weight(1f))
        }
    }
}

@Composable
fun SmallButton(
    text: String,
    onClick: () -> Unit,
    color: Color = Palette.muted,
    enabled: Boolean = true,
) {
    Box(
        Modifier.clip(RoundedCornerShape(4.dp))
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .heightIn(min = 36.dp)
            .padding(horizontal = 8.dp, vertical = 4.dp),
        contentAlignment = Alignment.Center,
    ) {
        Label(text, 13, if (enabled) color else color.copy(alpha = .45f))
    }
}

@Composable
fun IconButton(
    name: String,
    label: String,
    onClick: () -> Unit,
    color: Color = Palette.muted,
    small: Boolean = false,
) {
    Box(
        Modifier.size(if (small) 36.dp else 44.dp)
            .clip(RoundedCornerShape(6.dp))
            .clickable(role = Role.Button, onClickLabel = label, onClick = onClick)
            .semantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) {
        Glyph(name, if (small) 16 else 22, color)
    }
}

@Composable
fun Badge(text: String, tone: String = "muted", outline: Boolean = false) {
    if (text.isEmpty()) return
    val color = Palette.tone(tone)
    Label(
        text,
        12,
        color,
        modifier =
            Modifier.clip(RoundedCornerShape(3.dp))
                .then(
                    if (outline)
                        Modifier.border(1.dp, color.copy(alpha = .5f), RoundedCornerShape(3.dp))
                    else Modifier.background(color.copy(alpha = .14f)),
                )
                .padding(horizontal = 6.dp),
    )
}

@Composable
fun Chips(
    choices: List<Pair<String, String>>,
    selected: String,
    tone: String,
    onSelect: (String) -> Unit,
) = Chips(choices, setOf(selected), tone, onSelect)

@Composable
fun Chips(
    choices: List<Pair<String, String>>,
    selected: Set<String>,
    tone: String,
    onSelect: (String) -> Unit,
) {
    FlowRow(
        horizontalArrangement = Arrangement.spacedBy(4.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
        modifier = Modifier.padding(bottom = 8.dp),
    ) {
        for ((id, title) in choices) {
            val color = if (id in selected) Palette.tone(tone) else Palette.muted
            Box(
                Modifier.clip(RoundedCornerShape(50))
                    .border(
                        1.dp,
                        if (id in selected) color.copy(alpha = .5f) else Palette.border,
                        RoundedCornerShape(50),
                    )
                    .background(if (id in selected) color.copy(alpha = .1f) else Color.Transparent)
                    .clickable(role = Role.Checkbox) { onSelect(id) }
                    .semantics { this.selected = id in selected }
                    .padding(1.dp)
                    .heightIn(min = 30.dp)
                    .padding(horizontal = 10.dp, vertical = 2.dp),
                contentAlignment = Alignment.Center,
            ) {
                Label(title, 13, color)
            }
        }
    }
}

@Composable
fun Input(
    value: String,
    onValue: (String) -> Unit,
    hint: String,
    modifier: Modifier = Modifier,
    secret: Boolean = false,
    digits: Boolean = false,
    singleLine: Boolean = true,
) {
    val model = LocalUniverse.current
    BasicTextField(
        value,
        {
            model.vault.activity()
            onValue(it)
        },
        modifier =
            modifier
                .fillMaxWidth()
                .heightIn(min = 34.dp)
                .border(1.dp, Palette.border, RoundedCornerShape(4.dp))
                .background(Palette.bg, RoundedCornerShape(4.dp))
                .padding(horizontal = 8.dp, vertical = 5.dp)
                .semantics { contentDescription = hint },
        textStyle = textStyle().copy(color = Palette.text),
        cursorBrush = SolidColor(Palette.focus),
        singleLine = singleLine,
        keyboardOptions =
            KeyboardOptions(
                keyboardType =
                    if (digits) KeyboardType.NumberPassword
                    else if (secret) KeyboardType.Password else KeyboardType.Text,
            ),
        visualTransformation =
            if (secret) PasswordVisualTransformation() else VisualTransformation.None,
        decorationBox = { inner ->
            Box {
                if (value.isEmpty()) Label(hint, color = Palette.color("placeholder"))
                inner()
            }
        },
    )
}

@Composable
internal fun externalLinkOpener(): (String) -> Unit {
    val handler = LocalUriHandler.current
    val context = LocalContext.current
    return { url ->
        runCatching {
            require(isExternalLink(url))
            handler.openUri(url)
        }.onFailure {
            Toast.makeText(context, "Не удалось открыть ссылку", Toast.LENGTH_SHORT).show()
        }
    }
}

@Composable
fun Link(text: String, url: String, size: Int = 16, color: Color = Palette.tone("lightblue")) {
    val open = externalLinkOpener()
    Label(text, size, color, modifier = Modifier.clickable(role = Role.Button) { open(url) })
}

fun copy(context: Context, text: String, sensitive: Boolean = false) {
    val clip = ClipData.newPlainText(if (sensitive) "Секрет" else "База", text)
    if (sensitive && Build.VERSION.SDK_INT >= 33)
        clip.description.extras =
            PersistableBundle().apply { putBoolean("android.content.extra.IS_SENSITIVE", true) }
    (context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager).setPrimaryClip(clip)
    if (Build.VERSION.SDK_INT < 33)
        Toast.makeText(context, "Скопировано", Toast.LENGTH_SHORT).show()
}
