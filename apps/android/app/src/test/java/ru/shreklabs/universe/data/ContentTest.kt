package ru.shreklabs.universe.data

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class ContentTest {
    @Test
    fun searchUsesEveryWordAndPrioritizesTitlesWhileVaultStaysOutsideIndex() {
        val card = SearchHit(Page.Travel, listOf("trip"), "trip", "Перелёт", "Токио")
        val item = SearchHit(Page.Travel, listOf("trip"), "trip.1", "Маршрут", "Токио и перелёт")
        assertEquals(listOf(card, item), searchHits(listOf(item, card), "  ТОКИО перелет "))
        assertTrue(searchHits(listOf(card), "Токио Казань").isEmpty())
        val data = Content(JSONObject("""{"vault":{"title":"private-marker"},"secrets":[{"text":"private-marker"}]}"""))
        assertTrue(searchHits(data.searchIndex(), "private-marker").isEmpty())
        assertTrue(searchHits(data.searchIndex(), "секреты").isEmpty())
    }

    @Test
    fun externalLinksUseWebOrDialerTargets() {
        assertTrue(isExternalLink("https://drive.google.com/file/d/test/view"))
        assertTrue(isExternalLink("tel:+12345"))
        assertFalse(isExternalLink("file:///private/data"))
        assertFalse(isExternalLink("intent://open"))
        assertFalse(isExternalLink("https://example.test@other.test/"))
    }

    @Test
    fun searchTargetsNestedMedicalRows() {
        val stool = stoolSearchHit(2, JSONObject("""{"name":"Item","a":"old","b":"new"}"""))
        assertEquals(listOf("med.gi", "med.gi.stool"), stool.folds)
        assertEquals("med.gi.stool.2", stool.target)
        assertTrue(stool.detail.contains("new"))
    }

    @Test
    fun medicalPdfSearchOpensTimelineWhenOriginalDocumentsCardIsAbsent() {
        val data = JSONObject(
            """{"medicine":{
                "timeline":[
                    {"title":"Первый приём","date":"2026-06-01","document":"Результаты.pdf"},
                    {"title":"Контрольный приём","date":"2026-06-02"}
                ],
                "newDriveDocuments":[
                    {"name":"Результаты.pdf","date":"2026-06-01","url":"https://example.test/results.pdf"},
                    {"name":"Архив.pdf","date":"2026-05-01","url":"https://example.test/archive.pdf"}
                ]
            }}""",
        )
        val content = Content(data)
        assertEquals(listOf("med.history"), content.sections(Page.Medicine).map { it.id })
        val hit = searchHits(content.searchIndex(), "Результаты.pdf").single()
        assertEquals(Page.Medicine, hit.page)
        assertEquals(listOf("med.history"), hit.folds)
        assertEquals("med.history.item.1", hit.target)
        assertTrue(searchHits(content.searchIndex(), "Архив.pdf").isEmpty())

        data.getJSONObject("medicine").put("kidney", JSONObject())
        val archiveIndex = Content(data).searchIndex()
        val archived = searchHits(archiveIndex, "Результаты.pdf").single()
        assertEquals(listOf("med.files"), archived.folds)
        assertEquals("med.files.document.0", archived.target)
        assertEquals("med.files.document.1", searchHits(archiveIndex, "Архив.pdf").single().target)
    }

    @Test
    fun travelSearchIncludesDisplayedNumbersTimesAndDates() {
        val trip = JSONObject("""{"id":"test"}""")
        val flight =
            travelSearchHit(
                trip,
                3,
                JSONObject(
                    """{"kind":"flight","from":"A","to":"B","date":"2026-07-10","arrDate":"2026-07-11","number":"MU 260","dep":"23:00","arr":"02:00"}""",
                ),
            )
        assertEquals("travel.test.3", flight.target)
        for (text in listOf("MU 260", "23:00", "02:00", "10 июл", "11 июл")) {
            assertTrue(text, flight.detail.contains(text))
        }
        val hotel =
            travelSearchHit(
                trip,
                4,
                JSONObject(
                    """{"kind":"hotel","name":"Hotel","date":"2026-07-10","to":"2026-07-12"}""",
                ),
            )
        assertTrue(hotel.detail.contains("12 июл"))
    }

    @Test
    fun hotelDocumentsAreVisibleAndSearchableAndExplicitMapsTakePrecedence() {
        val hotel = JSONObject("""{"kind":"hotel","name":"Hotel","date":"2026-07-10","to":"2026-07-12",
            "documents":[{"label":"Ваучер","url":"https://example.test/reservation"}]}""")
        assertEquals("https://example.test/reservation", travelDocuments(hotel).single().str("url"))
        assertTrue(travelSearchHit(JSONObject().put("id", "trip"), 0, hotel).detail.contains("Ваучер"))
        val flight = JSONObject().put("kind", "flight").put("to", "Абу-Даби (AUH)")
        assertTrue(routeMap(flight, "to").startsWith("https://yandex.com/maps/"))
        flight.put("toMap", "https://example.test/airport")
        assertEquals("https://example.test/airport", routeMap(flight, "to"))
    }

    @Test
    fun editsMadeDuringSyncRemainPendingEvenAfterToggleBack() {
        val pending = PendingState()
        pending.record(mapOf("files" to true))
        val first = pending.snapshot()
        pending.record(mapOf("files" to false))
        pending.record(mapOf("files" to true))
        pending.acknowledge(first.second)
        assertEquals(mapOf("files" to true), pending.values)
        pending.acknowledge(pending.snapshot().second)
        assertTrue(pending.values.isEmpty())
    }

    @Test
    fun laboratorySpecificReferencesOverrideRowReferences() {
        val lab =
            Lab(
                JSONObject("""{"lo":2,"hi":4,"values":{"old":{"v":5,"hi":6},"new":5}}"""),
                listOf(JSONObject().put("key", "old"), JSONObject().put("key", "new")),
            )
        assertEquals("ok", lab.cells[0]!!.state)
        assertEquals("high", lab.cells[1]!!.state)
        assertTrue(lab.flagged)
        assertEquals("→", lab.trend)
    }

    @Test
    fun picksOngoingThenNearestTripAndUsesLastHotelDate() {
        val future =
            JSONObject(
                """{"id":"future","from":"2030-03-01","to":null,"items":[{"kind":"hotel","date":"2030-03-01","to":"2030-03-08"}]}""",
            )
        val ongoing =
            JSONObject("""{"id":"now","from":"2030-02-01","to":"2030-02-10","items":[]}""")
        assertEquals("2030-03-08", lastDay(future))
        assertEquals("now", defaultTrip(listOf(future, ongoing), "2030-02-05"))
        assertEquals("future", defaultTrip(listOf(future, ongoing), "2030-02-11"))
    }

    @Test
    fun travelSectionsResolveExplicitAndAlternatingColorsAndIcons() {
        val data = JSONObject(
            """{"travel":[
                {"id":"a","title":"Токио","summary":"Осень","from":"2026-10-01","to":"2026-10-10","color":"purple","icon":"airplane"},
                {"id":"b","title":"Альпы","summary":"Лыжи","from":"2026-02-01","to":"2026-02-07"},
                {"id":"c","title":"Казань","summary":"Выходные","from":"2026-01-10","to":"2026-01-12","color":"invalid"},
                {"id":"d","title":"Прогулка","summary":"","from":"2025-05-01","to":"2025-05-02","items":[{"kind":"flight"}]}
            ]}""",
        )
        val sections = Content(data).sections(Page.Travel, "2026-06-01")
        assertEquals("purple", sections[0].tone)
        assertEquals("airplane", sections[0].icon)
        assertTrue(sections[1].tone in defaultTripAccents)
        assertNotEquals(sections[0].tone, sections[1].tone)
        assertEquals("mountains", sections[1].icon)
        assertTrue(sections[2].tone in defaultTripAccents)
        assertNotEquals(sections[1].tone, sections[2].tone)
        assertEquals("buildings", sections[2].icon)
        assertTrue(sections[3].tone in defaultTripAccents)
        assertEquals("flight", sections[3].icon)
    }

    @Test
    fun localCalendarDatesAndFormattingMatchWeb() {
        assertEquals(1, days("2026-03-29", "2026-03-30"))
        assertEquals("28 дек 2025 – 3 янв 2026", dateRange("2025-12-28", "2026-01-03"))
        assertEquals("10–12 июл", dateRange("2026-07-10", "2026-07-12"))
        assertEquals("с 22 ноя", dateRange("2026-11-22", ""))
        assertEquals("21 день", plural(21, "день", "дня", "дней"))
        assertEquals("11 дней", plural(11, "день", "дня", "дней"))
    }

    @Test
    fun countdownIncludesLastDayLikeTheWeb() {
        val now = java.time.ZonedDateTime.parse("2026-11-15T22:00:00+03:00")
        assertEquals(16, countdownDays("2026-11-30", now))
        assertEquals(1, countdownDays("2026-11-15", now))
        assertEquals(-1, countdownDays("2026-11-13", now))
    }

    @Test
    fun serverValidationRejectsUnsafeCredentialsAndNonLocalHttp() {
        assertEquals("https://example.com", validateServer("https://example.com/", false))
        assertEquals("http://10.0.2.2:18091", validateServer("http://10.0.2.2:18091", true))
        for (url in
            listOf(
                "http://example.com",
                "https://user:password@example.com",
                "https://example.com/path",
                "file:///tmp",
            )) assertThrows(Exception::class.java) { validateServer(url, true) }
        assertThrows(Exception::class.java) { validateServer("http://10.0.2.2:18091", false) }
    }
}
