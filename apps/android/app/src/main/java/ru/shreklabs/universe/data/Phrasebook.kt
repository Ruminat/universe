package ru.shreklabs.universe.data

import java.text.Normalizer
import java.util.Locale
import java.util.UUID
import org.json.JSONObject

private val cyrillicStress = Regex("(\\p{IsCyrillic})\\u0301")

private fun searchKey(text: String, tag: String): String {
    val locale = if (tag.isEmpty()) Locale.ROOT else Locale.forLanguageTag(tag)
    val folded = Normalizer.normalize(text, Normalizer.Form.NFKC).lowercase(locale)
    return Normalizer.normalize(cyrillicStress.replace(folded, "$1"), Normalizer.Form.NFC)
}

data class PhraseResult(val phrase: JSONObject, val shown: List<JSONObject>, val more: List<JSONObject>)

fun phraseResults(book: JSONObject, language: JSONObject, query: String): List<PhraseResult> {
    val text = query.trim()
    fun matches(value: String, tag: String = "") = searchKey(value, tag).contains(searchKey(text, tag))
    return book.arr("phrases").mapNotNull { phrase ->
        val variants = phrase.arr("variants").filter { it.str("languageId") == language.str("id") }
        val shown = if (text.isEmpty()) variants.take(1) else variants.filter {
            matches(phrase.str("meaning"), book.str("baseLanguageTag")) ||
                matches(it.str("text"), language.str("tag")) || matches(it.str("pronunciation"))
        }
        if (shown.isEmpty()) null else PhraseResult(phrase, shown, variants.filterNot { it in shown })
    }
}

internal data class LanguagePreference(val id: String?, val revision: Long)

internal data class LanguageChange(val id: String, val revision: Long, val key: String = UUID.randomUUID().toString())

private const val preferencePath = "/api/v1/preferences/phrasebook-language"

internal suspend fun Api.languagePreference(connection: Connection): LanguagePreference {
    val data = request(connection, "GET", preferencePath)
    require(data.has("languageId"))
    return LanguagePreference(
        if (data.isNull("languageId")) null else data.getString("languageId"),
        data.getLong("revision").also { require(it >= 0) },
    )
}

internal suspend fun Api.setLanguagePreference(connection: Connection, change: LanguageChange) {
    val body = JSONObject().put("languageId", change.id).put("revision", change.revision)
    val receipt = request(connection, "PATCH", preferencePath, body, idempotencyKey = change.key)
    require(receipt.getLong("revision") > 0)
}
