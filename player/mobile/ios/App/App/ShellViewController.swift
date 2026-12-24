import UIKit
import WebKit
import Capacitor

// The shell (issue #894, ADR 0016 section 2): Capacitor's bridge view controller with every
// setting it reads taken from WebViewFactory, the one place that makes and locks the web view.
// It also starts the mode holder (issue #895): the two mode plugins go on the bridge before it is
// locked, and the app opens in rider mode once the view has loaded. The mode holder also keeps the
// idle timer and the external display in step (issue #897), and holds the rider's session, whose
// token is dropped when the app goes (issue #898), and the class intents, which stop when this screen
// goes (issue #1133).
final class ShellViewController: CAPBridgeViewController {
    private var controller: ModeController?
    private var screens: AlertScreens?
    private var loader: WebPageLoader?
    private var pairing: PairingService?
    private var riderSession: RiderSession?
    private var classes: InstructorIntents?

    override func instanceDescriptor() -> InstanceDescriptor {
        WebViewFactory.descriptor()
    }

    override func router() -> Router {
        CapacitorRouter()
    }

    override func webViewConfiguration(for instanceConfiguration: InstanceConfiguration) -> WKWebViewConfiguration {
        WebViewFactory.configuration()
    }

    override func webView(with frame: CGRect, configuration: WKWebViewConfiguration) -> WKWebView {
        WebViewFactory.make(frame: frame, configuration: configuration)
    }

    override func capacitorDidLoad() {
        // Fail closed: a shell that cannot be locked does not run.
        guard let webView = webView, let bridge = bridge as? CapacitorBridge else {
            fatalError("classbeat: the web view or the bridge is missing")
        }
        // Capacitor makes the web view the whole view; here it stands on the ground, inside the safe area.
        let ground = WebGround()
        view = ground
        ground.hold(webView)
        let screens = AlertScreens(host: self)
        let loader = WebPageLoader(webView)
        let display = ExternalDisplay(source: DisplayScenes.shared, surface: SceneRoomSurface(scenes: DisplayScenes.shared))
        let (pairing, ports, classes, riderTransport) = Self.makePairing()
        let riderSession = RiderSession(transport: riderTransport)
        // The pairing screen (issue #925) is drawn natively over the page; the controller wires the
        // service's unpair to instructor mode closing.
        let pairingUi = PairingUi(service: pairing, ports: ports, screens: PairingScreenView(host: self), ticker: SecondTicker())
        let controller = ModeController(
            lock: DeviceLock(),
            screens: screens,
            loader: loader,
            pairing: pairingUi,
            awake: KeepAwake(AppIdleTimer()),
            display: display,
            rider: riderSession,
            classes: classes
        ) { failed in
            fatalError("classbeat: the mode switch could not drop \(failed)")
        }
        self.pairing = pairing
        self.riderSession = riderSession
        self.classes = classes
        let rider = RiderModePlugin()
        rider.controller = controller
        let instructor = InstructorModePlugin()
        instructor.controller = controller
        bridge.registerPluginInstance(rider)
        bridge.registerPluginInstance(instructor)
        self.screens = screens
        self.loader = loader
        self.controller = controller
        WebViewFactory.lock(webView, bridge: bridge, gate: controller, browser: SafariBrowser()) { [weak controller] in controller?.exposed }
    }

    override func viewDidLoad() {
        // Capacitor asks for its start URL here; the gate refuses it, as no mode is open yet.
        super.viewDidLoad()
        guard let controller = controller, let pairing = pairing, let riderSession = riderSession else {
            fatalError("classbeat: the mode holder is missing")
        }
        // The stored pairing is read before the mode starts, so the holder sees it.
        pairing.load()
        let device = PhoneDevice(lock: DeviceLock()) { [weak pairing] in pairing?.paired ?? false }
        do {
            let store = DefaultsModeStore(base: try? ClassCacheFolder.applicationSupport())
            try controller.start(device: device, store: store, parts: ModeParts.teardown(rider: riderSession))
        } catch {
            fatalError("classbeat: the mode holder could not start")
        }
        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(stopped), name: UIApplication.didEnterBackgroundNotification, object: nil)
        center.addObserver(self, selector: #selector(resumed), name: UIApplication.willEnterForegroundNotification, object: nil)
        center.addObserver(self, selector: #selector(terminating), name: UIApplication.willTerminateNotification, object: nil)
    }

    /// The mode the app is in, for the tests.
    var mode: Mode? { controller?.current }

    @objc private func stopped() {
        controller?.stopped()
    }

    @objc private func resumed() {
        controller?.resumed()
    }

    /// The app goes: the rider token goes with it.
    @objc private func terminating() {
        riderSession?.drop()
    }

    /// This screen is gone for good, though the app may go on and make another (SceneDelegate): its
    /// class sync, its reads, its pairing and its mode stop, so nothing of them reads, stores or deletes anything beside
    /// the next one's. What is stored stays.
    func close() {
        controller?.close()
        classes?.close()
        riderSession?.drop()
    }

    /// The pairing (issue #896): the first-launch wipe runs before anything reads the Keychain, the
    /// class cache is made excluded from backup, and the backend is the one fixed in the build
    /// (BackendSetting, ADR 0016 section 4). With none the phone pairs nothing.
    /// Rider mode's transport (issue #1144) and the class intents (issue #1133) come with it, on the same
    /// origin and the same calls.
    private static func makePairing() -> (PairingService, PairingPorts, InstructorIntents, RiderTransport) {
        // A cache that cannot be kept out of backup closes pairing, never the app (issue #926).
        let keychain = SystemKeychain()
        let (store, cache) = ClassCacheFolder.launch(
            base: { try ClassCacheFolder.applicationSupport() },
            first: { FirstLaunch(base: $0, classesBefore: $1).run { KeychainSecretStore.deleteAll(keychain) } },
            store: { KeychainSecretStore(keychain: keychain) }
        )
        let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0"
        let ports = PhonePairingPorts(cache: cache, browser: SafariBrowser())
        let origin = OriginPolicy.parseBackendOrigin(BackendSetting.backendOrigin, allowLoopbackHttp: BuildFlavor.isDebug)
        let calls = backendTransport(origin: origin, debug: BuildFlavor.isDebug)
        let service = PairingService(
            origin: origin,
            allowLoopbackHttp: BuildFlavor.isDebug,
            version: version,
            transport: calls,
            store: store,
            ports: ports
        )
        let classes = InstructorIntents(pairing: service, cache: cache, transport: calls, work: ClassQueue.shared)
        return (service, ports, classes, riderTransport(origin: origin, debug: BuildFlavor.isDebug, calls: calls))
    }

    /// The one place the real transport is made: for the build's own origin, or offline with none.
    static func backendTransport(origin: String?, debug: Bool) -> BackendTransport {
        let post: (@escaping () -> Void) -> Void = { DispatchQueue.main.async(execute: $0) }
        guard let origin = origin else { return OfflineTransport(post: post) }
        return HttpsBackendTransport(buildOrigin: origin, allowLoopbackHttp: debug, post: post)
    }

    /// The one place rider mode's transport and its connections are made: for the build's own origin,
    /// or offline with none.
    static func riderTransport(origin: String?, debug: Bool, calls: BackendTransport) -> RiderTransport {
        guard let origin = origin else { return OfflineRiderTransport { DispatchQueue.main.async(execute: $0) } }
        let later: (Int, @escaping () -> Void) -> Void = { ms, run in
            DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(ms), execute: run)
        }
        return LiveRiderTransport(origin: origin, calls: calls, later: later) { RiderSocket(buildOrigin: origin, allowLoopbackHttp: debug) }
    }
}

/// Loads a bundled page in the main frame.
final class WebPageLoader: PageLoader {
    private weak var webView: WKWebView?

    init(_ webView: WKWebView) {
        self.webView = webView
    }

    func load(_ path: String) {
        guard let url = URL(string: NavigationPolicy.appOrigin + path) else { return }
        webView?.load(URLRequest(url: url))
    }
}

/// KeepAwake's ScreenFlag on a device: the app's idle timer (issue #897).
final class AppIdleTimer: ScreenFlag {
    func keepOn(_ on: Bool) {
        UIApplication.shared.isIdleTimerDisabled = on
    }
}
