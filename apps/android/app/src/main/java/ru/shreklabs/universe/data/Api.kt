package ru.shreklabs.universe.data

import java.net.HttpURLConnection
import java.net.URI
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

class ApiException(val status: Int, val document: JSONObject = JSONObject()) :
    Exception(
        when (status) {
            302,
            401,
            403 -> "Нужен вход по почте. Открой настройки подключения."
            409 -> "Сейф изменился на другом устройстве. Открой его заново перед сохранением."
            503 -> "Сейф не настроен на сервере"
            else -> "Сервер недоступен ($status)"
        },
    )

val ApiException.requiresLogin: Boolean
    get() = status == 302 || status == 401 || status == 403

fun storageDigest(value: String): String =
    java.security.MessageDigest.getInstance("SHA-256").digest(value.toByteArray())
        .joinToString("") { "%02x".format(it) }

data class Connection(val server: String, val token: String = "") {
    val storageScope: String get() = storageDigest("$server\n$token")
    val local: Boolean
        get() = URI(server).let { it.scheme == "http" && it.host in listOf("10.0.2.2", "127.0.0.1", "localhost") }
}

data class SessionAccount(val userId: String, val legacyOwner: Boolean) {
    companion object {
        fun from(response: JSONObject): SessionAccount? {
            if (!response.optBoolean("authenticated")) return null
            val id = response.str("userId")
            return SessionAccount(id, id.isEmpty() || response.optBoolean("legacyOwner"))
        }
    }
}

class Api {
    suspend fun sessionAccount(connection: Connection): SessionAccount =
        SessionAccount.from(request(connection, "GET", "/api/login/session")) ?: throw ApiException(401)

    suspend fun request(
        connection: Connection,
        method: String,
        path: String,
        body: JSONObject? = null,
        idempotencyKey: String? = null,
    ): JSONObject {
        val text = send(connection, method, path, body, idempotencyKey) ?: return JSONObject()
        if (!text.trimStart().startsWith('{')) throw ApiException(401)
        return JSONObject(text)
    }

    suspend fun requestArray(connection: Connection, path: String, onHeaders: (HttpURLConnection) -> Unit = {}): JSONArray {
        val text = send(connection, "GET", path, null, null, onHeaders)
        if (text == null || !text.trimStart().startsWith('[')) throw ApiException(401)
        return JSONArray(text)
    }

    private suspend fun send(
        connection: Connection,
        method: String,
        path: String,
        body: JSONObject?,
        idempotencyKey: String?,
        onHeaders: (HttpURLConnection) -> Unit = {},
    ): String? =
        withContext(Dispatchers.IO) {
            val url = URI(connection.server + path).toURL()
            val client = url.openConnection() as HttpURLConnection
            try {
                client.connectTimeout = 8000
                client.readTimeout = 8000
                client.instanceFollowRedirects = false
                client.useCaches = false
                client.requestMethod = method
                client.setRequestProperty("Accept", "application/json")
                if (idempotencyKey != null) client.setRequestProperty("Idempotency-Key", idempotencyKey)
                if (connection.token.isNotBlank())
                    client.setRequestProperty("Authorization", "Bearer ${connection.token}")
                if (body != null) {
                    client.doOutput = true
                    client.setRequestProperty("Content-Type", "application/json")
                    client.outputStream.use {
                        it.write(body.toString().toByteArray(Charsets.UTF_8))
                    }
                }
                val code = client.responseCode
                onHeaders(client)
                if (code == HttpURLConnection.HTTP_NO_CONTENT) return@withContext null
                val stream = if (code in 200..299) client.inputStream else client.errorStream
                val text = stream?.bufferedReader()?.use { it.readText() }.orEmpty()
                if (code !in 200..299) {
                    if ((path == "/api/login/request" || path == "/api/login/verify") && text.isNotBlank() && !text.trimStart().startsWith("<"))
                        throw java.io.IOException(text.take(300).trim())
                    throw ApiException(code, runCatching { JSONObject(text) }.getOrDefault(JSONObject()))
                }
                text
            } finally {
                client.disconnect()
            }
        }
}

fun validateServer(raw: String, debug: Boolean): String {
    val uri = URI(raw.trim().trimEnd('/'))
    require(
        uri.host != null &&
            uri.userInfo == null &&
            uri.query == null &&
            uri.fragment == null &&
            uri.path.isNullOrEmpty(),
    ) {
        "Укажи адрес сервера без пути, например $PRODUCTION_SERVER"
    }
    require(
        uri.scheme == "https" ||
            (debug &&
                uri.scheme == "http" &&
                uri.host in listOf("10.0.2.2", "127.0.0.1", "localhost")),
    ) {
        "Нужен HTTPS; HTTP доступен только для локальной разработки"
    }
    return if (isLegacyProduction(uri.toString())) PRODUCTION_SERVER else uri.toString()
}
