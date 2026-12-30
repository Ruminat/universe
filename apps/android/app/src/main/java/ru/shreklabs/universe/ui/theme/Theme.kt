package ru.shreklabs.universe.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.PlatformTextStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.LineHeightStyle
import androidx.compose.ui.unit.sp
import org.json.JSONObject
import ru.shreklabs.universe.R

object Palette {
    private var values = JSONObject()

    fun load(colors: JSONObject) {
        values = colors
    }

    fun color(name: String, fallback: Long = 0xFFDDD8D1): Color =
        if (values.has(name)) Color(android.graphics.Color.parseColor(values.getString(name)))
        else Color(fallback)

    val bg
        get() = color("bg", 0xFF1B1917)

    val panel
        get() = color("panel", 0xFF211F1C)

    val border
        get() = color("border", 0xFF33302C)

    val guide
        get() = color("guide", 0xFF46423C)

    val text
        get() = color("text")

    val bright
        get() = color("bright", 0xFFF2EEE9)

    val muted
        get() = color("muted", 0xFFA39D95)

    val focus
        get() = color("focus", 0xFFCF9F86)

    fun tone(name: String) =
        when (name) {
            "plain" -> bright
            "muted" -> muted
            else -> color("tok-$name")
        }
}

val FiraSans =
    FontFamily(
        Font(R.font.fira_sans_regular, FontWeight.Normal),
        Font(R.font.fira_sans_medium, FontWeight.Medium),
        Font(R.font.fira_sans_semibold, FontWeight.SemiBold),
    )

fun textStyle(size: Int = 16, weight: FontWeight = FontWeight.Normal) =
    TextStyle(
        fontFamily = FiraSans,
        fontWeight = weight,
        fontSize = size.sp,
        lineHeight = (size * 1.5).sp,
        letterSpacing = 0.sp,
        platformStyle = PlatformTextStyle(includeFontPadding = false),
        lineHeightStyle =
            LineHeightStyle(LineHeightStyle.Alignment.Center, LineHeightStyle.Trim.None),
    )

@Composable
fun UniverseTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme =
            darkColorScheme(
                primary = Palette.focus,
                background = Palette.bg,
                surface = Palette.panel,
                onBackground = Palette.text,
                onSurface = Palette.text,
                onPrimary = Palette.bg,
            ),
        typography =
            Typography(
                bodyLarge = textStyle(),
                bodyMedium = textStyle(14),
                bodySmall = textStyle(12),
            ),
        content = content,
    )
}
