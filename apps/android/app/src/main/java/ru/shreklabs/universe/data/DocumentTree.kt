package ru.shreklabs.universe.data

import android.icu.text.Collator
import android.icu.text.RuleBasedCollator
import java.util.Locale
import org.json.JSONArray
import org.json.JSONObject

private val documentKinds = mapOf(
    "pdf" to "pdf", "jpg" to "image", "jpeg" to "image", "png" to "image", "heic" to "image",
    "xlsx" to "sheet", "xls" to "sheet", "csv" to "sheet", "docx" to "doc", "doc" to "doc",
    "zip" to "archive", "rar" to "archive", "7z" to "archive", "xml" to "xml", "dwg" to "cad",
)

private data class DocumentLink(val path: String, val url: String, val duplicateOf: String = "")

private fun documentLink(value: Any?): DocumentLink = when (value) {
    is String -> DocumentLink("", value)
    is JSONObject -> DocumentLink(value.str("path"), value.str("url"), value.str("duplicateOf"))
    else -> DocumentLink("", "")
}

private fun documentGroup(type: String, name: String, key: String) =
    JSONObject().put("type", type).put("name", name).put("key", key).put("children", JSONArray())

internal fun documentTree(documents: List<JSONObject>): JSONObject {
    val collator by lazy {
        (Collator.getInstance(Locale.forLanguageTag("ru")) as RuleBasedCollator)
            .apply { numericCollation = true }
    }
    val links = mutableMapOf<String, DocumentLink>()
    val metadata = mutableMapOf<String, JSONObject>()
    for (document in documents) {
        val src = document.getJSONObject("manifest").getString("path")
        links[src] = documentLink(document.opt("link"))
        metadata[src] = document.obj("metadata")
        for (sig in document.arr("signatures")) links[sig.getString("legacyKey")] = documentLink(sig.opt("link"))
    }
    fun lookup(path: String) = links[path] ?: DocumentLink("", "")
    fun signature(src: String) = JSONObject().put("src", src).put("url", lookup(src).url)

    val files = linkedMapOf<String, JSONObject>()
    val copiedSignatures = mutableMapOf<String, MutableList<String>>()
    for (document in documents) {
        val manifest = document.getJSONObject("manifest")
        val src = manifest.getString("path")
        val link = lookup(src)
        val sigs = manifest.strings("sigs").filter { lookup(it).duplicateOf.isEmpty() }
        if (link.duplicateOf.isNotEmpty()) {
            val canonical = document.getString("canonicalKey")
            copiedSignatures.getOrPut(canonical) { mutableListOf() }
                .addAll(sigs.filter { lookup(it).path.isNotEmpty() })
            continue
        }
        val meta = metadata.getValue(src)
        val path = link.path.ifEmpty { src }
        val name = path.substringAfterLast('/')
        val filenameTitle = name.replace(Regex("\\.[^.]+$"), "")
        files[src] = JSONObject()
            .put("type", "file").put("src", src).put("path", path).put("name", name)
            .put("title", if (link.path.isNotEmpty()) filenameTitle else meta.str("title").ifEmpty { filenameTitle })
            .put("gist", meta.str("gist")).put("date", meta.str("date"))
            .put("size", manifest.getLong("size")).put("url", link.url)
            .put("kind", documentKinds[src.substringAfterLast('.', "").lowercase()] ?: "file")
            .put("sigs", JSONArray(sigs))
            .put("same", JSONArray(manifest.strings("same").mapNotNull {
                val same = lookup(it)
                if (same.duplicateOf.isEmpty()) same.path.ifEmpty { it } else null
            }))
    }

    val root = documentGroup("folder", "", "")
    for ((src, file) in files) {
        val sigs = file.strings("sigs") + copiedSignatures[src].orEmpty()
        file.put("sigs", JSONArray(sigs.sortedWith { a, b ->
            collator.compare(lookup(a).path.ifEmpty { a }, lookup(b).path.ifEmpty { b })
        }.map(::signature)))
        var folder = root
        for (part in file.str("path").split('/').dropLast(1)) {
            val children = folder.getJSONArray("children")
            folder = children.objects().firstOrNull { it.str("type") == "folder" && it.str("name") == part }
                ?: documentGroup("folder", part, "${folder.str("key")}/$part").also { children.put(it) }
        }
        folder.getJSONArray("children").put(file)
    }

    fun finish(group: JSONObject) {
        val children = group.arr("children").toMutableList()
        val directFiles = children.filter { it.str("type") == "file" }
        for (folder in children - directFiles.toSet()) finish(folder)
        for ((name, series) in directFiles.groupBy { metadata.getValue(it.str("src")).str("series") }) {
            if (name.isEmpty() || series.size < 3 || series.size == directFiles.size) continue
            val sorted = series.sortedWith { a, b ->
                b.str("date").compareTo(a.str("date")).takeIf { it != 0 }
                    ?: collator.compare(a.str("name"), b.str("name"))
            }
            val dates = series.map { it.str("date") }.filter(String::isNotEmpty)
            children.removeAll(series.toSet())
            children.add(documentGroup("series", name, "${group.str("key")}/$name")
                .put("children", JSONArray(sorted)).put("count", series.size)
                .put("from", dates.minOrNull()).put("to", dates.maxOrNull()))
        }
        val dates = children.flatMap {
            if (it.str("type") == "file") listOf(it.str("date")) else listOf(it.str("from"), it.str("to"))
        }.filter(String::isNotEmpty)
        fun rank(node: JSONObject) = if (node.str("type") == "folder") 0 else 1
        fun date(node: JSONObject) = if (node.str("type") == "file") node.str("date") else node.str("to")
        fun label(node: JSONObject) = if (node.str("type") == "file") node.str("title") else node.str("name")
        group.put("children", JSONArray(children.sortedWith { a, b ->
            rank(a).compareTo(rank(b)).takeIf { it != 0 }
                ?: date(b).compareTo(date(a)).takeIf { it != 0 }
                ?: collator.compare(label(a), label(b))
        }))
        group.put("from", dates.minOrNull()).put("to", dates.maxOrNull())
        group.put("count", children.sumOf { if (it.str("type") == "file") 1 else it.getInt("count") })
    }
    finish(root)
    val linked = files.values.count { it.str("url").isNotEmpty() }
    return JSONObject()
        .put("tops", JSONArray(root.arr("children").filter { it.str("type") == "folder" }))
        .put("total", files.size).put("linked", linked)
        .put("source", if (linked > 0) "Google Drive / docs" else "")
}
