package ru.shreklabs.universe.vault

import com.sun.net.httpserver.HttpServer
import java.io.File
import java.net.InetSocketAddress
import java.util.concurrent.atomic.AtomicReference
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.yield
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import ru.shreklabs.universe.data.*

class VaultCipherTest {
    @Test
    fun conditionalReadReusesOnlyTheConfirmedVault() {
        val current = JSONObject().put("rev", 3).put("blob", fixture().getString("blob"))
        assertEquals("/api/vault", vaultReadPath(JSONObject()))
        assertEquals("/api/vault?since=3", vaultReadPath(current))
        val confirmed = JSONObject().put("rev", 3).put("unchanged", true)
        assertSame(current, vaultReply(current, confirmed))
        assertThrows(IllegalArgumentException::class.java) {
            vaultReply(current, confirmed.put("rev", 4))
        }
        val updated = vaultReply(current, JSONObject().put("rev", 4).put("blob", "new").put("extra", "ignored"))
        assertEquals("new", updated.getString("blob"))
        assertEquals(2, updated.length())
        val deleted = vaultReply(current, JSONObject().put("rev", 0).put("blob", ""))
        assertEquals("/api/vault", vaultReadPath(deleted))
    }

    @Test
    fun cacheWriteFailureKeepsTheNewPinAndServerRevision() = runBlocking {
        val fixture = fixture()
        val doc = AtomicReference(JSONObject().put("rev", 1).put("blob", fixture.getString("blob")))
        val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        server.createContext("/api/vault") { exchange ->
            val before = doc.get()
            val response = if (exchange.requestMethod == "PUT") {
                val incoming = JSONObject(exchange.requestBody.bufferedReader().use { it.readText() })
                val revision = incoming.getLong("rev")
                if (revision == before.getLong("rev")) {
                    doc.set(incoming.put("rev", revision + 1))
                    200 to JSONObject().put("rev", revision + 1)
                } else 409 to before
            } else 200 to before
            val bytes = response.second.toString().toByteArray()
            exchange.sendResponseHeaders(response.first, bytes.size.toLong())
            exchange.responseBody.use { it.write(bytes) }
        }
        server.start()
        try {
            val connection = Connection("http://127.0.0.1:${server.address.port}")
            val cacheName = "vault-blob.${connection.storageScope}"
            val values = mutableMapOf("vault-device.${connection.server}" to fixture.getString("device"))
            var failCacheWrite = false
            val vault = VaultModel(
                { values[it].orEmpty() },
                { key, value ->
                    check(!(key == cacheName && value.isNotEmpty() && failCacheWrite))
                    if (value.isNotEmpty()) values[key] = value else values.remove(key)
                },
                Api(), connection, this, { 0L },
            )
            vault.unlock(fixture.getString("pin"))
            while (vault.busy) yield()
            assertEquals("open", vault.phase)
            assertNotNull(values[cacheName])
            failCacheWrite = true
            val newPin = "861349"
            assertTrue(vault.changePin(newPin))
            assertEquals(2, doc.get().getInt("rev"))
            assertNull(values[cacheName])
            val updated = JSONObject().put("items", JSONArray().put(JSONObject().put("id", "added")))
            assertTrue(vault.save(updated))
            assertEquals(3, doc.get().getInt("rev"))
            val (session, saved) = VaultCipher.open(doc.get().getString("blob"), newPin, fixture.getString("device"))
            session.destroy()
            assertEquals(jsonValue(updated), jsonValue(saved))
            vault.lock()
        } finally {
            server.stop(0)
        }
    }

    @Test
    fun migratedPinAndDeviceCardsUseIndependentCachesAndTheExistingKey() = runBlocking {
        val source = fixture()
        val pin = "1".repeat(32)
        val device = "2".repeat(32)
        val docs = mutableMapOf(
            pin to JSONObject().put("rev", 7).put("blob", source.getString("blob")),
            device to JSONObject().put("rev", 7).put("blob", source.getString("deviceBlob")),
        )
        val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        server.createContext("/api/v1/cards") { exchange ->
            val id = exchange.requestURI.path.substringAfterLast('/')
            val doc = docs[id]
            val reply = when {
                id == "cards" -> JSONArray().apply {
                    docs.keys.forEach { put(JSONObject().put("id", it).put("kind", if (it == pin) "pin" else "device")) }
                }
                doc == null && exchange.requestMethod == "PUT" -> {
                    check(exchange.requestURI.path == "/api/v1/cards/pin/$id")
                    check(exchange.requestURI.query == "pinRev=0")
                    val body = JSONObject(exchange.requestBody.bufferedReader().use { it.readText() })
                    check(body.getLong("rev") == 0L)
                    docs[id] = body.put("rev", 1)
                    body
                }
                doc == null -> JSONObject().put("rev", 0).put("blob", "")
                exchange.requestMethod == "GET" -> {
                    val rev = doc.getLong("rev")
                    if (exchange.requestURI.query == "since=$rev") JSONObject().put("rev", rev).put("unchanged", true)
                    else doc
                }
                else -> {
                    val body = JSONObject(exchange.requestBody.bufferedReader().use { it.readText() })
                    check(body.getLong("rev") == doc.getLong("rev"))
                    if (exchange.requestMethod == "DELETE") {
                        docs.remove(id)
                        JSONObject()
                    } else {
                        docs[id] = body.put("rev", doc.getLong("rev") + 1)
                        body
                    }
                }
            }
            val bytes = reply.toString().toByteArray()
            exchange.sendResponseHeaders(200, bytes.size.toLong())
            exchange.responseBody.use { it.write(bytes) }
        }
        server.start()
        try {
            val connection = Connection("http://127.0.0.1:${server.address.port}")
            val cache = "vault-blob.${connection.storageScope}"
            val values = mutableMapOf("vault-device.${connection.server}" to source.getString("device"),
                cache to docs.getValue(pin).toString())
            val model = VaultModel({ values[it].orEmpty() }, { k, v -> values[k] = v }, Api(), connection, this, { 0L })
            suspend fun waitFor(phase: String) {
                while (model.busy) yield()
                assertEquals(model.message, phase, model.phase)
            }
            model.start()
            waitFor("locked")
            assertFalse(JSONObject(values.getValue(cache)).has("/api/vault"))
            model.unlock(source.getString("pin"))
            waitFor("open")
            assertEquals(jsonValue(source.getJSONObject("data")), jsonValue(model.data))
            model.select(model.cards.last())
            waitFor("locked")
            model.unlock("")
            waitFor("open")
            assertEquals(jsonValue(source.getJSONObject("data")), jsonValue(model.data))
            assertTrue(model.save(JSONObject().put("items", JSONArray())))
            val saved = VaultCipher.openDevice(docs.getValue(device).getString("blob"), source.getString("device"))
            assertEquals(0, saved.second.getJSONArray("items").length())
            saved.first.destroy()
            model.deleteCard()
            waitFor("locked")
            assertEquals(listOf(pin), docs.keys.toList())
            assertEquals(pin, model.selected.id)
            model.unlock(source.getString("pin"))
            waitFor("open")
            assertEquals(jsonValue(source.getJSONObject("data")), jsonValue(model.data))
            model.deleteCard()
            waitFor("setup")
            assertTrue(docs.isEmpty())
            model.create("4321")
            waitFor("open")
            assertEquals(listOf(model.selected.id), docs.keys.toList())
            assertTrue(model.selected.endpoint.startsWith("/api/v1/cards/pin/"))
            model.lock()
            model.unlock("4321")
            waitFor("open")
            model.lock()
        } finally {
            server.stop(0)
        }
    }

    @Test
    fun removingAGroupSplicesChildrenInPlaceWhenSaving() {
        val base = JSONObject("""{"items":[{"id":"a"},{"id":"g","items":[{"id":"x"},{"id":"y"}]},{"id":"z"}]}""")
        val draft = JSONObject(base.toString())
        assertTrue(VaultTree.dissolveGroup(draft.getJSONArray("items"), "g"))
        val merged = VaultTree.merge(base, draft, JSONObject(base.toString()))
        assertTrue(merged.conflicts.isEmpty())
        val items = merged.data.getJSONArray("items")
        assertEquals(listOf("a", "x", "y", "z"), (0 until items.length()).map { items.getJSONObject(it).getString("id") })
    }

    private fun jsonValue(value: Any?): Any? =
        when (value) {
            is JSONObject -> value.keys().asSequence().associateWith { jsonValue(value.get(it)) }
            is org.json.JSONArray -> (0 until value.length()).map { jsonValue(value.get(it)) }
            JSONObject.NULL -> null
            else -> value
        }

    private fun fixture() =
        javaClass.getResourceAsStream("/web-vault.json")!!.bufferedReader().use {
            JSONObject(it.readText())
        }

    @Test
    fun decryptsExistingWebEnvelope() {
        val fixture = fixture()
        val (session, data) =
            VaultCipher.open(
                fixture.getString("blob"),
                fixture.getString("pin"),
                fixture.getString("device"),
            )
        assertEquals(jsonValue(fixture.getJSONObject("data")), jsonValue(data))
        assertEquals(600_000, session.iter)
        session.destroy()
        assertTrue(session.key.all { it == 0.toByte() })
    }

    @Test
    fun sameOwnerCanOpenAnExistingVaultWithThePreMigrationKeyAfterEmailSignIn() {
        val fixture = fixture()
        val blob = fixture.getString("blob")
        val fingerprint = JSONObject(blob).getString("dk")
        val old = LEGACY_PRODUCTION_SERVER
        val session = Connection(PRODUCTION_SERVER, "new-email-session")
        val owner = SessionAccount("verified-owner", true)
        val guest = SessionAccount("verified-guest", false)
        val historical = "vault-device.$old"
        val saved = mutableMapOf(
            "$historical.pending" to fixture.getString("device"),
            "vault-device.${storageDigest("${session.server}\naccount:${owner.userId}")}" to VaultCipher.newDevice(),
        )
        fun key(account: SessionAccount?, connection: Connection = session) = matchingVaultDeviceKey(
            fingerprint, vaultDeviceKeyNames(connection, account, listOf(old)), { saved[it].orEmpty() },
        )?.second
        assertNull(key(null))
        assertNull(key(guest))
        assertNull(key(owner, session.copy(server = "https://other.example")))
        val (opened, plain) = VaultCipher.open(blob, fixture.getString("pin"), key(owner)!!)
        assertEquals(jsonValue(fixture.getJSONObject("data")), jsonValue(plain))
        opened.destroy()
        saved["vault-device.${storageDigest("$old\naccount:${guest.userId}")}.device.$fingerprint"] =
            fixture.getString("device")
        assertEquals(fixture.getString("device"), key(guest))
        assertNull(key(SessionAccount("another-guest", false)))
    }

    @Test
    fun rejectsWrongPinAndTamperedCiphertext() {
        val f = fixture()
        assertThrows(WrongPin::class.java) {
            VaultCipher.open(f.getString("blob"), "000000", f.getString("device"))
        }
        val env = JSONObject(f.getString("blob"))
        val ciphertext = VaultCipher.decode(env.getString("ct"))
        ciphertext[0] = (ciphertext[0].toInt() xor 1).toByte()
        env.put("ct", VaultCipher.encode(ciphertext))
        assertThrows(WrongPin::class.java) {
            VaultCipher.open(env.toString(), f.getString("pin"), f.getString("device"))
        }
    }

    @Test
    fun webDecryptsAndroidEnvelope() {
        val f = fixture()
        val session = VaultCipher.create(f.getString("pin"), f.getString("device"))
        val sealed = VaultCipher.seal(session, f.getJSONObject("data"))
        assertNotEquals(sealed, VaultCipher.seal(session, f.getJSONObject("data")))
        val file = File.createTempFile("universe-interop-", ".json")
        try {
            file.writeText(f.put("blob", sealed).toString())
            val result =
                ProcessBuilder(
                        "node",
                        File(System.getProperty("universe.root"), "scripts/check-vault-interop.mjs")
                            .absolutePath,
                        file.absolutePath,
                    )
                    .redirectErrorStream(true)
                    .start()
            val output = result.inputStream.bufferedReader().readText()
            assertEquals(output, 0, result.waitFor())
        } finally {
            file.delete()
            session.destroy()
        }
    }

    @Test
    fun deviceMismatchAndInvalidEnvelopeFailBeforeDecrypt() {
        val f = fixture()
        assertThrows(IllegalArgumentException::class.java) {
            VaultCipher.open(f.getString("blob"), f.getString("pin"), VaultCipher.newDevice())
        }
        val env = JSONObject(f.getString("blob")).put("iter", 0)
        assertThrows(IllegalArgumentException::class.java) {
            VaultCipher.open(env.toString(), f.getString("pin"), f.getString("device"))
        }
    }

    @Test
    fun nestedTreeMovePreservesFields() {
        val data = fixture().getJSONObject("data")
        val items = data.getJSONArray("items")
        val secret = VaultTree.detach(items, "secret")!!
        VaultTree.insert(items, null, secret)
        assertEquals(2, items.length())
        assertEquals(
            "2030-01",
            VaultTree.find(items, "secret")!!.getJSONArray("fields")
                .getJSONObject(0)
                .getString("value"),
        )
        assertEquals(0, VaultTree.find(items, "group")!!.getJSONArray("items").length())
    }

    @Test
    fun newPinUsesTheWebInputLimit() {
        val device = fixture().getString("device")
        assertThrows(IllegalArgumentException::class.java) { VaultCipher.create("123", device) }
        assertThrows(IllegalArgumentException::class.java) {
            VaultCipher.create("1234567890123", device)
        }
        val session = VaultCipher.create("123456789012", device)
        assertEquals(12, session.pinLength)
        session.destroy()
    }

    private fun secret(id: String, value: String = id): JSONObject =
        JSONObject().put("id", id).put("name", id).put("value", value)

    private fun document(vararg nodes: JSONObject): JSONObject =
        JSONObject().put("items", JSONArray(nodes.toList()))

    @Test
    fun editingInPlacePreservesOrderAndMovingPreservesTheWholeNode() {
        val group = JSONObject().put("id", "g").put("name", "group").put("items", JSONArray())
        val data = document(secret("a"), secret("b"), group)
        val items = data.getJSONArray("items")
        VaultTree.update(items, null, secret("a", "edited"))
        assertEquals(
            listOf("a", "b", "g"),
            (0 until items.length()).map { items.getJSONObject(it).getString("id") },
        )
        VaultTree.update(
            items,
            "g",
            secret("a", "moved").put("fields", JSONArray().put(secret("field"))),
        )
        assertEquals(2, items.length())
        assertEquals("moved", VaultTree.find(items, "a")!!.getString("value"))
        assertEquals(1, VaultTree.find(items, "a")!!.getJSONArray("fields").length())
    }

    @Test
    fun conflictRebasePreservesIndependentRemoteChangesAndAdditions() {
        val base = document(secret("a"), secret("b"))
        val draft = document(secret("a", "local"), secret("b"))
        val fresh = document(secret("a"), secret("b", "remote"), secret("c"))
        val merged = VaultTree.merge(base, draft, fresh)
        assertTrue(merged.conflicts.isEmpty())
        assertEquals(
            "local",
            VaultTree.find(merged.data.getJSONArray("items"), "a")!!.getString("value"),
        )
        assertEquals(
            "remote",
            VaultTree.find(merged.data.getJSONArray("items"), "b")!!.getString("value"),
        )
        assertNotNull(VaultTree.find(merged.data.getJSONArray("items"), "c"))
        assertEquals("a", base.getJSONArray("items").getJSONObject(0).getString("value"))
    }

    @Test
    fun overlappingFieldsRequireAnExplicitOverrideAndKeepOtherRemoteFields() {
        val base = document(secret("a"), secret("b"))
        val draft = document(secret("a", "local"), secret("b"))
        val fresh =
            document(secret("a", "remote").put("name", "remote title"), secret("b", "remote b"))
        val blocked = VaultTree.merge(base, draft, fresh)
        assertEquals(listOf("a"), blocked.conflicts)
        assertEquals(
            "remote",
            blocked.data.getJSONArray("items").getJSONObject(0).getString("value"),
        )
        val confirmed = VaultTree.merge(base, draft, fresh, overwrite = true)
        val items = confirmed.data.getJSONArray("items")
        assertEquals("local", VaultTree.find(items, "a")!!.getString("value"))
        assertEquals("remote title", VaultTree.find(items, "a")!!.getString("name"))
        assertEquals("remote b", VaultTree.find(items, "b")!!.getString("value"))
    }

    @Test
    fun groupDraftKeepsRemoteSecretEditsAndPromotesNewChildrenOfRemovedGroups() {
        fun group(vararg nodes: JSONObject) =
            JSONObject().put("id", "g").put("name", "group").put("items", JSONArray(nodes.toList()))
        val base = document(group(secret("a")), secret("b"))
        val draft = document(secret("b"), secret("a"))
        val fresh = document(group(secret("a", "remote"), secret("c")), secret("b"))
        val merged = VaultTree.merge(base, draft, fresh)
        assertTrue(merged.conflicts.isEmpty())
        val items = merged.data.getJSONArray("items")
        assertNull(VaultTree.find(items, "g"))
        assertEquals(3, items.length())
        assertEquals("remote", VaultTree.find(items, "a")!!.getString("value"))
        assertNotNull(VaultTree.find(items, "c"))
    }

    @Test
    fun concurrentDeletionDoesNotResurrectAnUneditedSecret() {
        val base = document(secret("a"), secret("b"))
        val merged =
            VaultTree.merge(
                base,
                document(secret("a"), secret("b", "local")),
                document(secret("b")),
            )
        assertTrue(merged.conflicts.isEmpty())
        assertNull(VaultTree.find(merged.data.getJSONArray("items"), "a"))
        val deletedDuringEdit =
            VaultTree.merge(
                base,
                document(secret("a", "local"), secret("b")),
                document(secret("b")),
            )
        assertFalse(deletedDuringEdit.conflicts.isEmpty())
    }

    @Test
    fun aDraftCanMoveIntoAGroupAddedByTheRemoteClient() {
        val base = document(secret("a"))
        val fresh =
            document(
                secret("a"),
                JSONObject()
                    .put("id", "new-group")
                    .put("name", "New")
                    .put("items", JSONArray().put(secret("remote-child"))),
            )
        val draft = JSONObject(base.toString())
        VaultTree.includeGroup(
            draft.getJSONArray("items"),
            "new-group",
            fresh.getJSONArray("items"),
        )
        VaultTree.update(draft.getJSONArray("items"), "new-group", secret("a", "local"))
        val merged = VaultTree.merge(base, draft, fresh)
        assertTrue(merged.conflicts.isEmpty())
        val children =
            VaultTree.find(merged.data.getJSONArray("items"), "new-group")!!.getJSONArray("items")
        assertNotNull(VaultTree.find(children, "a"))
        assertNotNull(VaultTree.find(children, "remote-child"))
    }
}
