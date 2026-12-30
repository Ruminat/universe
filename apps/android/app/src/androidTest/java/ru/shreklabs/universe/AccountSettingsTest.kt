package ru.shreklabs.universe

import android.os.Build
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.rule.GrantPermissionRule
import org.junit.Rule
import org.junit.Test

class AccountSettingsTest {
    @get:Rule(order = 0)
    val permissions: GrantPermissionRule = GrantPermissionRule.grant(
        *if (Build.VERSION.SDK_INT >= 37) arrayOf("android.permission.ACCESS_LOCAL_NETWORK") else emptyArray(),
    )
    @get:Rule(order = 1) val ui = createAndroidComposeRule<MainActivity>()

    @Test
    fun administratorCanAddAndRemoveAnInvitation() {
        val email = "android-settings@example.invalid"
        ui.runOnIdle {
            val model = ViewModelProvider(ui.activity)[UniverseModel::class.java]
            model.configure(androidTestConnection.server, androidTestConnection.token)
        }
        ui.onNodeWithContentDescription("Открыть навигацию").performClick()
        ui.onNodeWithText("Подключение").performClick()
        ui.onNodeWithText("Настройки аккаунта").performClick()
        ui.waitUntil(20_000) { ui.onAllNodesWithText("Белый список пуст.").fetchSemanticsNodes().isNotEmpty() }
        ui.onNodeWithContentDescription("Почта нового пользователя").performScrollTo().performTextInput(email)
        ui.onNodeWithText("Разрешить вход").performScrollTo().performClick()
        ui.waitUntil(20_000) { ui.onAllNodesWithText("Удалить").fetchSemanticsNodes().isNotEmpty() }
        ui.onNodeWithText(email).performScrollTo().assertIsDisplayed()
        ui.onNodeWithText("Удалить").performScrollTo().performClick()
        ui.waitUntil(20_000) { ui.onAllNodesWithText("Белый список пуст.").fetchSemanticsNodes().isNotEmpty() }
        ui.onNodeWithText(email).assertDoesNotExist()
    }
}
