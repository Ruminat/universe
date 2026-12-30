package ru.shreklabs.universe.data

import com.sun.net.httpserver.HttpServer
import com.sun.net.httpserver.HttpExchange
import java.net.InetSocketAddress
import java.io.IOException
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import ru.shreklabs.universe.BuildConfig

class ApiTest {
    @Test
    fun canonicalizesOnlyThePreviousHttpsProductionOrigin() {
        assertEquals(
            if (BuildConfig.BUILD_TYPE == "release") PRODUCTION_SERVER else "http://10.0.2.2:8090",
            BuildConfig.DEFAULT_SERVER,
        )
        for (old in listOf(LEGACY_PRODUCTION_SERVER, "$LEGACY_PRODUCTION_SERVER/", "https://UNIVERSE.shrek-labs.ru:443")) {
            assertTrue(isLegacyProduction(old))
            assertEquals(PRODUCTION_SERVER, validateServer(old, false))
        }
        for (other in listOf(
            "http://universe.shrek-labs.ru", "$LEGACY_PRODUCTION_SERVER:8443",
            "$LEGACY_PRODUCTION_SERVER/path", "$LEGACY_PRODUCTION_SERVER?test",
            "$LEGACY_PRODUCTION_SERVER#fragment", "https://user@universe.shrek-labs.ru",
            "https://universe.shrek-labs.ru.example.org", "https://test.shrek-labs.ru",
        )) assertFalse(other, isLegacyProduction(other))
        assertEquals("$LEGACY_PRODUCTION_SERVER:8443", validateServer("$LEGACY_PRODUCTION_SERVER:8443", false))
    }

    @Test
    fun migratesActiveCredentialAndMergesItsQueueWithoutExposingOtherAccounts() {
        val old = Connection(LEGACY_PRODUCTION_SERVER, "old-session")
        val updated = old.copy(server = PRODUCTION_SERVER)
        val other = updated.copy(token = "different-account")
        val saved = mapOf(
            "session.${old.server}" to old.token,
            "session.${updated.server}" to old.token,
            "folds.${old.storageScope}" to """{"values":{"closed":false},"pending":{"old":true}}""",
            "folds.${updated.storageScope}" to """{"pending":{"new":false}}""",
            "vault-blob.${old.storageScope}" to "encrypted-document",
            "vault-blob.${other.storageScope}" to "different-document",
            "vault-device.${old.server}" to "old-key",
        )
        val move = productionSessionChanges(old.server, saved::get, { it }, { it })
        assertFalse(move.needsLogin)
        val changes = move.changes
        assertEquals(old.token, changes["session.${updated.server}"])
        assertTrue(changes.containsKey("session.${old.server}"))
        assertNull(changes["session.${old.server}"])
        assertEquals("encrypted-document", changes["vault-blob.${updated.storageScope}"])
        val folds = JSONObject(changes.getValue("folds.${updated.storageScope}")!!)
        assertFalse(folds.getJSONObject("values").getBoolean("closed"))
        assertTrue(folds.getJSONObject("pending").getBoolean("old"))
        assertFalse(folds.getJSONObject("pending").getBoolean("new"))
        assertFalse(changes.containsKey("vault-blob.${other.storageScope}"))
        assertFalse(changes.containsKey("vault-device.${old.server}"))
        val loggedOut = productionSessionChanges(old.server, { null }, { it }, { it }).changes
        assertTrue(loggedOut.containsKey("session.$PRODUCTION_SERVER"))
        assertNull(loggedOut["session.$PRODUCTION_SERVER"])
        for (legacy in listOf("old-session", "unreadable", null)) {
            val existing = saved + mapOf("session.${updated.server}" to other.token, "session.${old.server}" to legacy)
            val collision = productionSessionChanges(old.server, existing::get, { check(it != "unreadable"); it }, { it })
            assertTrue(collision.needsLogin)
            assertTrue(collision.changes.isEmpty())
        }
        assertThrows(IllegalArgumentException::class.java) {
            productionSessionChanges("https://custom.example", saved::get, { it }, { it })
        }
    }

    @Test
    fun supportsArrayResponsesAndIdempotentWritesWithNoResponseBody() = runBlocking {
        val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        var authorization: String? = null
        var idempotency: String? = null
        server.createContext("/list") { exchange ->
            authorization = exchange.requestHeaders.getFirst("Authorization")
            exchange.json("""[{"id":"synthetic"}]""")
        }
        server.createContext("/write") { exchange ->
            idempotency = exchange.requestHeaders.getFirst("Idempotency-Key")
            exchange.sendResponseHeaders(204, -1)
            exchange.close()
        }
        server.start()
        try {
            val connection = Connection("http://127.0.0.1:${server.address.port}", "fixture-session")
            val api = Api()
            assertEquals("synthetic", api.requestArray(connection, "/list").getJSONObject(0).getString("id"))
            assertEquals(0, api.request(connection, "POST", "/write", JSONObject(), "synthetic-key").length())
            assertEquals("Bearer fixture-session", authorization)
            assertEquals("synthetic-key", idempotency)
        } finally { server.stop(0) }
    }

    @Test
    fun publishesTheSelectedPageWhenAnotherPageFails() = runBlocking {
        val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        server.createContext("/api/v1/content-summary") { exchange ->
            exchange.json("""{"version":"s1","kinds":{"medicine":{"items":[{"id":"medicine","version":"m1"}]},"trip":{"items":[{"id":"trip","version":"t1"}]}}}""")
        }
        server.createContext("/api/v1/content/trip/lookup") { exchange ->
            exchange.json("""{"items":[{"id":"trip","version":"t1","body":{"title":"First trip","from":"2042-01-01"}}]}""")
        }
        server.createContext("/api/v1/content/medicine/lookup") { exchange ->
            exchange.sendResponseHeaders(503, -1)
            exchange.close()
        }
        server.start()
        try {
            val connection = Connection("http://127.0.0.1:${server.address.port}", "fixture-session")
            var displayed: Content? = null
            val result = runCatching {
                Api().refreshContent(connection, null, Page.Travel) { page, content ->
                    if (page == Page.Travel) displayed = content
                }
            }
            assertEquals("First trip", displayed?.trips?.single()?.str("title"))
            assertEquals(503, (result.exceptionOrNull() as ApiException).status)
        } finally { server.stop(0) }
    }

    @Test
    fun refreshOnlyDownloadsChangedRowsAndRetriesAMovingSnapshot() = runBlocking {
        val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        val generation = AtomicInteger(1)
        val tripReads = AtomicInteger()
        val eventReads = AtomicInteger()
        server.createContext("/api/v1/content-summary") { exchange ->
            val current = generation.get()
            val since = exchange.requestURI.query
            if (since == "since=s$current") {
                exchange.json("""{"version":"s$current","unchanged":true}""")
            } else {
                val events = if (current == 4) "[]" else """[{"id":"item","version":"e$current"}]"""
                val medicine = if (current == 5) """[{"id":"medicine","version":"m5"}]""" else "[]"
                exchange.json("""{"version":"s$current","kinds":{"trip":{"items":[{"id":"a+b","version":"t1"}]},"event":{"items":$events},"medicine":{"items":$medicine}}}""")
            }
        }
        server.createContext("/api/v1/content/trip/lookup") { exchange ->
            tripReads.incrementAndGet()
            exchange.json("""{"items":[{"id":"a+b","version":"t1","body":{"id":"legacy","title":"Trip","from":"2026-01-01"}}]}""")
        }
        server.createContext("/api/v1/content/event/lookup") { exchange ->
            eventReads.incrementAndGet()
            generation.compareAndSet(2, 3)
            val version = generation.get()
            exchange.json("""{"items":[{"id":"item","version":"e$version","body":{"tripId":"a+b","item":{"kind":"event","name":"Version $version"}}}]}""")
        }
        server.createContext("/api/v1/content/medicine/lookup") { exchange ->
            exchange.sendResponseHeaders(503, -1)
            exchange.close()
        }
        server.start()
        try {
            val connection = Connection("http://127.0.0.1:${server.address.port}", "fixture-session")
            val api = Api()
            val first = api.refreshContent(connection, null)
            assertEquals("a+b", first.content.trips.single().getString("id"))
            assertEquals("Version 1", first.content.trips.single().arr("items").single().str("name"))
            assertSame(first, api.refreshContent(connection, first))
            assertEquals(1, tripReads.get())
            assertEquals(1, eventReads.get())

            generation.set(2)
            val updated = api.refreshContent(connection, first)
            assertEquals("s3", updated.version)
            assertEquals("Version 3", updated.content.trips.single().arr("items").single().str("name"))
            assertEquals("Version 1", first.content.trips.single().arr("items").single().str("name"))
            assertEquals(1, tripReads.get())
            assertEquals(3, eventReads.get())

            generation.set(4)
            val removed = api.refreshContent(connection, updated)
            assertTrue(removed.content.trips.single().arr("items").isEmpty())
            assertEquals(1, tripReads.get())
            assertEquals(3, eventReads.get())

            generation.set(5)
            val partialPages = mutableListOf<Page>()
            val failed = runCatching {
                api.refreshContent(connection, removed, Page.Travel) { page, _ -> partialPages.add(page) }
            }
            assertEquals(503, (failed.exceptionOrNull() as ApiException).status)
            assertTrue(partialPages.isEmpty())
            assertTrue(removed.content.trips.single().arr("items").isEmpty())
        } finally { server.stop(0) }
    }

    private fun HttpExchange.json(text: String) {
        val body = text.toByteArray()
        sendResponseHeaders(200, body.size.toLong())
        responseBody.use { it.write(body) }
    }

    @Test
    fun loadsASecondAccountWithEmptySections() = runBlocking {
        val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        server.createContext("/api/login/session") { exchange ->
            val body = """{"authenticated":true,"userId":"synthetic-second"}""".toByteArray()
            exchange.sendResponseHeaders(200, body.size.toLong())
            exchange.responseBody.use { it.write(body) }
        }
        server.createContext("/api/v1/content/") { exchange ->
            if (exchange.requestURI.path.removePrefix("/api/v1/content/").contains('/')) {
                exchange.sendResponseHeaders(404, -1)
                exchange.close()
            } else {
                val body = """{"items":[]}""".toByteArray()
                exchange.sendResponseHeaders(200, body.size.toLong())
                exchange.responseBody.use { it.write(body) }
            }
        }
        server.start()
        try {
            val connection = Connection("http://127.0.0.1:${server.address.port}", "second-session")
            val api = Api()
            assertEquals(SessionAccount("synthetic-second", false), api.sessionAccount(connection))
            val content = api.refreshContent(connection, null).content
            assertTrue(content.sections(Page.Medicine).isEmpty())
            assertTrue(content.sections(Page.Random).isEmpty())
            assertTrue(content.sections(Page.Travel).isEmpty())
            assertEquals(listOf("secrets"), content.sections(Page.General).map { it.id })
        } finally { server.stop(0) }
    }

    @Test
    fun sendsSessionAsBearerAndPreservesUnauthorizedStatus() = runBlocking {
        val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        var authorization: String? = null
        var cookie: String? = null
        server.createContext("/api/state") { exchange ->
            authorization = exchange.requestHeaders.getFirst("Authorization")
            cookie = exchange.requestHeaders.getFirst("Cookie")
            val body = "{}".toByteArray()
            exchange.sendResponseHeaders(200, body.size.toLong())
            exchange.responseBody.use { it.write(body) }
        }
        server.createContext("/api/login/logout") { exchange ->
            exchange.sendResponseHeaders(401, -1)
            exchange.close()
        }
        server.start()
        try {
            val connection = Connection("http://127.0.0.1:${server.address.port}", "synthetic-token")
            Api().request(connection, "GET", "/api/state")
            assertEquals("Bearer synthetic-token", authorization)
            assertNull(cookie)
            try {
                Api().request(connection, "POST", "/api/login/logout", JSONObject())
                fail("Expected unauthorized")
            } catch (error: ApiException) {
                assertEquals(401, error.status)
            }
        } finally { server.stop(0) }
    }

    @Test
    fun showsActionableLoginError() = runBlocking {
        val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        server.createContext("/api/login/verify") { exchange ->
            val body = "Неверный код".toByteArray()
            exchange.sendResponseHeaders(401, body.size.toLong())
            exchange.responseBody.use { it.write(body) }
        }
        server.start()
        try {
            try {
                Api().request(Connection("http://127.0.0.1:${server.address.port}"), "POST", "/api/login/verify", JSONObject())
                fail("Expected invalid code")
            } catch (error: IOException) {
                assertEquals("Неверный код", error.message)
            }
        } finally { server.stop(0) }
    }
}
