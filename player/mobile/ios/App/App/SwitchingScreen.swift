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

    let tagLine = UILabel()
    let title = UILabel()
    let marker = UILabel()
    let said = UILabel()
    private let textSize: (UIView) -> UIContentSizeCategory

    init(rider: Bool, frame: CGRect, textSize: @escaping (UIView) -> UIContentSizeCategory) {
        self.textSize = textSize
        super.init(frame: frame)
        self.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        self.backgroundColor = PairingScreenView.stage
        self.accessibilityViewIsModal = true
        for line in Self.words(rider: rider) {
            switch line {
            case let .tag(words):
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

    override func layoutSubviews() {
        super.layoutSubviews()
        let landscape = self.bounds.width > self.bounds.height
        let page = self.bounds.inset(by: self.safeAreaInsets).insetBy(dx: Self.edge, dy: Self.edge)
        let width = landscape ? (page.width - Self.edge) / 2 : page.width
        let sizes = PairingScreenView.Sizes(height: self.bounds.height, landscape: landscape)
        let traits = UITraitCollection(preferredContentSizeCategory: textSize(self))
        // The system's text size over its default; a smaller one never takes the text under app.md A1's floors.
        var scale = max(1, UIFontMetrics.default.scaledValue(for: 100, compatibleWith: traits) / 100)
        while !arrange(sizes, scale, page, width), scale > 1 {
            scale = max(1, scale * 0.95)
        }
    }

    /// Lays the lines out at `scale`; false when they run past the page or a word does not fit its line.
    private func arrange(_ sizes: PairingScreenView.Sizes, _ scale: CGFloat, _ page: CGRect, _ width: CGFloat) -> Bool {
        tagLine.font = PairingFonts.text(sizes.tag * scale, bold: true)
        title.font = PairingFonts.number(sizes.value * scale)
        marker.font = PairingFonts.text(sizes.status * scale, bold: false)
        said.font = marker.font
        let mark = ceil(marker.sizeThatFits(page.size).width)
        let indent = mark + Self.markerGap
        var y = page.minY
        var whole = true
        for label in [tagLine, title, said] {
            let x = label === said ? page.minX + indent : page.minX
            let room = label === said ? width - indent : width
            let height = ceil(label.sizeThatFits(CGSize(width: room, height: CGFloat.greatestFiniteMagnitude)).height)
            label.frame = CGRect(x: x, y: y, width: room, height: height)
            whole = whole && Self.wordsFit(label, room)
            y += height + Self.gap
        }
        marker.frame = CGRect(x: page.minX, y: said.frame.minY, width: mark, height: ceil(marker.sizeThatFits(page.size).height))
        return whole && said.frame.maxY <= page.maxY
    }

    private static func wordsFit(_ label: UILabel, _ width: CGFloat) -> Bool {
        let words = (label.text ?? "").split(separator: " ")
        return words.allSatisfy { (String($0) as NSString).size(withAttributes: [.font: label.font as Any]).width <= width }
    }
}
