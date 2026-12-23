import UIKit

// The switching screen (issue #1259, docs/design/app-modes.md "Switching", mock-ups app-switching-*): the
// mode tag, the title, and the working marker with what is being closed, on the pairing screens' stage, in
// their faces, sizes and colours. It has no keys, does not animate and takes every touch. Upright it is one
// column; sideways it is the left half. Its text grows with the system's text size as far as the window
// holds all of it with no word broken.
final class SwitchingScreen: UIView {
    /// The three lines' words, in order.
    static func words(rider: Bool) -> [ScreenLine] {
        [
            .tag(rider ? "Rider mode" : "Instructor mode"),
            .title(rider ? "Switching to rider mode" : "Switching to instructor mode"),
            .working(rider ? "Closing instructor mode" : "Closing rider mode"),
        ]
    }

    /// The space around the page and between the columns, between two lines, and after the marker.
    private static let edge: CGFloat = 16
    private static let gap: CGFloat = 12
    private static let markerGap: CGFloat = 8

    /// The tag's dot, a column of its own when the text is grown, so that it never stands alone on a line.
    let dot = UILabel()
    let tagLine = UILabel()
    let title = UILabel()
    let marker = UILabel()
    let said = UILabel()
    private let textSize: (UIView) -> UIContentSizeCategory
    private let appeared: (UIView) -> Void
    /// The tag line's words, with the dot and without.
    private var dottedTag = ""
    private var plainTag = ""
    private var told = false

    /// `appeared` hears the title once, when the screen is first on screen.
    init(rider: Bool, frame: CGRect, textSize: @escaping (UIView) -> UIContentSizeCategory, appeared: @escaping (UIView) -> Void) {
        self.textSize = textSize
        self.appeared = appeared
        super.init(frame: frame)
        self.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        self.backgroundColor = PairingScreenView.stage
        self.accessibilityViewIsModal = true
        for line in Self.words(rider: rider) {
            switch line {
            case let .tag(words):
                dottedTag = line.words
                plainTag = words
                add(dot, "", PairingScreenView.light2)
                dot.text = nil
                dot.isAccessibilityElement = false
                add(tagLine, line.words, PairingScreenView.light2)
                tagLine.accessibilityLabel = words
            case let .working(words):
                // The still marker and the words side by side, so a wrapped second line hangs under the words.
                add(marker, "\u{25CB}", PairingScreenView.light1)
                marker.isAccessibilityElement = false
                add(said, words, PairingScreenView.light1)
            default:
                add(title, line.words, PairingScreenView.light1)
                title.accessibilityTraits = .header
            }
        }
    }

    required init?(coder: NSCoder) {
        return nil
    }

    private func add(_ label: UILabel, _ words: String, _ color: UIColor) {
        label.text = words
        label.textColor = color
        label.numberOfLines = 0
        label.lineBreakMode = .byWordWrapping
        self.addSubview(label)
    }

    // A start that finishes a switch shows this before the app's view is in the window (ModeHolder.start),
    // where a screen reader would not hear of it: it is told when the screen gets there.
    override func didMoveToWindow() {
        super.didMoveToWindow()
        guard self.window != nil, !told else { return }
        told = true
        // The window's text size and safe area are known only now.
        self.setNeedsLayout()
        self.layoutIfNeeded()
        appeared(title)
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let landscape = self.bounds.width > self.bounds.height
        let page = self.bounds.inset(by: self.safeAreaInsets).insetBy(dx: Self.edge, dy: Self.edge)
        let width = landscape ? (page.width - Self.edge) / 2 : page.width
        let sizes = PairingScreenView.Sizes(height: self.bounds.height, landscape: landscape)
        var scale = PairingScreenView.growth(textSize(self))
        while !arrange(sizes, scale, page, width), scale > 1 {
            scale = max(1, scale * 0.95)
        }
    }

    /// Lays the lines out at `scale`; false when they run past the page or a word does not fit its line.
    private func arrange(_ sizes: PairingScreenView.Sizes, _ scale: CGFloat, _ page: CGRect, _ width: CGFloat) -> Bool {
        let grown = scale > 1
        dot.text = grown ? "\u{25CF}" : nil
        tagLine.text = grown ? plainTag : dottedTag
        tagLine.font = PairingFonts.text(sizes.tag * scale, bold: true)
        dot.font = tagLine.font
        title.font = PairingFonts.number(sizes.value * scale)
        marker.font = PairingFonts.text(sizes.status * scale, bold: false)
        said.font = marker.font
        var y = page.minY
        var whole = true
        let rows: [(UILabel?, UILabel)] = [(grown ? dot : nil, tagLine), (nil, title), (marker, said)]
        for (mark, label) in rows {
            var indent: CGFloat = 0
            if let mark {
                let size = mark.sizeThatFits(page.size)
                mark.frame = CGRect(x: page.minX, y: y, width: ceil(size.width), height: ceil(size.height))
                indent = ceil(size.width) + Self.markerGap
            }
            let room = width - indent
            let height = ceil(label.sizeThatFits(CGSize(width: room, height: CGFloat.greatestFiniteMagnitude)).height)
            label.frame = CGRect(x: page.minX + indent, y: y, width: room, height: height)
            whole = whole && Self.wordsFit(label, room)
            y += height + Self.gap
        }
        return whole && said.frame.maxY <= page.maxY
    }

    private static func wordsFit(_ label: UILabel, _ width: CGFloat) -> Bool {
        let words = (label.text ?? "").split(separator: " ")
        return words.allSatisfy { (String($0) as NSString).size(withAttributes: [.font: label.font as Any]).width <= width }
    }
}
