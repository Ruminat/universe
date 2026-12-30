package ru.shreklabs.universe.data

// JSON.stringify on the web leaves Unicode and forward slashes unescaped.
private fun quoteCatalogId(id: String) = buildString {
    append('"')
    for (ch in id) when (ch) {
        '"', '\\' -> append('\\').append(ch)
        '\b' -> append("\\b")
        '\u000c' -> append("\\f")
        '\n' -> append("\\n")
        '\r' -> append("\\r")
        '\t' -> append("\\t")
        else -> if (ch < ' ') append("\\u%04x".format(ch.code)) else append(ch)
    }
    append('"')
}

internal fun catalogFoldKey(group: String, entry: String): String =
    "catalog:" + storageDigest("[${quoteCatalogId(group)},${quoteCatalogId(entry)}]")
