import UIKit

// The pairing screen's parts, as Android's ScreenViews draws them: each line of a screen and each key,
// apart from PairingScreenView, which lays them out.
extension PairingScreenView {
    /// The code page's keys share a row; a plate's stay stacked, in the order built.
    static func inARow(_ screen: PairingScreenModel.Screen) -> Bool {
        let plate = screen.lead.contains { if case .plate = $0 { return true } else { return false } }
        return screen.keys.count == 2 && !plate
    }

    /// Upright the page is one column, the steps right after the time left and the keys after the steps; sideways it
    /// is two, both from the top of the safe area.
    static func shape(_ page: UIStackView, landscape: Bool) {
        page.axis = landscape ? .horizontal : .vertical
        page.distribution = landscape ? .fillEqually : .fill
        page.alignment = landscape ? .top : .fill
    }

    func column() -> UIStackView {
        let column = UIStackView()
        column.axis = .vertical
        column.alignment = .fill
        column.spacing = Sizes.lineGap
        return column
    }

    func line(_ line: ScreenLine, _ size: Sizes) -> UIView {
        switch line {
        case let .code(code):
            let box = panel(Self.stageRaised)
            box.addArrangedSubview(text("Code", size, Self.light2) { PairingFonts.text($0.label, bold: true) })
            // The largest text on the screen, never wrapped, read letter by letter by VoiceOver.
            let label = text(code, size, Self.light1) { PairingFonts.number($0.value * Sizes.codeScale) }
            label.numberOfLines = 1
            label.adjustsFontSizeToFitWidth = false
            label.accessibilityIdentifier = "pairing.code"
            box.addArrangedSubview(label)
            setters.append { [weak label] line in
                guard case let .code(code) = line else { return }
                Self.spell(label, code)
            }
            Self.spell(label, code)
            sizers.append { [weak label] _ in Self.spell(label, label?.text ?? "") }
            ownSizes.append { [weak label] usual in
                if let label { Self.keepOnOneLine(label, usual.value * Sizes.codeScale) }
            }
            return box
        case let .plate(head, body):
            let box = panel(Self.light1)
            let top = text(head, size, Self.ink) { PairingFonts.text($0.status, bold: true) }
            let rest = text(body, size, Self.ink) { PairingFonts.text($0.status, bold: false) }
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
            let numeral = text("\(number)", size, Self.light1) { PairingFonts.number($0.status) }
            numeral.setContentHuggingPriority(.required, for: .horizontal)
            numeral.setContentCompressionResistancePriority(.required, for: .horizontal)
            // One width for every numeral, so the three steps' words start at the same x (the digits differ in width).
            let width = numeral.widthAnchor.constraint(equalToConstant: Self.widestNumeral(numeral.font))
            width.isActive = true
            sizers.append { [weak numeral, weak width] _ in
                if let numeral { width?.constant = Self.widestNumeral(numeral.font) }
            }
            let said = text(words, size, Self.light1) { PairingFonts.text($0.status, bold: false) }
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
            let marker = text("\u{25CB}", size, Self.light1) { PairingFonts.text($0.status, bold: false) }
            marker.setContentHuggingPriority(.required, for: .horizontal)
            marker.setContentCompressionResistancePriority(.required, for: .horizontal)
            let said = text(words, size, Self.light1) { PairingFonts.text($0.status, bold: false) }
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
        case let .tag(words) where size.grown:
            // Grown, the dot has a column of its own, so it never stands alone on a line.
            let dot = text("\u{25CF}", size, Self.light2) { PairingFonts.text($0.tag, bold: true) }
            dot.setContentHuggingPriority(.required, for: .horizontal)
            dot.setContentCompressionResistancePriority(.required, for: .horizontal)
            let said = text(words, size, Self.light2) { PairingFonts.text($0.tag, bold: true) }
            let row = UIStackView(arrangedSubviews: [dot, said])
            row.axis = .horizontal
            row.alignment = .firstBaseline
            row.spacing = 8
            [dot, said].forEach { $0.isAccessibilityElement = false }
            row.isAccessibilityElement = true
            row.accessibilityLabel = words
            setters.append { [weak row, weak said] line in
                guard case let .tag(words) = line else { return }
                said?.text = words
                row?.accessibilityLabel = words
            }
            return row
        case let .text(words) where Self.address(words) != nil:
            return addressLine(words, size)
        default:
            let label: UILabel
            switch line {
            case .tag: label = text(line.words, size, Self.light2) { PairingFonts.text($0.tag, bold: true) }
            case .note: label = text(line.words, size, Self.light2) { PairingFonts.text($0.label, bold: false) }
            case .title:
                label = text(line.words, size, Self.light1) { PairingFonts.number($0.value) }
                label.accessibilityTraits = .header
            default: label = text(line.words, size, Self.light1) { PairingFonts.text($0.status, bold: false) }
            }
            setters.append { [weak label] line in label?.text = line.words }
            return label
        }
    }

    static func spell(_ label: UILabel?, _ code: String) {
        label?.text = code
        label?.attributedText = NSAttributedString(string: code, attributes: [
            .font: label?.font ?? PairingFonts.number(21),
            .foregroundColor: light1,
            .kern: (label?.font.pointSize ?? 21) * 0.15,
        ])
        label?.accessibilityAttributedLabel = NSAttributedString(string: code, attributes: [.accessibilitySpeechSpellOut: true])
    }

    /// The width of the widest digit in `font`.
    private static func widestNumeral(_ font: UIFont) -> CGFloat {
        ceil((0...9).map { ("\($0)" as NSString).size(withAttributes: [.font: font as Any]).width }.max() ?? 0)
    }

    /// A label in `font` for the page's sizes, now and when the page is laid out for others.
    func text(_ words: String, _ size: Sizes, _ color: UIColor, _ font: @escaping (Sizes) -> UIFont) -> UILabel {
        let label = UILabel()
        label.text = words
        label.font = font(size)
        sizers.append { [weak label] size in label?.font = font(size) }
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

    func key(_ key: PairingScreenModel.Key, _ size: Sizes) -> UIButton {
        let button = UIButton(type: .custom)
        button.setTitle(key.label, for: .normal)
        button.setTitleColor(key.main ? Self.ink : Self.light1, for: .normal)
        button.titleLabel?.font = PairingFonts.text(size.status, bold: true)
        sizers.append { [weak button] size in button?.titleLabel?.font = PairingFonts.text(size.status, bold: true) }
        // At most two lines (the arrangement settled on #989); both keys of a row grow together.
        button.titleLabel?.numberOfLines = 2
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

    /// What a screen reader stops at under `view`, in reading order: a row read as one, a label or a key.
    static func stops(_ view: UIView?) -> [UIView] {
        guard let view else { return [] }
        if view is UILabel || view is UIButton || (view is UIStackView && view.isAccessibilityElement) { return [view] }
        return view.subviews.flatMap { stops($0) }
    }
}
