package ru.shreklabs.universe

import android.graphics.Bitmap
import android.os.Build
import android.view.WindowInsets
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.rule.GrantPermissionRule
import java.io.File
import org.junit.Rule
import org.junit.Test
import ru.shreklabs.universe.data.Page
import ru.shreklabs.universe.data.SearchHit
import ru.shreklabs.universe.data.foldKeys
import ru.shreklabs.universe.data.sections

class ScreensTest {
    @get:Rule(order = 0)
    val permissions: GrantPermissionRule =
        GrantPermissionRule.grant(
            *if (Build.VERSION.SDK_INT >= 37) arrayOf("android.permission.ACCESS_LOCAL_NETWORK")
            else emptyArray(),
        )
    @get:Rule(order = 1) val ui = createAndroidComposeRule<MainActivity>()
    private val model
        get() = ViewModelProvider(ui.activity)[UniverseModel::class.java]

    private fun screenshot(name: String) {
        if (Build.VERSION.SDK_INT >= 30)
            ui.runOnIdle { ui.activity.window.insetsController?.hide(WindowInsets.Type.ime()) }
        ui.waitForIdle()
        // Compose idleness precedes presentation of its frame by SurfaceFlinger.
        InstrumentationRegistry.getInstrumentation().waitForIdleSync()
        android.os.SystemClock.sleep(400)
        val bitmap = InstrumentationRegistry.getInstrumentation().uiAutomation.takeScreenshot()
        requireNotNull(bitmap) { "Не удалось снять экран эмулятора" }
        val dir = File(ui.activity.getExternalFilesDir(null), "screenshots").apply { mkdirs() }
        File(dir, "$name.png").outputStream().use {
            bitmap.compress(Bitmap.CompressFormat.PNG, 100, it)
        }
        for (command in
            listOf(
                "mkdir -p /sdcard/Download/universe-screenshots",
                "cp ${dir.absolutePath}/$name.png /sdcard/Download/universe-screenshots/$name.png",
            )) {
            InstrumentationRegistry.getInstrumentation()
                .uiAutomation
                .executeShellCommand(command)
                .use { android.os.ParcelFileDescriptor.AutoCloseInputStream(it).readBytes() }
        }
    }

    @Test
    fun pagesAndInteractions() {
        ui.runOnIdle {
            model.configure(androidTestConnection.server, androidTestConnection.token)
            model.navigate(Page.General)
        }
        ui.waitUntil(20_000) { model.contentReady }
        ui.runOnIdle {
            val defaults =
                Page.entries
                    .flatMap { page ->
                        model.content.foldKeys(page).map { it to false } +
                            model.content.sections(page).map { it.id to it.defaultOpen }
                    }
                    .toMap()
            model.setFolds(defaults)
        }
        ui.waitUntil(15_000) { model.state.status == "Синхронизировано" }
        for (page in Page.entries) {
            ui.runOnIdle { model.navigate(page) }
            ui.waitForIdle()
            ui.onNode(
                    hasText(page.name, substring = false) and
                        SemanticsMatcher.keyIsDefined(
                            androidx.compose.ui.semantics.SemanticsProperties.Heading,
                        ),
                )
                .assertIsDisplayed()
            screenshot(page.name.lowercase())
            ui.onNodeWithContentDescription("Открыть навигацию").performClick()
            ui.onNodeWithText("Навигация").assertIsDisplayed()
            screenshot("${page.name.lowercase()}-menu")
            ui.onNodeWithContentDescription("Закрыть навигацию").performClick()
        }
        ui.runOnIdle {
            model.navigate(Page.Travel)
            model.setFolds(mapOf("travel.example-city" to true))
        }
        ui.onNodeWithText("Билет A").assertExists()
        ui.onNodeWithText("Билет B").assertExists()
        ui.runOnIdle { model.navigate(Page.General) }
        ui.onNodeWithText("Billing Address").performClick()
        ui.onNodeWithText("Address line 1").assertIsDisplayed()
        screenshot("billing")
        ui.onNodeWithText("Billing Address").performClick()
        ui.onNodeWithText("Документы", substring = false).performClick()
        ui.onNodeWithContentDescription("Поиск по документам").performTextInput("Образец удостоверения")
        ui.onAllNodesWithText("Образец удостоверения", substring = true).onFirst().assertExists()
        screenshot("documents")
        ui.onNodeWithContentDescription("Поиск по сайту").performClick()
        ui.onNodeWithContentDescription("Найти на всех страницах").performTextInput("Маркер Альфа")
        ui.onNodeWithText("Medicine · Маркер Альфа").performClick()
        ui.waitForIdle()
        ui.onNodeWithText("Маркер Альфа").assertExists()
        screenshot("labs-search")
        ui.runOnIdle {
            model.reveal(SearchHit(Page.Medicine, listOf("med.allergy"), "med.allergy", "", ""))
        }
        ui.waitForIdle()
        screenshot("allergy")
        ui.runOnIdle {
            model.navigate(Page.Random)
            model.setFolds(model.content.foldKeys(Page.Random).associateWith { true })
        }
        ui.waitForIdle()
        screenshot("random-expanded")
    }
}
