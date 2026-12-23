import UIKit

// The one window (Info.plist's UIApplicationSceneManifest names this class): the locked shell.
final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(
        _ scene: UIScene,
        willConnectTo session: UISceneSession,
        options connectionOptions: UIScene.ConnectionOptions
    ) {
        guard let windowScene = scene as? UIWindowScene else { return }
        let window = UIWindow(windowScene: windowScene)
        window.rootViewController = ShellViewController()
        window.makeKeyAndVisible()
        self.window = window
    }

    /// The system took the scene back while the app was away; it may make another later, with a new
    /// shell. This one stops first (issue #1133).
    func sceneDidDisconnect(_ scene: UIScene) {
        (window?.rootViewController as? ShellViewController)?.close()
        window = nil
    }
}
