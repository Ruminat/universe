package ru.shreklabs.universe.data

import com.sun.net.httpserver.HttpServer
import java.net.InetSocketAddress
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class ContentApiTest {
    @Test
    fun loadsCatalogAndAdvertisedPhrasebookAndRemovesStaleData() = runBlocking {
        val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        var enabled = true
        val catalog = """{"id":"group","version":"g1","body":{"title":"Модели","entries":[
            {"id":"sample","title":"Модель","specs":[{"label":"Длина","value":"12 см"}]}]}}"""
        val book = """{"id":"phrasebook","version":"b1","body":{"baseLanguageTag":"ru","languages":[]}}"""
        server.createContext("/api/v1/content-summary") { exchange ->
            val summary = if (enabled) """{"version":"v1","capabilities":{"phrasebook":true},"kinds":{
                "catalog":{"items":[{"id":"group","version":"g1"}]},
                "phrasebook":{"items":[{"id":"phrasebook","version":"b1"}]}}}"""
                else """{"version":"v2","capabilities":{"phrasebook":false},"kinds":{}}"""
            val bytes = summary.toByteArray()
            exchange.sendResponseHeaders(200, bytes.size.toLong())
            exchange.responseBody.use { it.write(bytes) }
        }
        for ((kind, item) in mapOf("catalog" to catalog, "phrasebook" to book)) {
            server.createContext("/api/v1/content/$kind/lookup") { exchange ->
                val bytes = """{"items":[$item]}""".toByteArray()
                exchange.sendResponseHeaders(200, bytes.size.toLong())
                exchange.responseBody.use { it.write(bytes) }
            }
        }
        server.start()
        try {
            val connection = Connection("http://127.0.0.1:${server.address.port}")
            val api = Api()
            val first = api.refreshContent(connection, null)
            val card = first.content.sections(Page.Catalog).single()
            assertEquals(catalogFoldKey("group", "sample"), card.id)
            assertEquals("Модели", card.heading)
            assertEquals("catalog.sample", card.legacyId)
            val hit = first.content.searchIndex().single { it.title == "Длина" }
            assertEquals(listOf(card.id), hit.folds)
            assertEquals("${card.id}.spec.0", hit.target)
            assertEquals("12 см", hit.detail)
            assertEquals("phrasebook", first.content.sections(Page.Travel).single().id)
            assertEquals("ru", first.content.phrasebook.str("baseLanguageTag"))
            enabled = false
            val removed = api.refreshContent(connection, first)
            assertTrue(removed.content.sections(Page.Catalog).isEmpty())
            assertTrue(removed.content.sections(Page.Travel).isEmpty())
            assertEquals(0, removed.content.phrasebook.length())
        } finally {
            server.stop(0)
        }
    }

    @Test
    fun catalogFoldKeyMatchesWebAcrossUnicodeAndRepeatedEntryIds() {
        assertEquals("catalog:b26868387e7ffb5e4caa58ae9dac6d7dd957123b34c533a7ec597a59737cb51a",
            catalogFoldKey("кат/гория", "образец•🌞"))
        assertNotEquals(catalogFoldKey("g1", "item"), catalogFoldKey("g2", "item"))
    }

    @Test
    fun phraseSearchMatchesSelectedLanguageWordMeaningAndUnstressedPronunciation() {
        val book = JSONObject("""{"baseLanguageTag":"ru","phrases":[{"meaning":"Свет","variants":[
            {"languageId":"tr","text":"IŞIK","pronunciation":"ышы́к"},
            {"languageId":"tr","text":"LAMBA","pronunciation":"лампа"},
            {"languageId":"en","text":"lamp","pronunciation":"лэмп"}]}]}""")
        val tr = JSONObject("""{"id":"tr","tag":"tr"}""")
        for (query in listOf("ышык", "ışık", "СВЕТ"))
            assertEquals("IŞIK", phraseResults(book, tr, query).single().shown.first().str("text"))
        assertEquals("LAMBA", phraseResults(book, tr, "").single().more.single().str("text"))
        assertTrue(phraseResults(book, tr, "лэмп").isEmpty())
    }

    @Test
    fun timelineOnlyAccountDoesNotIndexPhantomBillingOrDocuments() {
        val content = Content(JSONObject("""{"medicine":{"timeline":[{"date":"2020-03-01","title":"Test"}]}}"""))
        assertEquals(listOf("med.history"), content.sections(Page.Medicine).map { it.id })
        assertEquals(listOf("secrets"), content.sections(Page.General).map { it.id })
        assertFalse(content.searchIndex().any { it.page == Page.General })
    }
}
