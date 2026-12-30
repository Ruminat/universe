package ru.shreklabs.universe.data

import java.net.URI
import java.time.LocalDate
import java.time.temporal.ChronoUnit
import kotlin.math.abs
import org.json.JSONArray
import org.json.JSONObject

fun JSONObject.str(key: String): String = if (isNull(key)) "" else optString(key)

fun JSONObject.obj(key: String): JSONObject = optJSONObject(key) ?: JSONObject()

fun JSONObject.arr(key: String): List<JSONObject> = optJSONArray(key).objects()

fun JSONArray?.objects(): List<JSONObject> =
    if (this == null) emptyList() else (0 until length()).mapNotNull { optJSONObject(it) }

fun JSONObject.strings(key: String): List<String> =
    optJSONArray(key)?.let { a -> (0 until a.length()).map { a.getString(it) } } ?: emptyList()

fun JSONObject.deepCopy(): JSONObject = JSONObject(toString())

class Content private constructor(
    val medicine: JSONObject,
    val billing: JSONObject,
    val politics: JSONObject,
    val naming: JSONObject,
    val docs: JSONObject,
    val trips: List<JSONObject>,
    val catalog: List<JSONObject>,
    val supportsPhrasebook: Boolean,
    val phrasebook: JSONObject,
    val labs: List<Lab> = medicine.arr("labDates").let { dates -> medicine.arr("labs").map { Lab(it, dates) } },
) {
    constructor(root: JSONObject = JSONObject()) : this(
        root.obj("medicine"), root.obj("billing"), root.obj("politics"), root.obj("naming"),
        root.obj("docs"), root.arr("travel").sortedByDescending { it.str("from") },
        root.arr("catalog"), root.optBoolean("supportsPhrasebook"), root.obj("phrasebook"),
    )

    companion object {
        fun fromPages(pages: Map<Page, Content>): Content {
            val general = pages.getValue(Page.General)
            val medicine = pages.getValue(Page.Medicine)
            val random = pages.getValue(Page.Random)
            val travel = pages.getValue(Page.Travel)
            return Content(medicine.medicine, general.billing, random.politics, random.naming,
                general.docs, travel.trips, pages.getValue(Page.Catalog).catalog,
                travel.supportsPhrasebook, travel.phrasebook, medicine.labs)
        }
    }
}

private val months =
    listOf("янв", "фев", "мар", "апр", "мая", "июн", "июл", "авг", "сен", "окт", "ноя", "дек")

fun date(iso: String, year: Boolean = true): String {
    val p = iso.split('-')
    val month = p.getOrNull(1)?.toIntOrNull() ?: return iso
    if (month !in 1..12) return iso
    val day = p.getOrNull(2)?.toIntOrNull()
    return if (day == null) "${if (month == 5) "май" else months[month - 1]} ${p[0]}"
    else "$day ${months[month - 1]}${if (year) " ${p[0]}" else ""}"
}

fun dateRange(from: String, to: String): String {
    if (to.isEmpty()) return "с ${date(from, false)}"
    if (from == to) return date(from, false)
    if (from.take(4) != to.take(4)) return "${date(from)} – ${date(to)}"
    if (from.take(7) != to.take(7)) return "${date(from, false)} – ${date(to, false)}"
    return "${from.takeLast(2).toInt()}–${date(to, false)}"
}

fun number(value: Double): String =
    (if (value == value.toLong().toDouble()) value.toLong().toString() else value.toString())
        .replace('.', ',')

fun plural(value: Long, one: String, few: String, many: String): String {
    val n = abs(value)
    return "$value ${if (n % 10 == 1L && n % 100 != 11L) one else if (n % 10 in 2..4 && n % 100 !in 12..14) few else many}"
}

fun days(from: String, to: String): Long =
    ChronoUnit.DAYS.between(LocalDate.parse(from), LocalDate.parse(to))

fun countdownDays(iso: String, now: java.time.ZonedDateTime = java.time.ZonedDateTime.now()): Long {
    val end = LocalDate.parse(iso).atTime(23, 59, 59).atZone(now.zone)
    return kotlin.math.ceil(java.time.Duration.between(now, end).toMillis() / 86_400_000.0).toLong()
}

internal fun isExternalLink(value: String): Boolean = runCatching {
    val uri = URI(value)
    when (uri.scheme?.lowercase()) {
        "https", "http" -> !uri.host.isNullOrEmpty() && uri.userInfo == null
        "tel" -> uri.schemeSpecificPart.matches(Regex("\\+?[0-9]+"))
        else -> false
    }
}.getOrDefault(false)

fun travelDocuments(item: JSONObject): List<JSONObject> =
    if (item.str("kind") == "hotel" || item.str("kind") == "flight") item.arr("documents") else emptyList()

internal fun routeMap(item: JSONObject, end: String): String =
    item.str("${end}Map").ifEmpty {
        if (item.str("kind") == "flight" && item.str(end).trimEnd().endsWith("(AUH)", ignoreCase = true))
            "https://yandex.com/maps/org/zayed_international_airport/161019466653/"
        else ""
    }

internal val allowedTripColors =
    setOf("blue", "teal", "green", "yellow", "orange", "red", "purple", "lightblue", "plain")

internal val defaultTripAccents =
    listOf("teal", "blue", "orange", "yellow", "green", "purple", "lightblue")

fun tripColor(trip: JSONObject): String? =
    trip.str("color").trim().lowercase().takeIf { it in allowedTripColors }

fun tripIcon(trip: JSONObject): String? =
    trip.str("icon").trim().lowercase().ifEmpty { null }

fun lastDay(trip: JSONObject): String =
    trip.str("to").ifEmpty {
        (listOf(trip.str("from")) +
                trip.arr("items").flatMap {
                    listOf(
                        it.str("date"),
                        it.str("arrDate"),
                        if (it.str("kind") == "hotel") it.str("to") else "",
                    )
                })
            .max()
    }

fun defaultTrip(trips: List<JSONObject>, today: String): String? {
    var pick: JSONObject? = null
    for (trip in trips) {
        if (today > lastDay(trip)) continue
        if (today >= trip.str("from") || pick == null || pick.str("from") > today) pick = trip
    }
    return (pick ?: trips.firstOrNull())?.str("id")
}

data class LabCell(val value: Double, val lo: Double?, val hi: Double?) {
    val state: String
        get() =
            if (lo != null && value < lo) "low" else if (hi != null && value > hi) "high" else "ok"
}

class Lab(val raw: JSONObject, dates: List<JSONObject>) {
    val cells = dates.map { d ->
        val value = raw.obj("values").opt(d.str("key"))
        when (value) {
            is Number -> LabCell(value.toDouble(), raw.limit("lo"), raw.limit("hi"))
            is JSONObject ->
                LabCell(
                    value.getDouble("v"),
                    value.limit("lo") ?: raw.limit("lo"),
                    value.limit("hi") ?: raw.limit("hi"),
                )
            null -> null
            else -> null
        }
    }
    val latest = cells.filterNotNull().lastOrNull()
    val flagged = latest?.state?.let { it != "ok" } ?: false
    val trend: String
        get() {
            val filled = cells.filterNotNull()
            if (filled.size < 2) return ""
            val a = filled.last().value
            val b = filled[filled.lastIndex - 1].value
            return if (a > b) "↗" else if (a < b) "↘" else "→"
        }
}

fun JSONObject.limit(key: String): Double? =
    if (isNull(key)) null else optDouble(key).takeUnless { it.isNaN() }
