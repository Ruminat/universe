package ru.shreklabs.universe

import android.os.Build
import android.view.WindowManager
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import androidx.test.rule.GrantPermissionRule
import java.net.InetAddress
import java.net.ServerSocket
import java.net.SocketException
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import ru.shreklabs.universe.data.*
import ru.shreklabs.universe.vault.VaultCipher
import ru.shreklabs.universe.vault.VaultTree
import ru.shreklabs.universe.vault.SecretDraft
import ru.shreklabs.universe.vault.SecretTemplate

class VaultFlowTest {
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
    fun freshInstallationImportsAnExistingVaultLinkAndOpensItWithTheOriginalPin() {
        val pin = "047294"
        val deviceKey = VaultCipher.newDevice()
        val session = VaultCipher.create(pin, deviceKey)
        val content = JSONObject("""{"items":[{"id":"existing","name":"Из старого сейфа","value":"fixture-value"}]}""")
        val blob = try { VaultCipher.seal(session, content) } finally { session.destroy() }
        val serverDocument = JSONObject().put("rev", 7).put("blob", blob)
        val token = java.util.UUID.randomUUID().toString()
        DelayedVaultApi(serverDocument, token, vaultExpanded = false).use { server ->
            val connection = Connection(server.origin, token)
            ui.runOnIdle {
                model.configure(connection.server, connection.token)
                model.navigate(Page.General)
            }
            ui.waitUntil(20_000) { model.contentReady && model.state.status == "Синхронизировано" }
            ui.runOnIdle {
                assertFalse(model.state.open("secrets"))
                assertEquals(0, server.vaultReads.get())
            }
            ui.onNodeWithText("Секреты").performScrollTo().performClick()
            ui.waitUntil(20_000) { model.vault.phase == "import" && model.state.open("secrets") }
            ui.runOnIdle {
                assertTrue(model.vault.deviceKey().isEmpty())
                assertNull(model.vault.data)
            }

            ui.onNodeWithContentDescription("Ключ устройства или ссылка").performScrollTo()
                .performTextInput("$PRODUCTION_SERVER/#vault-key=$deviceKey")
            ui.onNodeWithText("Сохранить ключ").performScrollTo().performClick()
            ui.waitUntil(5_000) { model.vault.phase == "locked" }
            ui.onNodeWithContentDescription("Пин").performScrollTo().performTextInput(pin)
            ui.waitUntil(30_000) { model.vault.phase == "open" }
            ui.onNodeWithText("Из старого сейфа").assertExists()
            ui.runOnIdle {
                assertEquals("fixture-value", model.vault.data!!.getJSONArray("items").getJSONObject(0).str("value"))
                model.vault.lock()
            }
            val after = runBlocking { model.api.request(connection, "GET", "/api/vault") }
            assertEquals(7, after.getInt("rev"))
            assertTrue(blob == after.getString("blob"))
        }
    }

    @Test
    fun templatesKeepEnteredValuesAndFieldOrderCanBeRestored() {
        val draft = SecretDraft(JSONObject(), null, JSONObject())
        draft.useTemplate(SecretTemplate.Card)
        val cvc = draft.fields.value.first { it.str("name") == "CVC" }
        assertTrue(cvc.getBoolean("hidden"))
        cvc.put("value", "012")
        draft.useTemplate(SecretTemplate.Account)
        assertEquals("012", draft.fields.value.first().str("value"))
        assertFalse(draft.fields.value.any { it.str("name") == "Банк" })
        draft.moveField(0, 1)
        draft.removeField(1)
        assertFalse(draft.fields.value.any { it.str("name") == "CVC" })
        draft.restoreField()
        assertEquals(cvc.str("id"), draft.fields.value[1].str("id"))
    }

    @Test
    fun latePutCannotAdvanceTheRevisionOfAReopenedSession() {
        DelayedVaultApi().use { server ->
            ui.runOnIdle {
                model.configure(server.origin, "")
                model.navigate(Page.General)
                model.vault.start()
            }
            val vault = model.vault
            ui.waitUntil(20_000) { vault.phase == "setup" && !vault.busy }
            ui.runOnIdle { vault.create("123456") }
            ui.waitUntil(30_000) { vault.phase == "open" && !vault.busy }
            ui.runOnIdle {
                vault.showKey = false
                val key = vault.deviceKey()
                val keyName = "vault-device.${server.origin}"
                assertEquals(
                    key,
                    model.secure.read("$keyName.device.${VaultCipher.fingerprint(key)}"),
                )
                model.secure.write(keyName, VaultCipher.newDevice())
                model.secure.write("$keyName.pending", VaultCipher.newDevice())
                assertEquals(key, vault.deviceKey())
            }
            val base =
                JSONObject()
                    .put(
                        "items",
                        JSONArray()
                            .put(JSONObject().put("id", "a").put("name", "a").put("value", "a"))
                            .put(JSONObject().put("id", "b").put("name", "b").put("value", "b")),
                    )
            runBlocking { assertTrue(withContext(Dispatchers.Main) { vault.save(base) }) }
            val deleted = base.deepCopy()
            VaultTree.detach(deleted.getJSONArray("items"), "a")
            val oldResult = CompletableDeferred<Boolean>()
            server.delayNextPut = true
            ui.runOnIdle { model.viewModelScope.launch { oldResult.complete(vault.save(deleted)) } }
            ui.waitUntil(10_000) { server.putStarted.count == 0L }
            ui.runOnIdle {
                vault.lock()
                vault.unlock("123456")
            }
            ui.waitUntil(30_000) { vault.phase == "open" && !vault.busy }
            assertNotNull(VaultTree.find(vault.data!!.getJSONArray("items"), "a"))
            server.releasePut.countDown()
            runBlocking { assertFalse(oldResult.await()) }
            val local = base.deepCopy()
            VaultTree.find(local.getJSONArray("items"), "b")!!.put("value", "changed after unlock")
            runBlocking {
                assertFalse(withContext(Dispatchers.Main) { vault.save(local, base = base) })
                assertTrue(withContext(Dispatchers.Main) { vault.save(local, base = base) })
            }
            assertNull(VaultTree.find(vault.data!!.getJSONArray("items"), "a"))
            assertEquals(
                "changed after unlock",
                VaultTree.find(vault.data!!.getJSONArray("items"), "b")!!.str("value"),
            )
            ui.runOnIdle { vault.lock() }
        }
    }

    @Test
    fun realApiEncryptionConflictAndLocking() {
        ui.runOnIdle {
            model.configure(androidTestConnection.server, androidTestConnection.token)
            model.navigate(Page.General)
            model.setFolds(mapOf("secrets" to true))
            model.vault.start()
        }
        ui.waitUntil(20_000) { model.vault.phase == "setup" && !model.vault.busy }
        ui.runOnIdle { model.vault.create("123456") }
        ui.waitUntil(30_000) { model.vault.phase == "open" && !model.vault.busy }
        val vault = model.vault
        ui.waitForIdle()
        ui.runOnIdle {
            assertTrue(
                ui.activity.window.attributes.flags and WindowManager.LayoutParams.FLAG_SECURE != 0,
            )
            vault.showKey = false
        }
        val plain =
            JSONObject()
                .put(
                    "items",
                    JSONArray()
                        .put(
                            JSONObject()
                                .put("id", "synthetic")
                                .put("name", "Тест совместимости")
                                .put("value", "test-only-value"),
                        ),
                )
        runBlocking {
            assertTrue(withContext(Dispatchers.Main) { vault.save(plain) })
            val stored = model.api.request(model.connection, "GET", model.vault.selected.endpoint)
            assertFalse(stored.toString().contains("test-only-value"))
            assertEquals(
                "test-only-value",
                VaultCipher.open(stored.str("blob"), "123456", vault.deviceKey())
                    .second
                    .getJSONArray("items")
                    .getJSONObject(0)
                    .str("value"),
            )
            assertTrue(withContext(Dispatchers.Main) { vault.changePin("654321") })
            val updated = model.api.request(model.connection, "GET", model.vault.selected.endpoint)
            assertEquals(6, JSONObject(updated.str("blob")).getInt("pl"))
            val (remoteSession, remoteData) =
                VaultCipher.open(updated.str("blob"), "654321", vault.deviceKey())
            remoteData
                .getJSONArray("items")
                .put(
                    JSONObject()
                        .put("id", "remote")
                        .put("name", "С другого устройства")
                        .put("value", "remote-only"),
                )
            updated.put("blob", VaultCipher.seal(remoteSession, remoteData))
            remoteSession.destroy()
            model.api.request(model.connection, "PUT", model.vault.selected.endpoint, updated)
            assertFalse(withContext(Dispatchers.Main) { vault.save(plain) })
            assertFalse(vault.conflict)
            assertNotNull(vault.data)
            assertTrue(withContext(Dispatchers.Main) { vault.save(plain, base = plain) })
            assertNotNull(VaultTree.find(vault.data!!.getJSONArray("items"), "remote"))
        }
        ui.runOnIdle {
            vault.lock()
            vault.start()
        }
        ui.waitUntil(15_000) { vault.phase == "locked" && !vault.busy }
        ui.runOnIdle { vault.unlock("123456") }
        ui.waitUntil(30_000) { !vault.busy }
        assertNull(vault.data)
        assertEquals("Неверный пин", vault.message)
        ui.runOnIdle { vault.unlock("654321") }
        ui.waitUntil(30_000) { vault.phase == "open" && !vault.busy }
        assertEquals(
            "test-only-value",
            vault.data!!.getJSONArray("items").getJSONObject(0).str("value"),
        )
        ui.onNodeWithContentDescription("Добавить секрет").performScrollTo().performClick()
        ui.onNodeWithContentDescription("Название").performTextInput("Черновик после поворота")
        ui.onNodeWithContentDescription("Значение").performTextInput("draft-only-value")
        ui.activityRule.scenario.recreate()
        ui.waitForIdle()
        assertSame(vault, model.vault)
        assertNotNull(model.vault.data)
        ui.onNodeWithText("Новый секрет").assertExists()
        ui.onNodeWithContentDescription("Название").assertTextEquals("Черновик после поворота")
        assertEquals("draft-only-value", vault.editing.value!!.value.value)
        ui.runOnIdle { model.navigate(Page.Medicine) }
        ui.waitForIdle()
        assertNull(vault.data)
        assertNull(vault.editing.value)
        ui.runOnIdle {
            assertEquals(
                0,
                ui.activity.window.attributes.flags and WindowManager.LayoutParams.FLAG_SECURE,
            )
        }
    }
}

private class DelayedVaultApi(
    initial: JSONObject = JSONObject().put("rev", 0).put("blob", ""),
    private val token: String? = null,
    private var vaultExpanded: Boolean = true,
) : AutoCloseable {
    private val server = ServerSocket(0, 16, InetAddress.getByName("127.0.0.1"))
    private val workers = Executors.newCachedThreadPool()
    private val monitor = Any()
    private var doc = initial.deepCopy()
    private var cardId = "secrets"
    @Volatile var delayNextPut = false
    val putStarted = CountDownLatch(1)
    val releasePut = CountDownLatch(1)
    val vaultReads = AtomicInteger()
    val origin = "http://127.0.0.1:${server.localPort}"

    init {
        workers.execute {
            while (!server.isClosed) {
                val socket =
                    try {
                        server.accept()
                    } catch (_: java.io.IOException) {
                        break
                    }
                workers.execute {
                    socket.use {
                        val reader = socket.getInputStream().bufferedReader()
                        val request = reader.readLine()?.split(' ') ?: return@use
                        var length = 0
                        var authorization = ""
                        while (true) {
                            val line = reader.readLine() ?: break
                            if (line.isEmpty()) break
                            if (line.startsWith("Content-Length:", true))
                                length = line.substringAfter(':').trim().toInt()
                            if (line.startsWith("Authorization:", true))
                                authorization = line.substringAfter(':').trim()
                        }
                        val body = CharArray(length)
                        var read = 0
                        while (read < length) {
                            val count = reader.read(body, read, length - read)
                            if (count < 0) break
                            read += count
                        }
                        val delayed = request[0] == "PUT" && delayNextPut
                        if (delayed) {
                            delayNextPut = false
                            putStarted.countDown()
                            check(releasePut.await(45, TimeUnit.SECONDS))
                        }
                        var status = 200
                        val response =
                            synchronized(monitor) {
                                    if (token != null && authorization != "Bearer $token") {
                                        status = 401
                                        JSONObject()
                                    } else if (token != null && request[1] == "/api/login/session") {
                                        JSONObject().put("authenticated", true).put("userId", "synthetic-owner")
                                    } else if (request[1] == "/api/state" && token != null) {
                                        if (request[0] == "PATCH") vaultExpanded = JSONObject(String(body)).getBoolean("secrets")
                                        JSONObject().put("secrets", vaultExpanded)
                                    } else if (token != null && request[1].startsWith("/api/v1/content-summary")) {
                                        JSONObject().put("version", "1").put("kinds", JSONObject())
                                    } else if (request[1] == "/api/v1/cards") {
                                        val cards = JSONArray()
                                        if (doc.getLong("rev") > 0)
                                            cards.put(JSONObject().put("id", cardId).put("kind", "pin"))
                                        cards
                                    } else if (request[1].substringBefore('?') != "/api/vault" &&
                                        !request[1].startsWith("/api/v1/cards/pin/")) JSONObject()
                                    else if (request[0] == "PUT") {
                                        val next = JSONObject(String(body))
                                        if (next.getLong("rev") != doc.getLong("rev")) {
                                            status = 409
                                            doc.deepCopy()
                                        } else {
                                            if (request[1].startsWith("/api/v1/cards/pin/"))
                                                cardId = request[1].substringBefore('?').substringAfterLast('/')
                                            doc = next.put("rev", doc.getLong("rev") + 1)
                                            JSONObject().put("rev", doc.getLong("rev"))
                                        }
                                    } else {
                                        vaultReads.incrementAndGet()
                                        doc.deepCopy()
                                    }
                                }
                                .toString()
                                .toByteArray(Charsets.UTF_8)
                        val headers =
                            "HTTP/1.1 $status Result\r\nContent-Type: application/json\r\nContent-Length: ${response.size}\r\nConnection: close\r\n\r\n"
                        try {
                            socket.getOutputStream().apply {
                                write(headers.toByteArray(Charsets.US_ASCII))
                                write(response)
                                flush()
                            }
                        } catch (failure: SocketException) {
                            // The blocked write may outlive the client's read timeout.
                            if (!delayed) throw failure
                        }
                    }
                }
            }
        }
    }

    override fun close() {
        releasePut.countDown()
        server.close()
        workers.shutdownNow()
    }
}
