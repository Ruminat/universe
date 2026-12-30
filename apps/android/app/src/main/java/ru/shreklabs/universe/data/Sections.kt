package ru.shreklabs.universe.data

import java.time.LocalDate
import org.json.JSONObject

@Suppress("EnumEntryName")
enum class Page(val description: String, val icon: String) {
    General("Документы и повседневные дела", "general"),
    Medicine("Здоровье, анализы и назначения", "medicine"),
    Travel("Поездки, маршруты и жильё", "travel"),
    Catalog("Характеристики для сравнения", "catalog"),
    Random("Заметки, взгляды и правила", "random"),
}

data class Section(
    val id: String,
    val title: String,
    val summary: String = "",
    val tone: String = "plain",
    val defaultOpen: Boolean = false,
    val date: String = "",
    val count: Int? = null,
    val heading: String = "",
    val record: JSONObject? = null,
    val legacyId: String? = null,
    val icon: String? = null,
)

fun Content.sections(page: Page, today: String = LocalDate.now().toString()): List<Section> =
    when (page) {
        Page.General ->
            listOf(
                Section("billing", "Billing Address", billing.str("summary"), "orange"),
                Section(
                    "files",
                    "Документы",
                    "${plural(docs.optLong("total"), "файл", "файла", "файлов")} в ${docs.arr("tops").size} папках",
                    "yellow",
                ),
                Section("secrets", "Секреты", tone = "red"),
            ).filterNot {
                it.id == "billing" && billing.length() == 0 || it.id == "files" && docs.optLong("total") == 0L
            }
        Page.Medicine ->
            if (medicine.length() == 0) emptyList() else listOf(
                Section(
                    "med.history",
                    "История здоровья",
                    "Приёмы, обследования и анализы · новые сверху",
                    defaultOpen = true,
                    count = medicine.arr("timeline").size,
                ),
                Section(
                    "med.meds",
                    "Назначения и образ жизни",
                    "Последний приём " + date(medicine.obj("recentCare").str("date")),
                ),
                Section(
                    "med.kidney",
                    "Почка и надпочечник",
                    medicine.obj("kidney").arr("studies").maxByOrNull { it.str("date") }
                        ?.let { "${it.str("kind")} · ${date(it.str("date"))}" }.orEmpty(),
                    "orange",
                ),
                Section(
                    "med.teeth",
                    "Зубы",
                    plural(medicine.arr("teeth").size.toLong(), "обследование", "обследования", "обследований"),
                    "green",
                ),
                Section("med.gi", "ЖКТ", medicine.obj("gi").arr("diagnoses").firstOrNull()?.str("text").orEmpty(), "yellow"),
                Section(
                    "med.labs",
                    "Анализы",
                    labs.count { it.flagged }.toString() + " вне нормы из " + labs.size,
                    "blue",
                ),
                Section(
                    "med.thirst",
                    "Жажда",
                    medicine.obj("thirst").arr("days").takeIf { it.isNotEmpty() }
                        ?.let { "~${number(kotlin.math.round(it.map { day -> day.getDouble("total") }.average()) / 1000)} л в сутки" }.orEmpty(),
                    "teal",
                ),
                Section("med.allergy", "Аллергия", medicine.obj("allergy").arr("items").take(4).joinToString { it.str("name") }, "purple"),
                Section(
                    "med.insurance",
                    "Страховка",
                    "ДМС " + medicine.obj("insurance").obj("current").str("company") + " до " + date(medicine.obj("insurance").obj("current").str("to")),
                ),
                Section(
                    "med.files",
                    "Исходные документы",
                    medicine.arr("newDriveDocuments").size.toString() + " PDF на Google Drive · архив",
                ),
            ).let { cards ->
                if (!medicine.has("kidney")) cards.take(1)
                else {
                    fun latest(rows: List<JSONObject>, key: String = "date") = rows.maxOfOrNull { it.str(key) }.orEmpty()
                    val timeline = medicine.arr("timeline")
                    val dates = mapOf(
                        "med.meds" to medicine.obj("recentCare").str("date"),
                        "med.kidney" to latest(timeline.filter { it.str("topic") == "kidney" }),
                        "med.teeth" to latest(medicine.arr("teeth")),
                        "med.gi" to latest(timeline.filter { it.str("topic") == "gi" }),
                        "med.labs" to latest(medicine.arr("labDates"), "key"),
                        "med.thirst" to latest(medicine.obj("thirst").arr("days")),
                        "med.allergy" to medicine.obj("allergy").str("date"),
                    )
                    val details = cards.filter { it.id in dates }.sortedByDescending { dates.getValue(it.id) }
                    cards.take(1) + details.mapIndexed { i, card ->
                        if (i == 0) card.copy(heading = "Подробности по темам") else card
                    } + cards.takeLast(2).map { card ->
                        if (card.id == "med.insurance") card.copy(heading = "Справочная информация") else card
                    }
                }
            }
        Page.Catalog -> catalog.flatMap { group ->
            group.arr("entries").mapIndexed { i, entry ->
                Section(
                    catalogFoldKey(group.str("id"), entry.str("id")),
                    entry.str("title"), entry.str("summary"), defaultOpen = true,
                    heading = if (i == 0) group.str("title") else "",
                    record = entry, legacyId = "catalog.${entry.str("id")}",
                )
            }
        }
        Page.Random ->
            listOf(
                Section("politics", "Политические взгляды", politics.str("summary"), "teal", true),
                Section(
                    "naming",
                    "Имена файлов",
                    "Как называть файлы и папки на Google Drive",
                    "teal",
                ),
            ).filterNot { it.id == "politics" && politics.length() == 0 || it.id == "naming" && naming.length() == 0 }
        Page.Travel -> {
            val defaultId = defaultTrip(trips, today)
            var previousYear = ""
            var previousTone: String? = null
            val tripSections = trips.map { trip ->
                val year = trip.str("from").take(4)
                val sameYear = year == previousYear
                val tone = resolveTripTone(trip, if (sameYear) previousTone else null)
                previousYear = year
                previousTone = tone
                Section(
                    tripFoldKey(trip.str("id")),
                    trip.str("title"),
                    trip.str("summary"),
                    tone,
                    trip.str("id") == defaultId,
                    dateRange(trip.str("from"), trip.str("to")),
                    heading = if (sameYear) "" else year,
                    record = trip,
                    icon = resolveTripIcon(trip),
                )
            }
            (if (supportsPhrasebook) listOf(Section("phrasebook", "Phrasebook", "Слова и произношение", "teal")) else emptyList()) +
                tripSections
        }
    }

private fun resolveTripTone(trip: JSONObject, previousToneInYear: String?): String {
    tripColor(trip)?.let { return it }
    val seed = trip.str("id").ifEmpty { trip.str("title") }
    var index = (seed.hashCode() and 0x7fffffff) % defaultTripAccents.size
    if (defaultTripAccents[index] == previousToneInYear) {
        index = (index + 1) % defaultTripAccents.size
    }
    return defaultTripAccents[index]
}

private fun resolveTripIcon(trip: JSONObject): String {
    tripIcon(trip)?.let { return it }
    val hay = normalizeSearch("${trip.str("title")} ${trip.str("summary")}")
    val words = hay.split(Regex("[^\\p{L}\\p{N}-]+")).filter(String::isNotEmpty)
    fun hasWord(vararg prefixes: String) = words.any { w -> prefixes.any(w::startsWith) }
    fun hasExact(vararg exact: String) = words.any { it in exact }
    return when {
        hasWord("горн", "альп", "кавказ", "архыз", "домбай", "эльбрус", "хибин", "алтай", "лыж", "mountain", "alp", "ski") ||
            hasExact("горы", "горах", "горам") || hay.contains("красная поляна") || hay.contains("роза хутор") -> "mountains"
        hasWord("остров", "бали", "пхукет", "самуи", "мальдив", "кипр", "крит", "шри-ланк", "тенерифе", "island", "bali", "phuket") -> "island"
        hasWord("морск", "пляж", "сочи", "антал", "дуба", "абу-даби", "егип", "турц", "таиланд", "отпуск", "beach", "resort", "dubai") ||
            hasExact("море", "моря", "морю", "sea", "sun") -> "sun"
        hasWord("сапсан", "ласточк", "train", "rail") || hasExact("поезд", "поезде", "поездом", "жд") -> "train"
        hasWord("автобус") || hasExact("bus") -> "bus"
        hasWord("круиз", "паром", "яхт", "теплоход", "корабл", "boat", "ferry", "cruise") -> "boat"
        hasWord("автомобил", "машин", "роудтрип", "roadtrip") || hasExact("авто", "car", "road", "drive") -> "car"
        hasWord("командировк", "конференц", "business") || hasExact("work") -> "suitcase"
        hasWord("москв", "питер", "петербург", "казан", "токио", "лондон", "париж", "стамбул", "берлин", "праг", "барселон", "нью-йорк", "сеул", "сингапур", "гонконг", "шанха", "пекин", "ереван", "тбилис", "баку", "алмат", "ташкент", "минск", "город", "столиц", "city") ||
            hasExact("рим", "риме", "рима") -> "buildings"
        trip.arr("items").any { it.str("kind") == "flight" } -> "flight"
        else -> "compass"
    }
}

fun Content.foldKeys(page: Page): List<String> =
    sections(page).map { it.id } +
        when (page) {
            Page.General -> docs.arr("tops").map { "files.${it.str("name")}" }
            Page.Medicine ->
                listOf(
                    "med.kidney.bosniak",
                    "med.kidney.other",
                    "med.gi.stool",
                    "med.meds.risks",
                    "med.meds.lifestyle",
                ) +
                    medicine.obj("kidney").arr("consults").map {
                        "med.kidney.consult.${it.str("id")}"
                    } +
                    medicine.arr("files").map { "med.files.${it.str("id")}" }
            Page.Random ->
                listOf("naming.examples") +
                    politics.arr("sections").map { "politics.${it.str("id")}" }
            Page.Travel, Page.Catalog -> emptyList()
        }

fun normalizeSearch(text: String): String = text.lowercase().replace('ё', 'е')

data class SearchHit(
    val page: Page,
    val folds: List<String>,
    val target: String,
    val title: String,
    val detail: String,
)

internal fun searchHits(index: List<SearchHit>, query: String): List<SearchHit> {
    val words = normalizeSearch(query).trim().split(Regex("\\s+")).filter(String::isNotEmpty)
    if (words.isEmpty()) return emptyList()
    fun wordStart(text: String, at: Int): Boolean =
        at == 0 || text[at - 1].isWhitespace() || text[at - 1] in "(«\"'-—–·.,/"
    return index.mapNotNull { hit ->
        val title = normalizeSearch(hit.title)
        val hay = title + " " + normalizeSearch(hit.detail)
        var score = if (hit.target == hit.folds.lastOrNull()) 1 else 0
        for (word in words) {
            val at = hay.indexOf(word)
            if (at < 0) return@mapNotNull null
            val inTitle = title.indexOf(word)
            score += when {
                inTitle < 0 -> 4
                wordStart(title, inTitle) -> 8
                else -> 6
            }
            if (wordStart(hay, at)) score++
        }
        hit to score
    }.sortedWith(compareByDescending<Pair<SearchHit, Int>> { it.second }.thenBy { it.first.title.length })
        .map { it.first }
}

fun travelSearchHit(trip: JSONObject, index: Int, row: JSONObject): SearchHit {
    val id = tripFoldKey(trip.str("id"))
    return SearchHit(
        Page.Travel,
        listOf(id),
        "$id.$index",
        row.str("name").ifEmpty {
            row.str("title").ifEmpty { "${row.str("from")} → ${row.str("to")}" }
        },
        listOf("date", "note", "carrier", "city", "number", "dep", "arr", "time", "arrDate", "to")
            .joinToString(" ") { row.str(it) } +
            " " +
            listOf("date", "arrDate").joinToString(" ") { date(row.str(it)) } +
            (if (row.str("kind") == "hotel") " ${date(row.str("to"))}" else "") +
            " " + travelDocuments(row).joinToString(" ") { it.str("label") },
    )
}

fun stoolSearchHit(index: Int, row: JSONObject) =
    SearchHit(
        Page.Medicine,
        listOf("med.gi", "med.gi.stool"),
        "med.gi.stool.$index",
        row.str("name"),
        "${row.str("a")} ${row.str("b")}",
    )

fun Content.searchIndex(): List<SearchHit> = buildList {
    val medicineSections = sections(Page.Medicine)
    Page.entries.forEach { page ->
        (if (page == Page.Medicine) medicineSections else sections(page))
            .filter { it.id != "secrets" }
            .forEach {
                val bodyText = when (it.id) {
                    "billing" -> billing.str("note")
                    "politics" -> listOf(politics.str("label"), politics.str("principle"), date(politics.str("updated"))).joinToString(" ")
                    "med.meds" -> listOf("doctor", "prescription").joinToString(" ") { key -> medicine.obj("recentCare").str(key) }
                    "med.insurance" -> medicine.obj("insurance").str("previous")
                    "med.allergy" -> medicine.obj("allergy").str("test")
                    "phrasebook" -> "Разговорник"
                    else -> ""
                }
                val detail = listOf(it.summary, it.date, bodyText, it.record?.str("note").orEmpty(),
                    it.record?.obj("source")?.str("label").orEmpty()).filter(String::isNotEmpty).joinToString(" ")
                add(SearchHit(page, listOf(it.id), it.id, it.title, detail))
                if (page == Page.Catalog) it.record?.arr("specs")?.forEachIndexed { index, spec ->
                    add(SearchHit(page, listOf(it.id), "${it.id}.spec.$index", spec.str("label"), spec.str("value")))
                }
            }
    }
    fun addRows(page: Page, fold: String, rows: List<JSONObject>, title: String, detail: String) {
        rows.forEachIndexed { index, row ->
            add(SearchHit(page, listOf(fold), "$fold.item.$index", row.str(title), row.str(detail)))
        }
    }
    addRows(
        Page.General,
        "billing",
        (billing.arr("fields") +
            listOf(
                JSONObject().put("label", "Одной строкой").put("value", billing.str("oneLine")),
                JSONObject().put("label", "По-русски").put("value", billing.str("local")),
            )).filter { it.str("value").isNotEmpty() },
        "label",
        "value",
    )
    fun visit(nodes: List<JSONObject>, ancestors: List<String>) {
        for (node in nodes) if (node.str("type") == "file") {
            add(
                SearchHit(
                    Page.General,
                    ancestors,
                    "doc.${node.str("src")}",
                    node.str("title"),
                    "${node.str("gist")} ${node.str("date")} ${date(node.str("date"))} ${node.str("path")}",
                ),
            )
        } else visit(node.arr("children"), ancestors + "docs.${node.str("key")}")
    }
    for (top in docs.arr("tops")) {
        val id = "files.${top.str("name")}"
        val folds = listOf("files", id)
        add(SearchHit(Page.General, folds, id, top.str("name"), "${top.str("from")} ${top.str("to")}"))
        visit(top.arr("children"), folds)
    }
    for (lab in labs) add(
        SearchHit(
            Page.Medicine,
            listOf("med.labs"),
            "lab.${lab.raw.str("id")}",
            lab.raw.str("name"),
            "${lab.raw.str("unit")} ${lab.raw.str("note")} ${lab.raw.str("text")} " +
                lab.cells
                    .mapIndexedNotNull { i, cell ->
                        cell?.let {
                            "${number(it.value)} ${medicine.arr("labDates")[i].str("label")}"
                        }
                    }
                    .joinToString(" "),
        ),
    )
    medicine.obj("allergy").arr("items").forEach {
        add(
            SearchHit(
                Page.Medicine,
                listOf("med.allergy"),
                "allergy.${it.str("name")}",
                it.str("name"),
                "${it.str("molecule")} ${it.str("group")} ${number(it.getDouble("value"))}",
            ),
        )
    }
    val timeline = medicine.arr("timeline").sortedByDescending { it.str("date") }
    timeline.forEachIndexed { index, row ->
        add(
            SearchHit(
                Page.Medicine,
                listOf("med.history"),
                "med.history.item.$index",
                row.str("title"),
                "${row.str("text")} ${row.str("place")} ${row.str("date")} ${date(row.str("date"))}",
            ),
        )
    }
    for ((fold, rows) in
        listOf(
            "med.kidney" to medicine.obj("kidney").arr("studies"),
            "med.meds" to medicine.obj("meds").arr("items"),
        )) rows.forEachIndexed { index, row ->
        add(
            SearchHit(
                Page.Medicine,
                listOf(fold),
                "$fold.item.$index",
                row.str("name").ifEmpty { "${row.str("kind")} ${date(row.str("date"))}" },
                listOf("dose", "duration", "note", "dims", "place", "bosniak").joinToString(" ") {
                    row.str(it)
                },
            ),
        )
    }
    politics.arr("sections").forEach { s ->
        val id = "politics.${s.str("id")}"
        add(SearchHit(Page.Random, listOf("politics", id), id, s.str("title"), s.str("summary")))
        s.arr("items").forEachIndexed { i, row ->
            add(
                SearchHit(
                    Page.Random,
                    listOf("politics", "politics.${s.str("id")}"),
                    "politics.${s.str("id")}.$i",
                    row.str("topic"),
                    row.str("position"),
                ),
            )
        }
    }
    naming.arr("rules").forEachIndexed { i, row ->
        add(
            SearchHit(
                Page.Random,
                listOf("naming"),
                "naming.$i",
                row.str("title"),
                row.str("text") + " " + row.strings("ex").joinToString(" "),
            ),
        )
    }
    naming.arr("examples").forEachIndexed { i, row ->
        add(
            SearchHit(
                Page.Random,
                listOf("naming", "naming.examples"),
                "naming.examples.$i",
                row.str("good"),
                row.str("bad"),
            ),
        )
    }
    fun medical(folds: List<String>, target: String, title: String, detail: String = "") {
        if (title.isNotBlank()) add(SearchHit(Page.Medicine, folds, target, title, detail))
    }
    if (medicine.has("kidney")) {
        for ((id, title) in mapOf(
            "med.kidney.bosniak" to "Что значит Bosniak", "med.kidney.other" to "Попутные находки",
            "med.gi.stool" to "Копрограмма", "med.meds.risks" to "Факторы риска", "med.meds.lifestyle" to "Рекомендации",
        )) medical(listOf(id.substringBeforeLast('.'), id), id, title)
    }
    medicine.obj("recentCare").strings("followup").forEachIndexed { i, item ->
        medical(listOf("med.meds"), "med.meds.followup.$i", item)
    }
    medicine.obj("kidney").arr("consults").forEach { row ->
        val id = "med.kidney.consult.${row.str("id")}"
        medical(
            listOf("med.kidney", id),
            id,
            "${row.str("who")} · ${date(row.str("date"))}",
            "${row.str("diagnosis")} ${row.strings("plan").joinToString(" ")}",
        )
    }
    medicine.obj("kidney").strings("other").forEachIndexed { i, text ->
        medical(listOf("med.kidney", "med.kidney.other"), "med.kidney.other.$i", text)
    }
    medicine.arr("otherTests").forEachIndexed { i, row ->
        medical(
            listOf("med.labs"),
            "med.labs.other.$i",
            row.str("name"),
            "${row.str("result")} ${row.str("date")} ${date(row.str("date"))}",
        )
    }
    medicine.obj("gi").arr("diagnoses").forEachIndexed { i, row ->
        medical(listOf("med.gi"), "med.gi.diagnosis.$i", row.str("text"), row.str("code"))
    }
    medicine.obj("gi").arr("stool").forEachIndexed { i, row ->
        add(stoolSearchHit(i, row))
    }
    for (field in listOf("complaints", "diet")) medical(
        listOf("med.gi"),
        "med.gi.$field",
        medicine.obj("gi").str(field),
    )
    medicine.obj("allergy").strings("notes").forEachIndexed { i, text ->
        medical(listOf("med.allergy"), "med.allergy.note.$i", text)
    }
    for (field in listOf("lifestyle", "risks")) medicine
        .obj("meds")
        .strings(field)
        .forEachIndexed { i, text ->
            medical(listOf("med.meds", "med.meds.$field"), "med.meds.$field.$i", text)
        }
    medical(listOf("med.thirst"), "med.thirst.summary", medicine.obj("thirst").str("summary"))
    medicine.arr("teeth").sortedByDescending { it.str("date") }.forEachIndexed { i, row ->
        medical(
            listOf("med.teeth"),
            "med.teeth.$i",
            row.str("what"),
            "${row.str("date")} ${date(row.str("date"))} ${row.str("how")}",
        )
    }
    val insurance = medicine.obj("insurance").obj("current")
    insurance.arr("phones").forEachIndexed { i, phone ->
        medical(listOf("med.insurance"), "med.insurance.phone.$i", phone.str("label"), phone.str("value"))
    }
    insurance.strings("covers").forEachIndexed { i, text ->
        medical(listOf("med.insurance"), "med.insurance.cover.$i", text, insurance.str("company"))
    }
    medical(listOf("med.insurance"), "med.insurance.accident", insurance.str("accident"))
    medicine.arr("files").forEach { folder ->
        val id = "med.files.${folder.str("id")}"
        medical(listOf("med.files", id), id, folder.str("folder"))
        folder.strings("items").forEachIndexed { i, text ->
            medical(listOf("med.files", id), "$id.$i", text, folder.str("folder"))
        }
    }
    val hasDocumentsCard = medicineSections.any { it.id == "med.files" }
    medicine.arr("newDriveDocuments").sortedByDescending { it.str("date") }.forEachIndexed { index, doc ->
        val name = doc.str("name")
        if (name.isBlank()) return@forEachIndexed
        val detail = "${doc.str("date")} ${date(doc.str("date"))} PDF"
        if (hasDocumentsCard) {
            medical(listOf("med.files"), "med.files.document.$index", name, detail)
        } else {
            val row = timeline.indexOfFirst { it.str("document") == name }
            if (row >= 0) medical(listOf("med.history"), "med.history.item.$row", name, detail)
        }
    }
    trips.forEach { trip ->
        trip.arr("items").forEachIndexed { i, row -> add(travelSearchHit(trip, i, row)) }
    }
}
