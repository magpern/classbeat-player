package org.classbeat.player.pairing

import android.security.keystore.KeyGenParameterSpec
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.io.InputStream
import java.io.OutputStream
import java.security.Key
import java.security.KeyStoreSpi
import java.security.Provider
import java.security.SecureRandom
import java.security.Security
import java.security.cert.Certificate
import java.security.spec.AlgorithmParameterSpec
import java.util.Collections
import java.util.Date
import java.util.Enumeration
import javax.crypto.KeyGenerator
import javax.crypto.KeyGeneratorSpi
import javax.crypto.SecretKey

/**
 * The real store over a fake Android Keystore: a save that fails leaves what was kept before (issue
 * #1137), since the pairing is saved again when its account's id is learned.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class KeystoreSecretStoreTest {
    private val provider = FakeKeystoreProvider()
    private val store get() = KeystoreSecretStore(RuntimeEnvironment.getApplication())

    @Before
    fun install() {
        FakeKeystore.keys.clear()
        FakeKeystore.broken = false
        Security.addProvider(provider)
    }

    @After
    fun remove() = Security.removeProvider(provider.name)

    @Test
    fun `keeps the text encrypted, replaces it and deletes it`() {
        assertTrue(store.save("first"))
        assertEquals("first", store.load())
        assertTrue(store.save("second"))
        assertEquals("second", store.load())
        val prefs = RuntimeEnvironment.getApplication().getSharedPreferences("pairing", 0)
        assertFalse(prefs.all.toString().contains("second"))
        store.delete()
        assertNull(store.load())
    }

    @Test
    fun `only a pairing that was deleted, with none kept since, is certain to be none`() {
        assertFalse("nothing was ever said", store.unpaired())
        assertTrue(store.save("first"))
        assertFalse(store.unpaired())
        FakeKeystore.broken = true
        assertNull(store.load())
        assertFalse("it is there and cannot be read", store.unpaired())
        FakeKeystore.broken = false
        FakeKeystore.keys.clear()
        assertNull(store.load())
        assertFalse("nor without its key", store.unpaired())
        store.delete()
        assertTrue(store.unpaired())
        FakeKeystore.broken = true
        assertFalse(store.save("second"))
        assertTrue("a save that never got to write changes nothing", store.unpaired())
        FakeKeystore.broken = false
        assertTrue(store.save("second"))
        assertFalse(store.unpaired())
        // As a file that cannot be read is given: with nothing in it.
        RuntimeEnvironment.getApplication().getSharedPreferences("pairing", 0).edit().clear().commit()
        assertNull(store.load())
        assertFalse(store.unpaired())
    }

    @Test
    fun `a save that fails keeps what was there before, and nothing when there was nothing`() {
        FakeKeystore.broken = true
        assertFalse(store.save("first"))
        FakeKeystore.broken = false
        assertNull(store.load())
        assertTrue(store.save("first"))
        FakeKeystore.broken = true
        assertFalse(store.save("second"))
        FakeKeystore.broken = false
        assertEquals("first", store.load())
    }
}

/** The keys of the fake Android Keystore; [broken] makes every use of it fail. */
object FakeKeystore {
    val keys = HashMap<String, SecretKey>()
    var broken = false
}

class FakeKeystoreProvider : Provider("AndroidKeyStore", 1.0, "a fake for tests") {
    init {
        put("KeyStore.AndroidKeyStore", FakeKeystoreSpi::class.java.name)
        put("KeyGenerator.AES", FakeAesSpi::class.java.name)
    }
}

class FakeAesSpi : KeyGeneratorSpi() {
    private lateinit var alias: String

    override fun engineInit(random: SecureRandom?) = error("not used")

    override fun engineInit(size: Int, random: SecureRandom?) = error("not used")

    override fun engineInit(params: AlgorithmParameterSpec, random: SecureRandom?) {
        alias = (params as KeyGenParameterSpec).keystoreAlias
    }

    override fun engineGenerateKey(): SecretKey {
        val plain = Security.getProviders("KeyGenerator.AES").first { it.name != "AndroidKeyStore" }
        return KeyGenerator.getInstance("AES", plain).apply { init(256) }.generateKey().also { FakeKeystore.keys[alias] = it }
    }
}

class FakeKeystoreSpi : KeyStoreSpi() {
    override fun engineGetKey(alias: String, password: CharArray?): Key? {
        check(!FakeKeystore.broken) { "the keystore failed" }
        return FakeKeystore.keys[alias]
    }

    override fun engineDeleteEntry(alias: String) {
        FakeKeystore.keys.remove(alias)
    }

    override fun engineLoad(stream: InputStream?, password: CharArray?) = Unit

    override fun engineContainsAlias(alias: String) = alias in FakeKeystore.keys

    override fun engineAliases(): Enumeration<String> = Collections.enumeration(FakeKeystore.keys.keys)

    override fun engineSize() = FakeKeystore.keys.size

    override fun engineIsKeyEntry(alias: String) = engineContainsAlias(alias)

    override fun engineIsCertificateEntry(alias: String) = false

    override fun engineGetCertificateChain(alias: String): Array<Certificate>? = null

    override fun engineGetCertificate(alias: String): Certificate? = null

    override fun engineGetCreationDate(alias: String): Date? = null

    override fun engineGetCertificateAlias(cert: Certificate?): String? = null

    override fun engineSetKeyEntry(alias: String, key: Key?, password: CharArray?, chain: Array<out Certificate>?) = error("not used")

    override fun engineSetKeyEntry(alias: String, key: ByteArray?, chain: Array<out Certificate>?) = error("not used")

    override fun engineSetCertificateEntry(alias: String, cert: Certificate?) = error("not used")

    override fun engineStore(stream: OutputStream?, password: CharArray?) = error("not used")
}
