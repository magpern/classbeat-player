package org.classbeat.player.pairing

import android.app.Activity
import org.classbeat.player.classes.ClassCache
import org.classbeat.player.fake.Accounts
import org.classbeat.player.fake.HeldWork
import org.classbeat.player.fake.MemoryCache
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** The phone's own wipe on unpairing (issue #1215): in the class cache's work, waited for by nobody. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class PairingPortsTest {
    @Test
    fun `forgetting the classes is work like any other, and one that fails is left to the next pairing`() {
        val work = HeldWork().apply { holds = true }
        val cache = MemoryCache().apply { bind(Accounts.A) }
        val ports = AndroidPairingPorts(Robolectric.buildActivity(Activity::class.java).get(), work.watch(cache), work)
        ports.forgetCache()
        assertEquals("not on the main thread", Accounts.A, cache.account)
        work.finish()
        assertNull(cache.account)
        val broken = object : ClassCache by cache {
            override fun clear() = error("not cleared")
        }
        AndroidPairingPorts(Robolectric.buildActivity(Activity::class.java).get(), broken, work).forgetCache()
        work.finish()
    }
}
