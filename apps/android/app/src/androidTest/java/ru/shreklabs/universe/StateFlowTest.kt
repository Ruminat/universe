package ru.shreklabs.universe

import android.content.Context
import android.os.Build
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.rule.GrantPermissionRule
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import ru.shreklabs.universe.data.*

class StateFlowTest {
    @get:Rule
    val permissions: GrantPermissionRule =
        GrantPermissionRule.grant(
            *if (Build.VERSION.SDK_INT >= 37) arrayOf("android.permission.ACCESS_LOCAL_NETWORK")
            else emptyArray(),
        )

    @Test
    fun upgradeMovesLegacyQueueIntoTheExistingSession() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val connection = Connection("https://upgrade.example.invalid", "previous-session")
        val secure = SecureStorage(context)
        val legacy = context.getSharedPreferences("folds.${storageDigest(connection.server)}", Context.MODE_PRIVATE)
        assertTrue(legacy.edit().putString("values", """{"files":false}""")
            .putString("pending", """{"files":true}""").commit())

        val other = FoldState(secure, connection.copy(token = "another-session"), Api())
        other.migrate(context, belongsToSession = false)
        assertTrue(legacy.all.isNotEmpty())
        assertFalse(other.open("files"))
        FoldState(secure, connection, Api()).migrate(context, belongsToSession = true)
        val restarted = FoldState(secure, connection, Api())
        assertTrue(restarted.open("files"))
        assertTrue(legacy.all.isEmpty())
        assertFalse(FoldState(secure, connection.copy(token = "another-session"), Api()).open("files"))
        restarted.close(clear = true)
    }

    @Test
    fun offlineEditsSurviveRestartAndMergeWithRemoteState() = runBlocking {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val connection = androidTestConnection
        val api = Api()
        val secure = SecureStorage(context)
        val offline = connection.copy(server = "http://10.0.2.2:18092")
        val before = FoldState(secure, offline, api)
        before.set(mapOf("test.offline" to true))
        before.sync()
        assertTrue(before.offline)
        val restoredOffline = FoldState(secure, offline, api)
        assertTrue(restoredOffline.open("test.offline"))
        val restored = FoldState(secure, connection, api)
        assertFalse(restored.open("test.offline"))
        restored.set(mapOf("test.offline" to true))
        val restarted = FoldState(secure, connection, api)
        assertTrue(restarted.open("test.offline"))
        api.request(connection, "PATCH", "/api/state", JSONObject().put("test.remote", true))
        restarted.sync()
        assertFalse(restarted.offline)
        assertTrue(restarted.open("test.remote"))
        assertTrue(api.request(connection, "GET", "/api/state").getBoolean("test.offline"))
        api.request(connection, "PATCH", "/api/state", JSONObject().put("test.offline", false))
        restarted.sync()
        assertFalse(restarted.open("test.offline"))
        restarted.close(clear = true)
        restoredOffline.close(clear = true)
    }
}
