import UIKit

// The native pairing screen (issue #925, docs/design/app-pairing-ios.md): it draws
// PairingScreenModel's screens over the page with Android's layout (ModeScreens.kt). The web view
// cannot draw or read it. The edge swipe is "Cancel". The page is concealed whenever the app leaves
// the front, so the system's app-switcher snapshot never holds the code.
final class PairingScreenView: NSObject, PairingScreens {
    private weak var host: UIViewController?
    private let reduceMotion: () -> Bool
    private var root: UIView?
    private var page: UIView?
    private var press: (PairingScreenModel.Action) -> Void = { _ in }
    private var setters: [(ScreenLine) -> Void] = []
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
    init(host: UIViewController, center: NotificationCenter = .default, reduceMotion: @escaping () -> Bool = { UIAccessibility.isReduceMotionEnabled }) {
        self.host = host
        self.reduceMotion = reduceMotion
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
        let landscape = view.bounds.width > view.bounds.height
        let size = Sizes(height: view.bounds.height, landscape: landscape)
        let root = UIView(frame: view.bounds)
        root.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        root.backgroundColor = Self.stage
        // Takes every touch, so nothing reaches the page underneath.
        root.isUserInteractionEnabled = true
        let edge = UIScreenEdgePanGestureRecognizer(target: self, action: #selector(edged(_:)))
        edge.edges = .left
        root.addGestureRecognizer(edge)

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
        root.addSubview(page)
        let safe = root.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            page.topAnchor.constraint(equalTo: safe.topAnchor, constant: 16),
            page.bottomAnchor.constraint(lessThanOrEqualTo: safe.bottomAnchor, constant: -16),
            page.leadingAnchor.constraint(equalTo: safe.leadingAnchor, constant: 16),
            page.trailingAnchor.constraint(equalTo: safe.trailingAnchor, constant: -16),
        ])
        view.addSubview(root)
        self.root = root
        self.page = page
        root.accessibilityViewIsModal = true
        if !reduceMotion() {
            root.alpha = 0
            UIView.animate(withDuration: Self.fade) { root.alpha = 1 }
        }
        // Explicit, not "whatever comes first": the screen says which key holds the focus (issue #1020, 5).
        initialFocus = keys.indices.contains(screen.focus) ? keys[screen.focus] : keys.first
        UIAccessibility.post(notification: .screenChanged, argument: initialFocus)
    }

    func retext(_ screen: PairingScreenModel.Screen) -> Bool {
        let lines = screen.lines
        guard root != nil, lines.count == setters.count, lines.map({ $0.kind }) == kinds else { return false }
        zip(setters, lines).forEach { set, line in set(line) }
        return true
    }

    func hide() {
        root?.removeFromSuperview()
        root = nil
        page = nil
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

    // The parts, as Android's ModeScreens draws them.

    /// The code page's keys share a row; a plate's stay stacked, in the order built.
    private static func inARow(_ screen: PairingScreenModel.Screen) -> Bool {
        let plate = screen.lead.contains { if case .plate = $0 { return true } else { return false } }
        return screen.keys.count == 2 && !plate
    }

    private func column() -> UIStackView {
        let column = UIStackView()
        column.axis = .vertical
        column.alignment = .fill
        column.spacing = Sizes.lineGap
        return column
    }

    private func line(_ line: ScreenLine, _ size: Sizes) -> UIView {
        switch line {
        case let .code(code):
            let box = panel(Self.stageRaised)
            box.addArrangedSubview(text("Code", size.label, Self.light2, bold: true))
            // The largest text on the screen, never wrapped, read letter by letter by VoiceOver.
            let label = text(code, size.value * Sizes.codeScale, Self.light1, bold: true)
            label.font = PairingFonts.number(size.value * Sizes.codeScale)
            label.numberOfLines = 1
            label.adjustsFontSizeToFitWidth = false
            label.accessibilityIdentifier = "pairing.code"
            box.addArrangedSubview(label)
            setters.append { [weak label] line in
                guard case let .code(code) = line else { return }
                Self.spell(label, code)
            }
            Self.spell(label, code)
            return box
        case let .plate(head, body):
            let box = panel(Self.light1)
            let top = text(head, size.status, Self.ink, bold: true)
            let rest = text(body, size.status, Self.ink, bold: false)
            box.addArrangedSubview(top)
            box.addArrangedSubview(rest)
            setters.append { [weak top, weak rest] line in
                guard case let .plate(head, body) = line else { return }
                top?.text = head
                rest?.text = body
            }
            return box
        case let .step(number, words):
            // The numeral in the number face, the words in the text face, side by side (app.css .steps).
            let numeral = text("\(number)", size.status, Self.light1, bold: true)
            numeral.font = PairingFonts.number(size.status)
            numeral.setContentHuggingPriority(.required, for: .horizontal)
            numeral.setContentCompressionResistancePriority(.required, for: .horizontal)
            // One width for every numeral, so the three steps' words start at the same x (the digits differ in width).
            let widest = (0...9).map { ("\($0)" as NSString).size(withAttributes: [.font: numeral.font as Any]).width }.max() ?? 0
            numeral.widthAnchor.constraint(equalToConstant: ceil(widest)).isActive = true
            let said = text(words, size.status, Self.light1, bold: false)
            let row = UIStackView(arrangedSubviews: [numeral, said])
            row.axis = .horizontal
            row.alignment = .firstBaseline
            row.spacing = 12
            // One VoiceOver stop per step, numeral and words together.
            [numeral, said].forEach { $0.isAccessibilityElement = false }
            row.isAccessibilityElement = true
            row.accessibilityLabel = "\(number). \(words)"
            setters.append { [weak row, weak numeral, weak said] line in
                guard case let .step(number, words) = line else { return }
                numeral?.text = "\(number)"
                said?.text = words
                row?.accessibilityLabel = "\(number). \(words)"
            }
            return row
        case let .working(words):
            // The still marker and the words side by side, so a wrapped second line hangs under the words.
            let marker = text("\u{25CB}", size.status, Self.light1, bold: false)
            marker.setContentHuggingPriority(.required, for: .horizontal)
            marker.setContentCompressionResistancePriority(.required, for: .horizontal)
            let said = text(words, size.status, Self.light1, bold: false)
            let row = UIStackView(arrangedSubviews: [marker, said])
            row.axis = .horizontal
            row.alignment = .firstBaseline
            row.spacing = 8
            [marker, said].forEach { $0.isAccessibilityElement = false }
            row.isAccessibilityElement = true
            row.accessibilityLabel = words
            setters.append { [weak row, weak said] line in
                guard case let .working(words) = line else { return }
                said?.text = words
                row?.accessibilityLabel = words
            }
            return row
        default:
            let label: UILabel
            switch line {
            case .tag: label = text(line.words, size.tag, Self.light2, bold: true)
            case .note: label = text(line.words, size.label, Self.light2, bold: false)
            case .title:
                label = text(line.words, size.value, Self.light1, bold: true)
                label.font = PairingFonts.number(size.value)
                label.accessibilityTraits = .header
            default: label = text(line.words, size.status, Self.light1, bold: false)
            }
            setters.append { [weak label] line in label?.text = line.words }
            return label
        }
    }

    private static func spell(_ label: UILabel?, _ code: String) {
        label?.text = code
        label?.attributedText = NSAttributedString(string: code, attributes: [
            .font: label?.font ?? PairingFonts.number(21),
            .foregroundColor: light1,
            .kern: (label?.font.pointSize ?? 21) * 0.15,
        ])
        label?.accessibilityAttributedLabel = NSAttributedString(string: code, attributes: [.accessibilitySpeechSpellOut: true])
    }

    private func text(_ words: String, _ points: CGFloat, _ color: UIColor, bold: Bool) -> UILabel {
        let label = UILabel()
        label.text = words
        label.font = PairingFonts.text(points, bold: bold)
        label.textColor = color
        label.numberOfLines = 0
        label.lineBreakMode = .byWordWrapping
        return label
    }

    private func panel(_ color: UIColor) -> UIStackView {
        let box = column()
        box.backgroundColor = color
        box.layer.cornerRadius = 8
        box.isLayoutMarginsRelativeArrangement = true
        box.directionalLayoutMargins = NSDirectionalEdgeInsets(top: 16, leading: 16, bottom: 16, trailing: 16)
        return box
    }

    private func key(_ key: PairingScreenModel.Key, _ size: Sizes) -> UIButton {
        let button = UIButton(type: .custom)
        button.setTitle(key.label, for: .normal)
        button.setTitleColor(key.main ? Self.ink : Self.light1, for: .normal)
        button.titleLabel?.font = PairingFonts.text(size.status, bold: true)
        // At most two lines (the arrangement settled on #989); both keys of a row grow together.
        button.titleLabel?.numberOfLines = 0
        button.titleLabel?.lineBreakMode = .byWordWrapping
        button.titleLabel?.textAlignment = .center
        button.backgroundColor = key.main ? Self.light1 : Self.stageRaised
        button.layer.cornerRadius = 8
        button.layer.borderWidth = 2
        button.layer.borderColor = (key.main ? Self.light1 : Self.light3).cgColor
        // The words are pinned to the key's edges, so a key whose words wrap grows to fit them
        // (the row's keys then share one height); the title alone would not make the key taller.
        if let words = button.titleLabel {
            words.translatesAutoresizingMaskIntoConstraints = false
            NSLayoutConstraint.activate([
                words.topAnchor.constraint(equalTo: button.topAnchor, constant: 12),
                words.bottomAnchor.constraint(equalTo: button.bottomAnchor, constant: -12),
                words.leadingAnchor.constraint(equalTo: button.leadingAnchor, constant: 16),
                words.trailingAnchor.constraint(equalTo: button.trailingAnchor, constant: -16),
            ])
        }
        button.contentEdgeInsets = UIEdgeInsets(top: 12, left: 16, bottom: 12, right: 16)
        button.heightAnchor.constraint(greaterThanOrEqualToConstant: Sizes.touch).isActive = true
        // In a row "Cancel" keeps its words' width; the main key takes the rest and wraps first.
        button.setContentHuggingPriority(key.main ? .defaultLow : .required, for: .horizontal)
        button.setContentCompressionResistancePriority(key.main ? .defaultLow : .required, for: .horizontal)
        let action = key.action
        button.addAction(UIAction { [weak self] _ in self?.press(action) }, for: .primaryActionTriggered)
        return button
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
