package ru.shreklabs.universe.data

import java.net.URLEncoder
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONArray
import org.json.JSONObject

private val singletonKinds = listOf("billing", "medicine", "naming", "politics")
private const val firstPageHeadStart = 200L
private val pageKinds = mapOf(
    Page.General to listOf("billing", "document"),
    Page.Medicine to listOf("medicine"),
    Page.Travel to listOf("trip", "event", "phrasebook"),
    Page.Catalog to listOf("catalog"),
    Page.Random to listOf("politics", "naming"),
)

internal data class VersionedContent(val id: String, val version: String, val body: JSONObject)

internal data class ContentSnapshot(
    val version: String,
    val records: Map<String, List<VersionedContent>>,
    val content: Content,
)

private class ContentChanged : Exception()

internal suspend fun Api.refreshContent(
    connection: Connection,
    previous: ContentSnapshot?,
    firstPage: Page = Page.General,
    onPage: suspend (Page, Content) -> Unit = { _, _ -> },
): ContentSnapshot {
    return try {
        readContentSnapshot(connection, previous, firstPage, onPage)
    } catch (_: ContentChanged) {
        readContentSnapshot(connection, previous, firstPage, onPage)
    }
}

private suspend fun Api.readContentSnapshot(
    connection: Connection,
    previous: ContentSnapshot?,
    firstPage: Page,
    onPage: suspend (Page, Content) -> Unit,
): ContentSnapshot = coroutineScope {
    val version = previous?.version.orEmpty()
    val suffix = if (version.isEmpty()) "" else "?since=${URLEncoder.encode(version, "UTF-8")}"
    val summary = try {
        request(connection, "GET", "/api/v1/content-summary$suffix")
    } catch (error: ApiException) {
        if (error.status != 404) throw error
        return@coroutineScope ContentSnapshot("", emptyMap(), loadContent(connection))
    }
    val nextVersion = summary.str("version")
    if (summary.optBoolean("unchanged")) {
        check(previous != null && nextVersion.isNotEmpty() && nextVersion == version)
        return@coroutineScope previous
    }
    val kinds = summary.getJSONObject("kinds")
    val supportsPhrasebook = summary.obj("capabilities").optBoolean("phrasebook")
    suspend fun readKind(kind: String): List<VersionedContent> {
        val cards = kinds.optJSONObject(kind)?.getJSONArray("items").objects()
            .filter { kind !in singletonKinds && kind != "phrasebook" || it.getString("id") == kind }
        val cached = previous?.records?.get(kind).orEmpty().associateBy { it.id }
        val missing = cards.filter { cached[it.getString("id")]?.version != it.getString("version") }
        val downloaded = missing.chunked(50).flatMap { batch ->
            val body = JSONObject().put("ids", JSONArray(batch.map { it.getString("id") }))
            request(connection, "POST", "/api/v1/content/$kind/lookup", body).getJSONArray("items").objects().map {
                VersionedContent(it.getString("id"), it.getString("version"), it.getJSONObject("body"))
            }
        }.associateBy { it.id }
        return cards.map { card ->
            val id = card.getString("id")
            val expected = card.getString("version")
            downloaded[id]?.takeIf { it.version == expected }
                ?: cached[id]?.takeIf { it.version == expected }
                ?: throw ContentChanged()
        }
    }

    data class LoadedPage(val records: Map<String, List<VersionedContent>>, val content: Content)

    suspend fun readPage(page: Page): Result<LoadedPage> = try {
        val records = coroutineScope {
            pageKinds.getValue(page).filter { it != "phrasebook" || supportsPhrasebook }
                .associateWith { kind -> async { readKind(kind) } }
                .mapValues { it.value.await() }
        }
        val content = if (previous != null && previous.content.supportsPhrasebook == supportsPhrasebook &&
            records.all { (kind, items) -> previous.records[kind] == items })
            previous.content
        else records.toContent(supportsPhrasebook)
        if (previous == null) onPage(page, content)
        Result.success(LoadedPage(records, content))
    } catch (error: Exception) {
        if (error is CancellationException || error is ContentChanged || error is ApiException && error.requiresLogin)
            throw error
        Result.failure(error)
    }

    val first = async { readPage(firstPage) }
    withTimeoutOrNull(firstPageHeadStart) { first.join() }
    val rest = Page.entries.filter { it != firstPage }.associateWith { page -> async { readPage(page) } }
    val sections = (rest + (firstPage to first)).mapValues { it.value.await() }
        .mapValues { it.value.getOrThrow() }
    val records = sections.values.flatMap { it.records.entries }.associate { it.toPair() }
    if (previous != null && records == previous.records && previous.content.supportsPhrasebook == supportsPhrasebook)
        return@coroutineScope previous.copy(version = nextVersion)
    ContentSnapshot(nextVersion, records, Content.fromPages(sections.mapValues { it.value.content }))
}

private fun Map<String, List<VersionedContent>>.toContent(supportsPhrasebook: Boolean): Content {
    val root = JSONObject()
    for (kind in singletonKinds) root.put(kind, get(kind)?.firstOrNull()?.body ?: JSONObject())
    root.put("docs", documentTree(get("document").orEmpty().map { it.body }))
    root.put("catalog", JSONArray(get("catalog").orEmpty().map { it.body.deepCopy().put("id", it.id) }))
    root.put("supportsPhrasebook", supportsPhrasebook)
    root.put("phrasebook", get("phrasebook")?.firstOrNull()?.body)
    val trips = get("trip").orEmpty().map { it.body.deepCopy().put("id", it.id) }
    val events = get("event").orEmpty().map { it.body }
    root.put("travel", withTripEvents(trips, events))
    return Content(root)
}

suspend fun Api.loadContent(connection: Connection): Content = coroutineScope {
    val root = JSONObject()
    val sections = singletonKinds.associateWith { kind ->
        async {
            try {
                request(connection, "GET", "/api/v1/content/$kind/$kind").getJSONObject("body")
            } catch (error: ApiException) {
                if (error.status != 404) throw error
                JSONObject()
            }
        }
    }
    val documents = async { documentTree(contentBodies(connection, "document")) }
    val trips = async { contentBodies(connection, "trip") }
    val events = async { contentBodies(connection, "event") }
    val catalog = async {
        try {
            contentBodies(connection, "catalog")
        } catch (error: ApiException) {
            if (error.status != 400 && error.status != 404) throw error
            emptyList()
        }
    }
    for ((kind, section) in sections) root.put(kind, section.await())
    root.put("docs", documents.await())
    root.put("travel", withTripEvents(trips.await(), events.await()))
    root.put("catalog", JSONArray(catalog.await()))
    Content(root)
}

private fun withTripEvents(trips: List<JSONObject>, events: List<JSONObject>): JSONArray {
    val byTrip = events.groupBy { it.getString("tripId") }
    return JSONArray(trips.map { trip ->
        val items = byTrip[trip.getString("id")].orEmpty().map { it.getJSONObject("item") }
        trip.put("items", JSONArray(items))
    })
}

private suspend fun Api.contentBodies(connection: Connection, kind: String): List<JSONObject> =
    buildList {
        val visited = mutableSetOf<String>()
        var cursor = ""
        do {
            check(visited.add(cursor)) { "Сервер повторил страницу контента" }
            val suffix = if (cursor.isEmpty()) "" else "&cursor=${URLEncoder.encode(cursor, "UTF-8")}"
            val page = request(connection, "GET", "/api/v1/content/$kind?limit=50$suffix")
            for (record in page.getJSONArray("items").objects()) {
                val body = record.getJSONObject("body")
                if (kind in listOf("catalog", "trip") && record.has("id")) body.put("id", record.getString("id"))
                add(body)
            }
            cursor = page.str("nextCursor")
        } while (cursor.isNotEmpty())
    }
