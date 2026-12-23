import UIKit

// The one window (Info.plist's UIApplicationSceneManifest names this class): the locked shell,
// made once the phone is unlocked (UnlockWait). Until then the window is empty.
final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?
    private let shellWait = UnlockWait(SystemPhoneData())

    func scene(
        _ scene: UIScene,
        willConnectTo session: UISceneSession,
        options connectionOptions: UIScene.ConnectionOptions
    ) {
        guard let windowScene = scene as? UIWindowScene else { return }
        let window = UIWindow(windowScene: windowScene)
        self.window = window
        // A scene taken back meanwhile has no window, and gets no shell.
        shellWait.whenReadable { [weak self] in self?.window?.rootViewController = ShellViewController() }
        if window.rootViewController == nil { window.rootViewController = UIViewController() }
        window.makeKeyAndVisible()
    }

    /// The system took the scene back while the app was away; it may make another later, with a new
    /// shell. This one stops first (issue #1133).
    func sceneDidDisconnect(_ scene: UIScene) {
        (window?.rootViewController as? ShellViewController)?.close()
        window = nil
    }
}
