package org.classbeat.player

import android.app.Activity
import android.content.res.Configuration
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import androidx.activity.result.contract.ActivityResultContracts
import com.getcapacitor.BridgeActivity
import org.classbeat.player.backend.HttpsBackendTransport
import org.classbeat.player.backend.OfflineTransport
import org.classbeat.player.classes.ClassQueue
import org.classbeat.player.classes.ClassSync
import org.classbeat.player.classes.FileClassCache
import org.classbeat.player.classes.InstructorIntents
import org.classbeat.player.classes.PhoneDisk
import org.classbeat.player.follow.AndroidListenerAccess
import org.classbeat.player.follow.AndroidSessions
import org.classbeat.player.follow.Follower
import org.classbeat.player.follow.SessionReader
import org.classbeat.player.mode.AndroidDevice
import org.classbeat.player.mode.InstructorModePlugin
import org.classbeat.player.mode.InstructorParts
import org.classbeat.player.mode.ModeController
import org.classbeat.player.mode.ModeHolder
import org.classbeat.player.mode.ModeHost
import org.classbeat.player.mode.Pairing
import org.classbeat.player.mode.PrefsModeStore
import org.classbeat.player.mode.RiderBridge
import org.classbeat.player.mode.RiderModePlugin
import org.classbeat.player.mode.teardownParts
import org.classbeat.player.pairing.AndroidPairingPorts
import org.classbeat.player.pairing.KeystoreSecretStore
import org.classbeat.player.pairing.PairingService
import org.classbeat.player.policy.OriginPolicy
import org.classbeat.player.rider.LiveRiderTransport
import org.classbeat.player.rider.OfflineRiderTransport
import org.classbeat.player.rider.RiderSession
import org.classbeat.player.rider.RiderSocket

/**
 * The app's one activity: Capacitor's bridge with the bundled pages, locked down before its first
 * page commits. BridgeActivity.onCreate builds the bridge in load(), which also issues the first
 * page load; the lockdown runs right after, on the same main thread, so no script of the page runs
 * before it. Then the pairing is read from the Keystore (issue #631) and the mode holder opens the
 * last mode used and loads its start page (issue #630).
 */
class MainActivity : BridgeActivity(), ModeHost {
    private val lockPrompt = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) {
        modes?.lockAnswered(it.resultCode == Activity.RESULT_OK)
    }

    override var modes: ModeController? = null
        private set

    /** The rider's session: the rider token in memory only, dropped when the activity goes. */
    private var rider: RiderSession? = null

    /** Rider mode's way to the live process, told when the app leaves the screen; null in a build with no HTTPS backend. */
    private var live: LiveRiderTransport? = null

    /** The classes and the pairing behind them: closed with the activity, so nothing of it writes later. */
    private var classes: InstructorIntents? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        // Before super.onCreate: the bridge is built from these, and the lockdown takes both off it.
        registerPlugin(RiderModePlugin::class.java)
        registerPlugin(InstructorModePlugin::class.java)
        super.onCreate(savedInstanceState)
    }

    override fun load() {
        super.load()
        val controller = ModeController(this, lockPrompt)
        val locked = BridgeLockdown.apply(bridge, BuildConfig.DEBUG, controller)
        val webView = bridge.webView
        // The backend fixed in the build: HTTPS, or loopback in a debug build (ADR 0011 §3). Only an
        // HTTPS origin is called (#649); with none, or loopback HTTP, every call is "offline".
        val origin = OriginPolicy.parseBackendOrigin(BuildConfig.BACKEND_ORIGIN, BuildConfig.DEBUG)
        val handler = Handler(Looper.getMainLooper())
        val main: (Runnable) -> Unit = { handler.post(it) }
        val transport = if (origin?.startsWith("https://") == true) HttpsBackendTransport(origin, main) else OfflineTransport(main)
        // noBackupFilesDir: the classes stay out of backups, as the pairing does.
        val cache = FileClassCache(noBackupFilesDir, PhoneDisk)
        // The one place the cache is used: never on this thread (issue #1215).
        val work = ClassQueue(main)
        val ports = AndroidPairingPorts(this, cache, work)
        val pairing = PairingService(origin, BuildConfig.DEBUG, BuildConfig.VERSION_NAME, transport, KeystoreSecretStore(this), ports)
        val intents = InstructorIntents(pairing, cache, work, ClassSync(transport, cache, work, pairing::credential, pairing::refused, pairing::checked))
        classes = intents
        // The music app's media session (#653), read only while the instructor follows. Built dropped
        // (Follower's init): nothing follows at start-up and the listener stays off.
        val follower = Follower(SessionReader(AndroidSessions(this)), AndroidListenerAccess(this), SystemClock::elapsedRealtime)
        // Rider mode's join and live link (#1171) go to the same origin, under the same rule.
        if (origin?.startsWith("https://") == true) {
            live = LiveRiderTransport(origin, transport, { ms, run -> handler.postDelayed(run, ms.toLong()) }) { RiderSocket(origin, main) }
        }
        val rider = RiderSession(live ?: OfflineRiderTransport(main))
        this.rider = rider
        val parts = teardownParts(follower, rider) { webView }
        val holder = ModeHolder(PrefsModeStore(this), AndroidDevice(this, Pairing { pairing.paired() }), controller, parts)
        // The token was deleted (unpaired, revoked or unknown): instructor mode closes at once.
        pairing.forgotten = holder::unpaired
        pairing.load()
        modes = controller
        controller.start(holder, locked, webView, InstructorParts(pairing, ports, intents, follower), RiderBridge(rider) { controller.current })
    }

    /** The manifest names every change of the configuration, so the activity stays and follows it here (issue #1271). */
    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        modes?.configured(newConfig)
    }

    override fun onStart() {
        super.onStart()
        live?.shown()
    }

    override fun onResume() {
        super.onResume()
        modes?.resumed()
    }

    override fun onStop() {
        modes?.stopped()
        // In the background nothing is read: the rider keeps the token, and gets back in on return.
        live?.hidden()
        super.onStop()
    }

    /**
     * The activity goes, for good or to be made anew: the rider's session ends (the link closes and the
     * token goes), and a sync or a pairing still running stops before the next activity starts its own.
     */
    override fun onDestroy() {
        classes?.close()
        classes = null
        modes?.destroyed()
        rider?.drop()
        rider = null
        live = null
        super.onDestroy()
    }
}
