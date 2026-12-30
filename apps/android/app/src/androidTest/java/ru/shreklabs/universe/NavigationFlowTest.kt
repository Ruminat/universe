package ru.shreklabs.universe

import android.os.Build
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import androidx.activity.compose.setContent
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.unit.Density
import androidx.lifecycle.ViewModelProvider
import androidx.test.rule.GrantPermissionRule
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import ru.shreklabs.universe.data.*
import ru.shreklabs.universe.ui.UniverseApp
import ru.shreklabs.universe.ui.theme.UniverseTheme

class NavigationFlowTest {
    @get:Rule(order = 0)
    val permissions: GrantPermissionRule =
        GrantPermissionRule.grant(
            *if (Build.VERSION.SDK_INT >= 37) arrayOf("android.permission.ACCESS_LOCAL_NETWORK")
            else emptyArray(),
        )
    @get:Rule(order = 1) val ui = createAndroidComposeRule<MainActivity>()
    private val model
        get() = ViewModelProvider(ui.activity)[UniverseModel::class.java]

    @Test
    fun originChangesHideContentAndKeepCredentialsIsolated() {
        ui.runOnIdle { model.configure(androidTestConnection.server, androidTestConnection.token) }
        ui.waitUntil(20_000) { model.contentReady }
        val otherOrigin = "http://10.0.2.2:18092"
        ui.runOnIdle {
            model.configure(otherOrigin, "")
            assertFalse(model.contentReady)
            assertTrue(model.search.isEmpty())
            assertTrue(model.connection.token.isEmpty())
            assertTrue(model.savedAccessToken(otherOrigin).isEmpty())
            assertTrue(model.savedAccessToken(androidTestConnection.server).isNotEmpty())
        }
        ui.waitUntil(20_000) { model.contentError.isNotEmpty() }
        ui.onNodeWithText("Повторить").assertIsDisplayed()
        ui.runOnIdle { model.configure(androidTestConnection.server, androidTestConnection.token) }
        ui.waitUntil(20_000) { model.contentReady }
        ui.runOnIdle {
            model.configure(androidTestConnection.server, "invalid-session")
            assertFalse(model.contentReady)
            assertTrue(model.search.isEmpty())
        }
        ui.waitUntil(20_000) { model.connection.token.isEmpty() }
        ui.onNodeWithText("Войди по почте, чтобы открыть данные").assertIsDisplayed()
    }

    @Test
    fun bearerLoginAndLogoutClearPrivateState() {
        val draft = ConnectionDraft(androidTestConnection.copy(token = ""))
        ui.runOnIdle {
            model.configure(draft.server, "")
            draft.challenge = "browser-test-challenge"
            draft.code = "046810"
            model.login(draft, true)
        }
        ui.waitUntil(20_000) { model.contentReady && !draft.busy }
        ui.runOnIdle { model.setFolds(mapOf("files.Примеры" to true)) }
        ui.waitUntil(20_000) { model.state.status == "Синхронизировано" }
        ui.runOnIdle {
            val active = model.connection
            assertTrue(model.secure.read("folds.${active.storageScope}").isNotEmpty())
            model.logout(draft, false)
            assertFalse(model.contentReady)
            assertTrue(model.search.isEmpty())
            assertTrue(model.state.values.isEmpty())
            assertTrue(model.secure.read("folds.${active.storageScope}").isEmpty())
            assertTrue(model.savedAccessToken(active.server).isEmpty())
        }
        ui.waitUntil(20_000) { !draft.busy }
        assertEquals("Выход выполнен", draft.error)
    }

    @Test
    fun returningToPageRestoresReadingPosition() {
        ui.runOnIdle {
            model.configure(androidTestConnection.server, androidTestConnection.token)
            model.navigate(Page.Random)
        }
        ui.waitUntil(20_000) { model.contentReady }
        ui.runOnIdle {
            model.setFolds(model.content.foldKeys(Page.Random).associateWith { true })
        }
        ui.onNode(hasScrollToIndexAction()).performScrollToIndex(2)
        ui.onNodeWithText("Имена файлов").assertIsDisplayed()
        ui.onNodeWithContentDescription("Открыть навигацию").performClick()
        ui.onNode(hasText("Medicine", substring = false) and hasClickAction()).performClick()
        ui.onNodeWithContentDescription("Открыть навигацию").performClick()
        ui.onNode(hasText("Random", substring = false) and hasClickAction()).performClick()
        ui.onNodeWithText("Имена файлов").assertIsDisplayed()
        ui.activityRule.scenario.recreate()
        ui.waitForIdle()
        ui.onNodeWithText("Имена файлов").assertIsDisplayed()
    }

    @Test
    fun broadSearchCanReachAllResults() {
        ui.runOnIdle { model.configure(androidTestConnection.server, androidTestConnection.token) }
        ui.waitUntil(20_000) { model.contentReady }
        val results = searchHits(model.search, "Макет")
        assertTrue(results.size > 40)
        ui.onNodeWithContentDescription("Поиск по сайту").performClick()
        ui.onNodeWithContentDescription("Найти на всех страницах").performTextInput("Макет")
        ui.onNodeWithText("Найдено: ${results.size}").assertExists()
        repeat((results.size - 1) / 40) {
            ui.onNodeWithText("Показать ещё").performScrollTo().performClick()
        }
        val last = results.last()
        ui.onNode(hasText("${last.page.name} · ${last.title}") and hasText(last.detail))
            .performScrollTo()
            .assertIsDisplayed()
        ui.onNodeWithText("Показать ещё").assertDoesNotExist()
    }

    @Test
    fun catalogSearchOpensSpecAndProvidesCopyActions() {
        ui.runOnIdle {
            model.configure(androidTestConnection.server, androidTestConnection.token)
            model.navigate(Page.Catalog)
        }
        ui.waitUntil(20_000) { model.contentReady }
        ui.onNodeWithText("Свернуть всё").performClick()
        ui.onNodeWithContentDescription("Поиск по сайту").performClick()
        ui.onNodeWithContentDescription("Найти на всех страницах").performTextInput("12 кг")
        ui.onNodeWithText("Catalog · Масса").performClick()
        ui.onNodeWithText("12 кг").performScrollTo().assertIsDisplayed()
        ui.onNodeWithContentDescription("Скопировать — Масса").performClick()
        ui.onNodeWithContentDescription("Скопировать все характеристики — Полевая станция").assertExists()
        ui.onAllNodesWithText("Источник").onFirst().assertExists()
    }

    @Test
    fun phrasebookLanguagePersistsAndFiltersPronunciation() {
        val api = Api()
        val path = "/api/v1/content/phrasebook/phrasebook"
        val connection = androidTestConnection
        val fields = """{"baseLanguageTag":"ru","languages":[
            {"id":"tr","label":"Турецкий","tag":"tr","direction":"ltr"},
            {"id":"en","label":"Английский","tag":"en","direction":"ltr"}],
            "categories":[{"id":"greet","title":"Общение"}]}"""
        val phrase = """{"meaning":"Здравствуйте","categoryId":"greet","variants":[
            {"id":"a","languageId":"tr","text":"Merhaba","pronunciation":"мерхаба"},
            {"id":"b","languageId":"en","text":"Hello","pronunciation":"хэлоу"}]}"""
        runBlocking {
            val created = api.request(connection, "PATCH", path,
                JSONObject().put("revision", 0).put("fields", JSONObject(fields)), "android-book")
            api.request(connection, "PATCH", "$path/phrases/hello",
                JSONObject().put("revision", created.getLong("revision")).put("create", true)
                    .put("phrase", JSONObject(phrase)), "android-phrase")
        }
        ui.runOnIdle {
            model.configure(connection.server, connection.token)
            model.navigate(Page.Travel)
            model.setFolds(mapOf("phrasebook" to true))
        }
        ui.waitUntil(20_000) { ui.onAllNodesWithText("Английский").fetchSemanticsNodes().isNotEmpty() }
        ui.onNodeWithText("Английский").performClick()
        ui.onNodeWithContentDescription("Найти слово, перевод или произношение").performTextInput("хэлоу")
        ui.onNodeWithText("Hello").performScrollTo().assertIsDisplayed()
        ui.waitUntil(10_000) { runBlocking { api.languagePreference(connection).id == "en" } }
        ui.runOnIdle { model.navigate(Page.General) }
        ui.runOnIdle { model.navigate(Page.Travel) }
        ui.waitUntil(10_000) { ui.onAllNodesWithText("Hello").fetchSemanticsNodes().isNotEmpty() }
        ui.onNodeWithText("Merhaba").assertDoesNotExist()
    }

    @Test
    fun pageTitleAndActionsRemainVisibleWithLargeText() {
        ui.runOnIdle {
            model.configure(androidTestConnection.server, androidTestConnection.token)
            model.navigate(Page.General)
        }
        ui.waitUntil(20_000) { model.contentReady }
        val universe = model
        ui.runOnUiThread {
            ui.activity.setContent {
                val density = LocalDensity.current.density
                CompositionLocalProvider(LocalDensity provides Density(density, 2f)) {
                    UniverseTheme { UniverseApp(universe) }
                }
            }
        }
        ui.waitForIdle()
        ui.onNode(
                hasText("General", substring = false) and
                    SemanticsMatcher.keyIsDefined(SemanticsProperties.Heading),
            )
            .assertIsDisplayed()
        ui.onNodeWithText("Свернуть всё").assertIsDisplayed()
        ui.onNodeWithText("Развернуть всё").assertIsDisplayed()
    }

    @Test
    fun searchOpensTheMedicalTimelineEntry() {
        ui.runOnIdle {
            model.configure(androidTestConnection.server, androidTestConnection.token)
            model.navigate(Page.General)
        }
        ui.waitUntil(20_000) { model.contentReady }
        val row =
            model.content.medicine.arr("timeline").first {
                it.str("title") == "Учебный приём"
            }
        ui.onNodeWithContentDescription("Поиск по сайту").performClick()
        ui.onNodeWithContentDescription("Найти на всех страницах").performTextInput("Учебный приём")
        ui.onNodeWithText("Medicine · " + row.str("title")).performClick()
        ui.waitUntil(5000) {
            ui.onAllNodesWithText(row.str("text")).fetchSemanticsNodes().isNotEmpty()
        }
        ui.onNodeWithText(row.str("text")).assertIsDisplayed()
        assertEquals(Page.Medicine, model.page)
    }

}
