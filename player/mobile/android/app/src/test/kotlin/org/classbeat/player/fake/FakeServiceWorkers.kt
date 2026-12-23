package org.classbeat.player.fake

import android.webkit.ServiceWorkerClient
import android.webkit.ServiceWorkerController
import android.webkit.ServiceWorkerWebSettings
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements

/**
 * The service workers' controller, which Robolectric does not have: without it the real MainActivity stops in its
 * lockdown (BridgeLockdown.lockServiceWorkers). A shadow in the tests only; the app has no seam for it.
 */
@Implements(ServiceWorkerController::class)
class ShadowServiceWorkers {
    companion object {
        /** What the lockdown set, since the last [reset]. */
        var controller = FakeServiceWorkers()
            private set

        fun reset() {
            controller = FakeServiceWorkers()
        }

        @JvmStatic
        @Implementation
        fun getInstance(): ServiceWorkerController = controller
    }
}

class FakeServiceWorkers : ServiceWorkerController() {
    val settings = Settings()
    var client: ServiceWorkerClient? = null
        private set

    override fun getServiceWorkerWebSettings() = settings

    override fun setServiceWorkerClient(client: ServiceWorkerClient?) {
        this.client = client
    }

    class Settings : ServiceWorkerWebSettings() {
        private var cache = 0
        private var content = true
        private var files = true
        private var blocked = false

        override fun setCacheMode(mode: Int) {
            cache = mode
        }

        override fun getCacheMode() = cache

        override fun setAllowContentAccess(allow: Boolean) {
            content = allow
        }

        override fun getAllowContentAccess() = content

        override fun setAllowFileAccess(allow: Boolean) {
            files = allow
        }

        override fun getAllowFileAccess() = files

        override fun setBlockNetworkLoads(flag: Boolean) {
            blocked = flag
        }

        override fun getBlockNetworkLoads() = blocked
    }
}
