package ru.shreklabs.universe

import android.content.Context
import android.content.ContextWrapper
import android.content.SharedPreferences
import androidx.test.platform.app.InstrumentationRegistry
import java.util.UUID
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.*
import org.junit.Test
import ru.shreklabs.universe.data.*
import ru.shreklabs.universe.vault.VaultCipher
import ru.shreklabs.universe.vault.VaultModel

class ProductionMigrationTest {
    private val base = InstrumentationRegistry.getInstrumentation().targetContext
    private val prefix = "migration-test-${UUID.randomUUID()}."
    private val files = mutableSetOf<String>()
    private val context = object : ContextWrapper(base) {
        override fun getSharedPreferences(name: String, mode: Int): SharedPreferences {
            files.add(prefix + name)
            return base.getSharedPreferences(prefix + name, mode)
        }
    }
    private val settings = context.getSharedPreferences("settings", Context.MODE_PRIVATE)
    private val secure = SecureStorage(context)

    @After
    fun cleanUp() { for (file in files) base.deleteSharedPreferences(file) }

    @Test
    fun freshInstallAndCustomServerPreserveTheirOwnCredentials() {
        assertEquals(PRODUCTION_SERVER, restoreServer(context, secure, PRODUCTION_SERVER))
        val custom = "$LEGACY_PRODUCTION_SERVER:8443"
        settings.edit().putString("server", custom).commit()
        secure.write("session.$custom", "custom-session")
        secure.write("session.$LEGACY_PRODUCTION_SERVER", "previous-session")
        assertEquals(custom, restoreServer(context, secure, PRODUCTION_SERVER))
        assertEquals("custom-session", secure.read("session.$custom"))
        assertEquals("previous-session", secure.read("session.$LEGACY_PRODUCTION_SERVER"))
        assertEquals("", secure.read("session.$PRODUCTION_SERVER"))
    }

    @Test
    fun collisionRequiresLoginAndKeepsBothCredentialsUntilAccountSelection() {
        settings.edit().putString("server", LEGACY_PRODUCTION_SERVER).commit()
        secure.write("session.$LEGACY_PRODUCTION_SERVER", "legacy-account")
        secure.write("session.$PRODUCTION_SERVER", "previously-configured-account")
        assertEquals(PRODUCTION_SERVER, restoreServer(context, secure, PRODUCTION_SERVER))
        val restarted = SecureStorage(context)
        assertEquals("", restarted.sessionToken(PRODUCTION_SERVER))
        assertEquals("legacy-account", restarted.read("session.$LEGACY_PRODUCTION_SERVER"))
        assertEquals("previously-configured-account", restarted.read("session.$PRODUCTION_SERVER"))
        restarted.saveSession(PRODUCTION_SERVER, "explicit-sign-in")
        assertEquals("explicit-sign-in", restarted.sessionToken(PRODUCTION_SERVER))
    }

    @Test
    fun upgradeRestoresSameSessionAndFindsOwnerKeyAfterSigningInAgain() = runBlocking {
        val previous = Connection("https://UNIVERSE.shrek-labs.ru:443", "previous-session")
        settings.edit().putString("server", previous.server).commit()
        secure.write("session.${previous.server}", previous.token)
        secure.write("folds.${previous.storageScope}", """{"values":{},"pending":{"files":true}}""")
        val updated = previous.copy(server = PRODUCTION_SERVER)
        secure.write("folds.${updated.storageScope}", """{"values":{},"pending":{"travel":true}}""")

        val key = VaultCipher.newDevice()
        val pin = "123456"
        val cipher = VaultCipher.create(pin, key)
        val plain = JSONObject("""{"items":[{"id":"saved","name":"Пример","value":"synthetic"}]}""")
        val blob = VaultCipher.seal(cipher, plain)
        cipher.destroy()
        val document = JSONObject().put("rev", 7).put("blob", blob).toString()
        secure.write("vault-blob.${previous.storageScope}", document)
        secure.write("vault-device.${previous.server}.device.${VaultCipher.fingerprint(key)}", key)

        // Simulate losing the process after secure storage committed but before settings committed.
        secure.moveProductionSession(previous.server)
        assertEquals(PRODUCTION_SERVER, restoreServer(context, secure, PRODUCTION_SERVER))
        assertEquals(PRODUCTION_SERVER, settings.getString("server", null))
        assertEquals(previous.token, secure.read("session.$PRODUCTION_SERVER"))
        assertEquals("", secure.read("session.${previous.server}"))
        assertEquals("", secure.read("vault-blob.${previous.storageScope}"))
        assertEquals(document, secure.read("vault-blob.${updated.storageScope}"))
        val restored = FoldState(secure, updated, Api())
        assertTrue(restored.open("files"))
        assertTrue(restored.open("travel"))

        val next = updated.copy(token = "session-after-email-code")
        assertEquals("", secure.read("vault-blob.${next.storageScope}"))
        assertFalse(FoldState(secure, next, Api()).open("files"))
        // A new token receives its own encrypted server document and verified account metadata.
        secure.write("vault-blob.${next.storageScope}", document)
        fun model(userId: String, owner: Boolean): VaultModel {
            secure.write("vault-account.${next.storageScope}", JSONObject()
                .put("authenticated", true).put("userId", userId).put("legacyOwner", owner).toString())
            return VaultModel(secure, Api(), next, this, previousProductionServers(context, next.server))
        }
        assertEquals("", model("guest", false).deviceKey())
        assertEquals(key, model("original-owner", true).deviceKey())
        val (opened, recovered) = VaultCipher.open(blob, pin, model("original-owner", true).deviceKey())
        assertEquals("synthetic", recovered.getJSONArray("items").getJSONObject(0).getString("value"))
        opened.destroy()
        assertEquals("", model("another-account", false).deviceKey())

        // A previous multi-user build kept the invited account's key under its own account ID.
        val guestName = "vault-device.${storageDigest("${previous.server}\naccount:guest")}"
        secure.write("$guestName.pending", key)
        assertEquals(key, model("guest", false).deviceKey())
    }
}
