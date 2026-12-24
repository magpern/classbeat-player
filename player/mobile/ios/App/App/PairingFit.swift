import UIKit

// How the pairing screen's grown text fits its lines (docs/design/app.md, "Text size on native screens"): no word
// is broken; a string that is never wrapped, the pairing code and an e-mail address, grows only as far as its own
// line holds it and does not hold the rest back; and the code stays the largest text on its page.
extension PairingScreenView {
    /// How much larger than every other text the code is at the least.
    static let codeLead: CGFloat = 1.05

    /// Lays all of it out: a key's wrapped words change its height once its width is known.
    static func spread(_ root: UIView) {
        for _ in 0..<2 {
            root.setNeedsLayout()
            root.layoutIfNeeded()
        }
    }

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

    /// A line that ends in an e-mail address. It is one label's words while all of them take one line. Otherwise the
    /// address has a line of its own under them, since a label may break one after a "-", is made smaller when that
    /// is not enough, never below `usual`, and is then broken (`addressLines`). A screen reader stops once, as at
    /// any other line, and hears the line as it was.
    func addressLine(_ words: String, _ size: Sizes) -> UIView {
        let said = text(words, size, Self.light1) { PairingFonts.text($0.status, bold: false) }
        let own = text("", size, Self.light1) { PairingFonts.text($0.status, bold: false) }
        own.isHidden = true
        let row = AddressRow(arrangedSubviews: [said, own])
        row.axis = .vertical
        row.alignment = .fill
        [said, own].forEach { $0.isAccessibilityElement = false }
        row.isAccessibilityElement = true
        row.accessibilityTraits = said.accessibilityTraits
        row.accessibilityLabel = words
        row.usual = size.status
        sizers.append { [weak row] size in
            row?.usual = size.status
            row?.setNeedsLayout()
        }
        setters.append { [weak row] line in
            row?.accessibilityLabel = line.words
            row?.setNeedsLayout()
        }
        row.arrange = { [weak row, weak said, weak own] in
            guard let row, let words = row.accessibilityLabel, let said, let own, row.bounds.width > 0 else { return }
            Self.lay(words, said, own, row.usual, row.bounds.width)
        }
        ownSizes.append { [weak row] usual in
            row?.usual = usual.status
            row?.arrange()
        }
        return row
    }

    /// Sets the line `words` in its two labels for `width`. Nothing is set that is already so: the row asks again
    /// whenever it is laid out.
    private static func lay(_ words: String, _ said: UILabel, _ own: UILabel, _ usual: CGFloat, _ width: CGFloat) {
        let address = Self.address(words)
        let whole = address == nil || oneLine(words, said.font, width)
        let first = whole ? words : String(words.dropLast((address ?? "").count + 1))
        var points = said.font.pointSize
        var rest = ""
        if !whole, let address {
            let fits = { (part: String) in Self.oneLine(part, PairingFonts.text(points, bold: false), width) }
            while points > usual, !fits(address) { points = max(usual, points * 0.95) }
            rest = fits(address) ? address : addressLines(address, fits: fits).joined(separator: "\n")
        }
        if said.text != first { said.text = first }
        if own.text != rest { own.text = rest }
        if own.font.pointSize != points { own.font = PairingFonts.text(points, bold: false) }
        if own.isHidden != whole { own.isHidden = whole }
    }

    /// Where an address too long for one line is broken (issue #1274): before the (last) "@", and inside a part only if
    /// that part alone does not fit. Android has the same rule (AddressBreaks.kt).
    static func addressLines(_ address: String, fits: (String) -> Bool) -> [String] {
        let parts = address.split(separator: "@", omittingEmptySubsequences: false)
        let local = parts.dropLast().joined(separator: "@")
        guard !local.isEmpty else { return partLines(address, fits) }
        return partLines(local, fits) + partLines("@" + String(parts[parts.count - 1]), fits)
    }

    /// `whole` on as few lines as it needs. Each is broken at the last place that still fits before a "." or after a
    /// "-" or "_", and where there is none, after the last character that fits.
    private static func partLines(_ whole: String, _ fits: (String) -> Bool) -> [String] {
        var lines: [String] = []
        var rest = Array(whole)
        while rest.count > 1, !fits(String(rest)) {
            var longest = 1
            var natural = 0
            for end in 1..<rest.count {
                guard fits(String(rest[..<end])) else { break }
                longest = end
                if rest[end] == "." || rest[end - 1] == "-" || rest[end - 1] == "_" { natural = end }
            }
            let cut = natural > 0 ? natural : longest
            lines.append(String(rest[..<cut]))
            rest = Array(rest[cut...])
        }
        if !rest.isEmpty { lines.append(String(rest)) }
        return lines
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

/// The row of a line that ends in an e-mail address: it lays the address out again for the width it is given.
final class AddressRow: UIStackView {
    var arrange: () -> Void = {}
    /// The line's points at the default text size.
    var usual: CGFloat = 0

    override func layoutSubviews() {
        super.layoutSubviews()
        arrange()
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
