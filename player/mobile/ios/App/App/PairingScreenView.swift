import UIKit

// The native pairing screen (issue #925, docs/design/app-pairing-ios.md): it draws
// PairingScreenModel's screens over the page with Android's layout (ModeScreens.kt). The web view
// cannot draw or read it. The edge swipe is "Cancel". The page is concealed whenever the app leaves
// the front, so the system's app-switcher snapshot never holds the code. Its text grows with the
// system's text size as far as no word is broken, and the page scrolls when it must.
final class PairingScreenView: NSObject, PairingScreens {
    private weak var host: UIViewController?
    private let reduceMotion: () -> Bool
    private let textSize: (UIView) -> UIContentSizeCategory
    private let focused: () -> Any?
    private let announce: (Any?) -> Void
    private var root: PairingStage?
    private var scroll: UIScrollView?
    private var page: UIView?
    /// The words on the screen now, to lay them out again when the window or the text size changes.
    private var current: PairingScreenModel.Screen?
    /// The window and the growth the page was last laid out for.
    private var fitted: (size: CGSize, insets: UIEdgeInsets, growth: CGFloat)?
    var press: (PairingScreenModel.Action) -> Void = { _ in }
    var setters: [(ScreenLine) -> Void] = []
    /// What gives each string that is never wrapped the size its line holds (PairingFit.swift), told the usual sizes.
    var ownSizes: [(Sizes) -> Void] = []
    private var kinds: [Int] = []
    /// The key that holds the focus when the screen opens, for VoiceOver and the tests.
    private(set) var initialFocus: UIButton?
    /// What VoiceOver was last sent to: it may not have got there yet when the page is built anew.
    private weak var sent: UIView?
    /// The app is not in front: a page built now starts hidden, so a screen shown in the
    /// background (a poll answered, a notice) never reaches the app switcher's snapshot.
    private var away = false

    /// The cross-fade, under the spec's 300 ms; none with Reduce Motion.
    static let fade = 0.2

    // docs/design tokens: stage, stage-raised, light-1, light-2, light-3, ink. No hue (rule 7).
    static let stage = UIColor(red: 0, green: 0, blue: 0, alpha: 1)
    static let stageRaised = UIColor(red: 0x17 / 255.0, green: 0x17 / 255.0, blue: 0x1c / 255.0, alpha: 1)
    static let light1 = UIColor(red: 0xf6 / 255.0, green: 0xf4 / 255.0, blue: 0xef / 255.0, alpha: 1)
    static let light2 = UIColor(red: 0xbd / 255.0, green: 0xba / 255.0, blue: 0xb2 / 255.0, alpha: 1)
    static let light3 = UIColor(red: 0x9a / 255.0, green: 0x97 / 255.0, blue: 0x8f / 255.0, alpha: 1)
    static let ink = UIColor(red: 0, green: 0, blue: 0, alpha: 1)

    /// `center` tells when the app leaves and regains the front (a test posts to its own).
    init(
        host: UIViewController,
        center: NotificationCenter = .default,
        reduceMotion: @escaping () -> Bool = { UIAccessibility.isReduceMotionEnabled },
        textSize: @escaping (UIView) -> UIContentSizeCategory = { $0.traitCollection.preferredContentSizeCategory },
        focused: @escaping () -> Any? = { UIAccessibility.focusedElement(using: .notificationVoiceOver) },
        announce: @escaping (Any?) -> Void = { UIAccessibility.post(notification: .layoutChanged, argument: $0) }
    ) {
        self.host = host
        self.reduceMotion = reduceMotion
        self.textSize = textSize
        self.focused = focused
        self.announce = announce
        super.init()
        center.addObserver(self, selector: #selector(conceal), name: UIApplication.willResignActiveNotification, object: nil)
        center.addObserver(self, selector: #selector(conceal), name: UIApplication.didEnterBackgroundNotification, object: nil)
        center.addObserver(self, selector: #selector(reveal), name: UIApplication.didBecomeActiveNotification, object: nil)
    }

    /// The screen showing, for the tests and the shell.
    var shown: UIView? { root }

    /// Whether the page is concealed (the app is not in front).
    var concealed: Bool { page?.isHidden ?? away }

    func show(_ screen: PairingScreenModel.Screen, press: @escaping (PairingScreenModel.Action) -> Void) {
        hide()
        guard let view = host?.view else { return }
        self.press = press
        current = screen
        let root = PairingStage(frame: view.bounds)
        root.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        root.backgroundColor = Self.stage
        // Takes every touch, so nothing reaches the page underneath.
        root.isUserInteractionEnabled = true
        let edge = UIScreenEdgePanGestureRecognizer(target: self, action: #selector(edged(_:)))
        edge.edges = .left
        root.addGestureRecognizer(edge)
        // The page sits in the safe area and scrolls when grown text is higher than it.
        let scroll = UIScrollView()
        scroll.translatesAutoresizingMaskIntoConstraints = false
        scroll.contentInsetAdjustmentBehavior = .never
        scroll.panGestureRecognizer.require(toFail: edge)
        root.addSubview(scroll)
        let safe = root.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            scroll.topAnchor.constraint(equalTo: safe.topAnchor),
            scroll.bottomAnchor.constraint(equalTo: safe.bottomAnchor),
            scroll.leadingAnchor.constraint(equalTo: safe.leadingAnchor),
            scroll.trailingAnchor.constraint(equalTo: safe.trailingAnchor),
        ])
        view.addSubview(root)
        self.root = root
        self.scroll = scroll
        fit()
        root.changed = { [weak self] in self?.refit() }
        // The safe area settles now, before VoiceOver is sent to a key of the page.
        root.layoutIfNeeded()
        root.accessibilityViewIsModal = true
        if !reduceMotion() {
            root.alpha = 0
            UIView.animate(withDuration: Self.fade) { root.alpha = 1 }
        }
        sent = initialFocus
        UIAccessibility.post(notification: .screenChanged, argument: initialFocus)
    }

    /// Lays the page out again when the text size changes, or the window while the text is grown.
    private func refit() {
        guard let root, let fitted else { return }
        let growth = Self.growth(textSize(root))
        let moved = root.bounds.size != fitted.size || root.safeAreaInsets != fitted.insets
        guard growth != fitted.growth || (growth > 1 && moved) else { return }
        // A safe area that only takes room leaves the views in place while the text still fits.
        if growth == fitted.growth, root.bounds.size == fitted.size, root.bounds.inset(by: fitted.insets).contains(root.bounds.inset(by: root.safeAreaInsets)) {
            self.fitted = (root.bounds.size, root.safeAreaInsets, growth)
            if settles() { return }
        }
        // The page is built anew, so a screen reader is taken back to what it was on, or was on its way to.
        let held = focused().map { $0 as AnyObject }
        let before = Self.stops(page)
        let index = before.firstIndex { $0 === held } ?? before.firstIndex { $0 === sent }
        fit()
        guard let index else { return }
        let stops = Self.stops(page)
        sent = stops.indices.contains(index) ? stops[index] : initialFocus
        announce(sent)
    }

    /// Lays the page out as it is, with what is never wrapped at the size its line holds; false when it does not fit.
    private func settles() -> Bool {
        guard let root, let scroll else { return true }
        // A key's wrapped words change its height once its width is known.
        for _ in 0..<2 {
            root.setNeedsLayout()
            root.layoutIfNeeded()
        }
        ownSize(root)
        return Self.fits(scroll)
    }

    private func ownSize(_ root: UIView) {
        let height = root.bounds.height
        let usual = Sizes(height: height, landscape: root.bounds.width > height)
        ownSizes.forEach { $0(usual) }
    }

    /// Builds the page at the system's text size, or at the largest below it that breaks no word.
    private func fit() {
        guard let root, let scroll, let screen = current else { return }
        var scale = Self.growth(textSize(root))
        fitted = (root.bounds.size, root.safeAreaInsets, scale)
        build(screen, scale, root, scroll)
        while scale > 1 {
            if settles() { return }
            scale = max(1, scale * 0.95)
            build(screen, scale, root, scroll)
        }
    }

    private func build(_ screen: PairingScreenModel.Screen, _ scale: CGFloat, _ root: UIView, _ scroll: UIScrollView) {
        page?.removeFromSuperview()
        setters = []
        ownSizes = []
        let landscape = root.bounds.width > root.bounds.height
        let size = Sizes(height: root.bounds.height, landscape: landscape, scale: scale)

        let lead = column()
        screen.lead.forEach { lead.addArrangedSubview(line($0, size)) }
        let act = column()
        // Keys sit 12 apart (app.md A6); the steps above them sit closer so 360x640 still fits.
        act.spacing = Sizes.keyGap
        screen.act.forEach {
            let view = line($0, size)
            act.addArrangedSubview(view)
            act.setCustomSpacing(Sizes.lineGap, after: view)
        }
        let keys = screen.keys.map { key($0, size) }
        // Grown words take the lines they need: none of a key's words is cut off.
        if scale > 1 { keys.forEach { $0.titleLabel?.numberOfLines = 0 } }
        if Self.inARow(screen) {
            // The code page's two keys share one row: "Cancel" at the left, the main key at the right
            // (app-pairing.md, Layout). Reading and focus order follow it.
            let row = UIStackView(arrangedSubviews: Array(keys.reversed()))
            row.axis = .horizontal
            row.alignment = .fill
            row.spacing = Sizes.keyGap
            act.addArrangedSubview(row)
        } else {
            keys.forEach { act.addArrangedSubview($0) }
        }
        kinds = screen.lines.map { $0.kind }

        let page = UIStackView()
        page.axis = landscape ? .horizontal : .vertical
        page.spacing = 16
        page.translatesAutoresizingMaskIntoConstraints = false
        page.isHidden = away
        if landscape {
            // Both columns start at the top of the safe area.
            page.distribution = .fillEqually
            page.alignment = .top
        } else {
            page.alignment = .fill
        }
        // Portrait: one column, the steps right after the time left and the keys after the steps.
        page.addArrangedSubview(lead)
        page.addArrangedSubview(act)
        lead.setContentHuggingPriority(.required, for: .vertical)
        act.setContentHuggingPriority(.required, for: .vertical)
        scroll.addSubview(page)
        let content = scroll.contentLayoutGuide
        NSLayoutConstraint.activate([
            page.topAnchor.constraint(equalTo: content.topAnchor, constant: 16),
            page.bottomAnchor.constraint(equalTo: content.bottomAnchor, constant: -16),
            page.leadingAnchor.constraint(equalTo: content.leadingAnchor, constant: 16),
            page.trailingAnchor.constraint(equalTo: content.trailingAnchor, constant: -16),
            page.widthAnchor.constraint(equalTo: scroll.frameLayoutGuide.widthAnchor, constant: -32),
        ])
        self.page = page
        // Explicit, not "whatever comes first": the screen says which key holds the focus (issue #1020, 5).
        initialFocus = keys.indices.contains(screen.focus) ? keys[screen.focus] : keys.first
    }

    func retext(_ screen: PairingScreenModel.Screen) -> Bool {
        let lines = screen.lines
        guard root != nil, lines.count == setters.count, lines.map({ $0.kind }) == kinds else { return false }
        zip(setters, lines).forEach { set, line in set(line) }
        current = screen
        if let root, let fitted, fitted.growth > 1 { ownSize(root) }
        return true
    }

    func hide() {
        root?.removeFromSuperview()
        root = nil
        scroll = nil
        page = nil
        current = nil
        fitted = nil
        sent = nil
        setters = []
        ownSizes = []
        kinds = []
        initialFocus = nil
        press = { _ in }
    }

    @objc private func edged(_ gesture: UIScreenEdgePanGestureRecognizer) {
        if gesture.state == .recognized || gesture.state == .ended { swiped() }
    }

    /// A finished swipe from the left edge: "Cancel", as the system's back gesture would be.
    func swiped() {
        press(.cancel)
    }

    /// The app is leaving the front: the page goes, so the app switcher shows a blank stage.
    @objc private func conceal() {
        away = true
        page?.isHidden = true
    }

    @objc private func reveal() {
        away = false
        page?.isHidden = false
    }
}

/// A tick once a second on the main run loop, for the code's countdown.
final class SecondTicker: Ticker {
    private var timer: Timer?

    func start(_ tick: @escaping () -> Void) {
        stop()
        timer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { _ in tick() }
    }

    func stop() {
        timer?.invalidate()
        timer = nil
    }
}
