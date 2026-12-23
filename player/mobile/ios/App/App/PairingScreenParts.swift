import UIKit

// The pairing screen's parts, as Android's ScreenViews draws them: each line of a screen and each key,
// apart from PairingScreenView, which lays them out.
extension PairingScreenView {
    /// The code page's keys share a row; a plate's stay stacked, in the order built.
    static func inARow(_ screen: PairingScreenModel.Screen) -> Bool {
        let plate = screen.lead.contains { if case .plate = $0 { return true } else { return false } }
        return screen.keys.count == 2 && !plate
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
        case let .tag(words) where size.grown:
            // Grown, the dot has a column of its own, so it never stands alone on a line.
            let dot = text("\u{25CF}", size.tag, Self.light2, bold: true)
            dot.setContentHuggingPriority(.required, for: .horizontal)
            dot.setContentCompressionResistancePriority(.required, for: .horizontal)
            let said = text(words, size.tag, Self.light2, bold: true)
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

    func key(_ key: PairingScreenModel.Key, _ size: Sizes) -> UIButton {
        let button = UIButton(type: .custom)
        button.setTitle(key.label, for: .normal)
        button.setTitleColor(key.main ? Self.ink : Self.light1, for: .normal)
        button.titleLabel?.font = PairingFonts.text(size.status, bold: true)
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

    /// Whether every word under `view` fits its line. A line may also break after "/" or "-".
    static func wordsFit(_ view: UIView) -> Bool {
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

    /// What a screen reader stops at under `view`, in reading order: a row read as one, a label or a key.
    static func stops(_ view: UIView?) -> [UIView] {
        guard let view else { return [] }
        if view is UILabel || view is UIButton || (view is UIStackView && view.isAccessibilityElement) { return [view] }
        return view.subviews.flatMap { stops($0) }
    }
}
