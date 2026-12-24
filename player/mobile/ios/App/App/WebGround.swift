import UIKit

// What the web view stands on (issue #1287, docs/design/app.md, "System bars"): the app's black out to every edge
// of the screen, and on it the page, inside the safe area. This one place keeps every page the app shows clear of
// the status bar, the notch and the home indicator, scrolled or not. The page's own `env(safe-area-inset-*)` are
// then zero, so no inset counts twice, and its shares of the height are shares of the space it has. The keyboard
// is the web view's own to make room for. The native screens lie over all of this, edge to edge.
final class WebGround: UIView {
    /// Puts the page on the ground.
    func hold(_ page: UIView) {
        self.backgroundColor = .black
        // What is scrolled past the page's edge is not drawn on the ground.
        page.clipsToBounds = true
        page.translatesAutoresizingMaskIntoConstraints = false
        self.addSubview(page)
        let safe = self.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            page.topAnchor.constraint(equalTo: safe.topAnchor),
            page.bottomAnchor.constraint(equalTo: safe.bottomAnchor),
            page.leftAnchor.constraint(equalTo: safe.leftAnchor),
            page.rightAnchor.constraint(equalTo: safe.rightAnchor),
        ])
    }
}
