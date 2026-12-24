import UIKit

// The native screens' text sizes (issues #925 and #1263, app.md A1), apart from the views that draw them.
extension PairingScreenView {
    /// How much the system's text size enlarges text: its size over the default, and 1 at the default and
    /// below, so that no text goes under app.md A1's floors. The system's largest is about 3.
    static func growth(_ category: UIContentSizeCategory) -> CGFloat {
        let traits = UITraitCollection(preferredContentSizeCategory: category)
        return max(1, UIFontMetrics.default.scaledValue(for: 100, compatibleWith: traits) / 100)
    }

    /// Whether what a page is laid out for differs from the window it was laid out in. Its texts take the window's
    /// height and which way up it is; grown text is fitted to the width and the safe area too.
    static func moved(_ root: UIView, _ size: CGSize, _ insets: UIEdgeInsets, grown: Bool) -> Bool {
        let now = root.bounds.size
        if grown { return now != size || root.safeAreaInsets != insets }
        return now.height != size.height || (now.width > now.height) != (size.width > size.height)
    }

    /// The spec's floors (app.md A1): the cap height as a share of the window height, portrait or
    /// landscape, never under the pixel floor. Sizes are points, so each tier's cap height is divided
    /// by its face's cap-height ratio (the fonts' OS/2 sCapHeight over the em), then raised by `margin` (5.1 %, so rounding stays over the 5 % of app.md "Measurable checks")
    /// so rounding never lands under a floor.
    struct Sizes {
        static let codeScale: CGFloat = 1.25
        static let touch: CGFloat = 64
        /// The least gap between two keys (app.md A6), and the gap between lines.
        static let keyGap: CGFloat = 12
        static let lineGap: CGFloat = 8
        /// Cap height over the em: Big Shoulders Display 1600/2000, Atkinson Hyperlegible 668/1000.
        static let numberCap: CGFloat = 0.8
        static let textCap: CGFloat = 0.668
        static let margin: CGFloat = 1.051
        /// The mode tag's extra headroom over the label tier, so it clears its floor x 1.05 by well over a pixel.
        static let tagHeadroom: CGFloat = 1.1
        /// A1's floors as (portrait share, landscape share, pixels): values, status/keys/steps/plates, labels.
        static let valueFloor: (CGFloat, CGFloat, CGFloat) = (0.034, 0.06, 21)
        static let statusFloor: (CGFloat, CGFloat, CGFloat) = (0.019, 0.034, 12.5)
        static let labelFloor: (CGFloat, CGFloat, CGFloat) = (0.015, 0.027, 10)

        /// The title's points; the code is `codeScale` times it.
        let value: CGFloat
        /// Steps, plates, the countdown and the keys.
        let status: CGFloat
        /// "Code", the mode tag and the notes.
        let label: CGFloat
        /// The mode tag: the label tier with headroom; the other label texts keep `label`.
        let tag: CGFloat

        /// The cap height a tier needs in this window, in points.
        static func cap(_ floor: (CGFloat, CGFloat, CGFloat), height: CGFloat, landscape: Bool) -> CGFloat {
            max(height * (landscape ? floor.1 : floor.0), floor.2) * margin
        }

        /// Whether the text is above its size at the default text size.
        let grown: Bool

        /// `scale` is the one factor every text takes over its size at the default text size.
        init(height: CGFloat, landscape: Bool, scale: CGFloat = 1) {
            grown = scale > 1
            value = Self.cap(Self.valueFloor, height: height, landscape: landscape) / Self.numberCap * scale
            status = Self.cap(Self.statusFloor, height: height, landscape: landscape) / Self.textCap * scale
            label = Self.cap(Self.labelFloor, height: height, landscape: landscape) / Self.textCap * scale
            tag = label * Self.tagHeadroom
        }
    }
}
