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
    private var root: PairingStage?
    private var scroll: UIScrollView?
    private var page: UIView?
    /// The words on the screen now, to lay them out again when the window or the text size changes.
    private var current: PairingScreenModel.Screen?
    /// The window and the growth the page was last laid out for.
    private var fitted: (size: CGSize, insets: UIEdgeInsets, growth: CGFloat)?
    var press: (PairingScreenModel.Action) -> Void = { _ in }
    var setters: [(ScreenLine) -> Void] = []
    private var kinds: [Int] = []
    /// The key that holds the focus when the screen opens, for VoiceOver and the tests.
    private(set) var initialFocus: UIButton?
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
        textSize: @escaping (UIView) -> UIContentSizeCategory = { $0.traitCollection.preferredContentSizeCategory }
    ) {
        self.host = host
        self.reduceMotion = reduceMotion
        self.textSize = textSize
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
        root.accessibilityViewIsModal = true
        if !reduceMotion() {
            root.alpha = 0
            UIView.animate(withDuration: Self.fade) { root.alpha = 1 }
        }
        UIAccessibility.post(notification: .screenChanged, argument: initialFocus)
    }

    /// Lays the page out again when the text size changes, or the window while the text is grown.
    private func refit() {
        guard let root, let fitted else { return }
        let growth = Self.growth(textSize(root))
        let moved = root.bounds.size != fitted.size || root.safeAreaInsets != fitted.insets
        if growth != fitted.growth || (growth > 1 && moved) { fit() }
    }

    /// Builds the page at the system's text size, or at the largest below it that breaks no word.
    private func fit() {
        guard let root, let scroll, let screen = current else { return }
        var scale = Self.growth(textSize(root))
        fitted = (root.bounds.size, root.safeAreaInsets, scale)
        build(screen, scale, root, scroll)
        while scale > 1 {
            // A key's wrapped words change its height once its width is known.
            root.layoutIfNeeded()
            root.layoutIfNeeded()
            if Self.wordsFit(scroll) { return }
            scale = max(1, scale * 0.95)
            build(screen, scale, root, scroll)
        }
    }

    private func build(_ screen: PairingScreenModel.Screen, _ scale: CGFloat, _ root: UIView, _ scroll: UIScrollView) {
        page?.removeFromSuperview()
        setters = []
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

    /// Whether every word under `view` fits its line. A line may also break after "/" or "-".
    private static func wordsFit(_ view: UIView) -> Bool {
        if let label = view as? UILabel {
            // The code is one line, with its letters spaced out.
            if label.numberOfLines == 1 { return (label.attributedText?.size().width ?? 0) <= label.bounds.width }
            var parts = [""]
            for letter in label.text ?? "" {
                if letter == " " {
                    parts.append("")
                    continue
                }
                parts[parts.count - 1].append(letter)
                if letter == "/" || letter == "-" { parts.append("") }
            }
            return parts.allSatisfy { oneLine($0, label) }
        }
        return view.subviews.allSatisfy { wordsFit($0) }
    }

    /// Whether `word` takes one line of `label`'s width, as a label itself breaks it: a measure of the
    /// string alone can be a fraction of a point short of what the label needs.
    private static func oneLine(_ word: String, _ label: UILabel) -> Bool {
        let probe = UILabel()
        probe.font = label.font
        probe.numberOfLines = 0
        probe.text = word
        let room = CGSize(width: label.bounds.width, height: CGFloat.greatestFiniteMagnitude)
        return probe.sizeThatFits(room).height < label.font.lineHeight * 1.5
    }

    func retext(_ screen: PairingScreenModel.Screen) -> Bool {
        let lines = screen.lines
        guard root != nil, lines.count == setters.count, lines.map({ $0.kind }) == kinds else { return false }
        zip(setters, lines).forEach { set, line in set(line) }
        current = screen
        return true
    }

    func hide() {
        root?.removeFromSuperview()
        root = nil
        scroll = nil
        page = nil
        current = nil
        fitted = nil
        setters = []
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

/// The pairing screen's ground: it tells when its window, safe area or text size may have changed.
final class PairingStage: UIView {
    var changed: () -> Void = {}

    override func layoutSubviews() {
        super.layoutSubviews()
        changed()
    }

    override func safeAreaInsetsDidChange() {
        super.safeAreaInsetsDidChange()
        self.setNeedsLayout()
    }

    override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
        super.traitCollectionDidChange(previousTraitCollection)
        self.setNeedsLayout()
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
