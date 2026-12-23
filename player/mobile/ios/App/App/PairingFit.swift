import UIKit

// How the pairing screen's grown text fits its lines (docs/design/app.md, "Text size on native screens"): no word
// is broken; a string that is never wrapped, the pairing code and an e-mail address, grows only as far as its own
// line holds it and does not hold the rest back; and the code stays the largest text on its page.
extension PairingScreenView {
    /// How much larger than every other text the code is at the least.
    static let codeLead: CGFloat = 1.05

    /// Whether the page under `view` can keep its size, once what is never wrapped has its own.
    static func fits(_ view: UIView) -> Bool {
        let shown = labels(view)
        if let code = shown.first(where: { $0.numberOfLines == 1 }) {
            guard shown.allSatisfy({ $0 === code || $0.font.pointSize * codeLead <= code.font.pointSize }) else { return false }
        }
        return shown.allSatisfy { wordsFit($0) }
    }

    /// Gives the code the largest size, up to the one it has, that its line holds, and never less than `least`, its
    /// size at the default text size.
    static func keepOnOneLine(_ code: UILabel, _ least: CGFloat) {
        while code.font.pointSize > least, (code.attributedText?.size().width ?? 0) > code.bounds.width {
            code.font = PairingFonts.number(max(least, code.font.pointSize * 0.95))
            spell(code, code.text ?? "")
        }
    }

    /// A grown line that ends in an e-mail address. The address is one of its words while all of them take one
    /// line. Otherwise it has a line of its own under them, since a label may break one after a "-", and is made
    /// smaller when that is not enough. A screen reader stops once, as at any other line.
    func addressLine(_ words: String, _ size: Sizes) -> UIView {
        let said = text(words, size.status, Self.light1, bold: false)
        let own = text("", size.status, Self.light1, bold: false)
        own.isHidden = true
        let row = UIStackView(arrangedSubviews: [said, own])
        row.axis = .vertical
        row.alignment = .fill
        [said, own].forEach { $0.isAccessibilityElement = false }
        row.isAccessibilityElement = true
        row.accessibilityLabel = words
        setters.append { [weak row] line in row?.accessibilityLabel = line.words }
        ownSizes.append { [weak row, weak said, weak own] usual in
            guard let words = row?.accessibilityLabel, let said, let own else { return }
            let width = said.bounds.width
            let address = Self.address(words) ?? ""
            let whole = Self.oneLine(words, said.font, width)
            own.isHidden = whole
            said.text = whole ? words : String(words.dropLast(address.count + 1))
            var points = said.font.pointSize
            while points > usual.status, !Self.oneLine(address, PairingFonts.text(points, bold: false), width) {
                points = max(usual.status, points * 0.95)
            }
            own.text = address
            own.font = PairingFonts.text(points, bold: false)
        }
        return row
    }

    /// The e-mail address `words` end in, if they do.
    static func address(_ words: String) -> String? {
        guard let end = words.split(separator: " ").reversed().first, end.contains("@") else { return nil }
        return String(end)
    }

    /// Whether every word of `label` fits its line. A line may also break after "/" or "-". What is never wrapped
    /// is not looked at here.
    private static func wordsFit(_ label: UILabel) -> Bool {
        if label.numberOfLines == 1 { return true }
        let kept = address(label.text ?? "")
        for word in (label.text ?? "").split(separator: " ") where String(word) != kept {
            var parts = [""]
            for letter in word {
                parts[parts.count - 1].append(letter)
                if letter == "/" || letter == "-" { parts.append("") }
            }
            guard parts.allSatisfy({ oneLine($0, label.font, label.bounds.width) }) else { return false }
        }
        return true
    }

    /// Whether `words` take one line of `width`, as a label itself breaks them: a measure of the string alone can
    /// be a fraction of a point short of what the label needs.
    private static func oneLine(_ words: String, _ font: UIFont, _ width: CGFloat) -> Bool {
        let probe = UILabel()
        probe.font = font
        probe.numberOfLines = 0
        probe.text = words
        let room = CGSize(width: width, height: CGFloat.greatestFiniteMagnitude)
        return probe.sizeThatFits(room).height < font.lineHeight * 1.5
    }

    private static func labels(_ view: UIView) -> [UILabel] {
        // The page may be hidden while it is fitted (the app is away), but not a label that shows.
        if let label = view as? UILabel { return label.isHidden ? [] : [label] }
        return view.subviews.flatMap { labels($0) }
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
