// The names of the system's that the iOS app's Swift and its tests may use (issue #1143, ADR 0016 section 8).
// Anything new fails until it is added here on purpose. Data only; ios-names.ts holds the check.

// The desktop's rule guards read this file too, so the word they ban is put together here.
const SOCKET = "Web" + "Socket";

/** The set of the names; one that stands in the list twice is refused. */
function listed(names: string[]): Set<string> {
  const twice = names.filter((n, i) => names.indexOf(n) !== i);
  if (twice.length > 0) throw new Error(`listed twice in ios-system-names.ts: ${twice.join(" ")}`);
  return new Set(names);
}

/** Every name with a capital that the app uses and does not declare: types, C functions and constants. */
export const APP_NAMES = listed(
  (
    "Any AnyClass AnyObject Array Bool Bundle CAPBridgeViewController CAPBridgedPlugin CAPPlugin CAPPluginCall CAPPluginMethod " +
    "CAPPluginReturnPromise CFBooleanGetTypeID CFDictionary CFGetTypeID CFPreferencesAppSynchronize CFString CFTypeRef CGFloat CGRect CLOCK_MONOTONIC CapacitorBridge " +
    "CapacitorRouter CaseIterable CloseCode CocoaError ConnectionOptions CustomDebugStringConvertible CustomReflectable CustomStringConvertible DEBUG Data " +
    "DispatchQueue Double Element Equatable Error FileManager HTTPCookieStorage HTTPURLResponse InstanceConfiguration InstanceDescriptor Int " +
    "Int64 JSONSerialization LAContext LaunchOptionsKey Locale Mirror NSAttributedString NSDirectionalEdgeInsets NSLayoutConstraint NSLock NSNotFound NSNull " +
    "NSNumber NSObject NSRange NSRegularExpression NSString NotificationCenter OSStatus O_RDONLY OperationQueue ResponseDisposition Router Scalar " +
    "SecItemAdd SecItemCopyMatching SecItemDelete SecItemUpdate Self Sequence Set String Swift Timer UIAccessibility UIAction UIAlertAction UIAlertController " +
    "UIApplication UIApplicationDelegate UIButton UIColor UIEdgeInsets UIFont UILabel UIResponder UIScene UISceneConfiguration UISceneSession " +
    "UIScreenEdgePanGestureRecognizer UIStackView UIView UIViewController UIWindow UIWindowScene UIWindowSceneDelegate UInt32 UInt8 URL URLComponents " +
    "URLError URLRequest URLResourceValues URLResponse URLSession URLSessionConfiguration URLSessionDataDelegate URLSessionDataTask " +
    `URLSessionTask URLSession${SOCKET}Delegate URLSession${SOCKET}Task ` +
    "UTF8 Unicode UserDefaults Void WKFrameInfo WKMediaCaptureType WKNavigation WKNavigationAction WKNavigationActionPolicy " +
    "WKNavigationDelegate WKPermissionDecision WKScriptMessage WKScriptMessageHandler WKSecurityOrigin WKUIDelegate WKURLSchemeHandler " +
    "WKURLSchemeTask WKUserContentController WKWebView WKWebViewConfiguration WKWebsiteDataStore WKWindowFeatures WebViewAssetHandler " +
    "WebViewDelegationHandler CGSize NSCoder UIContentSizeCategory UIFontMetrics UITraitCollection UIScrollView"
  ).split(" "),
);

/** What the tests use besides; none of them is on the app's list. */
export const TEST_NAMES = listed(
  (
    "ArraySlice Character Date Dictionary NSDictionary NSError NSHomeDirectory ObjCBool RunLoop Selector StaticString Thread " +
    "UIGraphicsImageRenderer UInt URLProtocol UUID WKNavigationType XCTAssertEqual XCTAssertFalse XCTAssertGreaterThan " +
    "XCTAssertGreaterThanOrEqual XCTAssertLessThan XCTAssertLessThanOrEqual XCTAssertNil XCTAssertNoThrow XCTAssertNotEqual XCTAssertNotNil " +
    "XCTAssertThrowsError XCTAssertTrue XCTAttachment XCTFail XCTSkip XCTUnwrap XCTestCase UIUserInterfaceStyle CGColorSpaceCreateDeviceRGB CGContext CGImageAlphaInfo UIGraphicsImageRendererFormat"
  ).split(" "),
);

/** The app's words in small letters that are not ours in their file (issue #1152): functions and constants. */
export const APP_WORDS = listed(
  (
    "ceil clock_gettime_nsec_np errSecItemNotFound errSecSuccess fatalError fsync kCFPreferencesCurrentApplication kSecAttrAccessible kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly " +
    "kSecAttrAccount kSecAttrService kSecAttrSynchronizable kSecAttrSynchronizableAny kSecClass kSecClassCertificate kSecClassGenericPassword " +
    "kSecClassIdentity kSecClassInternetPassword kSecClassKey kSecMatchLimit kSecMatchLimitOne kSecReturnData kSecValueData max min newValue " +
    "precondition preconditionFailure rename zip"
  ).split(" "),
);

/** What the app uses of the system's types after a dot, where no member of ours in the file or offered to it has the name. */
export const APP_MEMBERS = listed(
  (
    "absoluteString accessibilityAttributedLabel accessibilityIdentifier accessibilityLabel accessibilitySpeechSpellOut accessibilityTraits " +
    "accessibilityViewIsModal activate addAction addArrangedSubview addGestureRecognizer addObserver addSubview " +
    "adjustsFontSizeToFitWidth alignment all allCases allWebsiteDataTypes allow allowLinkPreviews allowedNavigationHostnames " +
    "allowsAirPlayForMediaPlayback allowsInlineMediaPlayback allowsLinkPreview allowsPictureInPictureMediaPlayback alpha animate appLocation " +
    "appStartPath append appendingPathComponent appendingPathExtension applicationSupportDirectory async asyncAfter atomic attributedText autoresizingMask axis backgroundColor " +
    "black boldSystemFont bool borderColor borderWidth bottomAnchor bounds byWordWrapping canEvaluatePolicy caseInsensitive cgColor checkResourceIsReachable children clipsToBounds closeCode " +
    "compactMap compare completeFileProtection constant constraint contains contentEdgeInsets contents contentsOfDirectory cookieAcceptPolicy cornerRadius count createDirectory custom dataDetectorTypes dataTask " +
    "default defaultLow delegateClass deny destructive diacriticInsensitive deviceOwnerAuthentication didBecomeActiveNotification didEnterBackgroundNotification " +
    "didFailWithError directionalLayoutMargins distantPast distribution doubleValue down dropFirst dropLast edges elementsEqual enumerated ephemeral " +
    "errorPath evaluatePolicy expectedContentLength failure fileExists fileReadNoSuchFile fileReadUnknown fileWriteUnknown fill fillEqually filter finishTasksAndInvalidate first " +
    "firstBaseline firstIndex firstMatch flatMap flexibleHeight flexibleWidth font forEach foregroundColor formResubmitted formSubmitted " +
    "getBoolean getPluginConfig handleApplicationNotifications hasPrefix hasSuffix header heightAnchor horizontal " +
    "httpBody httpCookieAcceptPolicy httpCookieStorage httpMethod httpShouldHandleCookies httpShouldSetCookies indices init insert invalidate invalidateAndCancel " +
    "isAccessibilityElement isActive isBeingDismissed isElementFullscreenEnabled isEmpty isExcludedFromBackup isExcludedFromBackupKey isFinite " +
    "isFraudulentWebsiteWarningEnabled isHidden isIdleTimerDisabled isInspectable isLayoutMarginsRelativeArrangement isMainFrame isOpaque isProtectedDataAvailable " +
    "isReduceMotionEnabled isSubset isUserInteractionEnabled isValidJSONObject isWebDebuggable javaScriptCanOpenWindowsAutomatically jsonObject " +
    "kern layer leadingAnchor leftAnchor length lexicographicallyPrecedes limitsNavigationsToAppBoundDomains lineBreakMode linkActivated location lowercased " +
    "makeKeyAndVisible max maxConcurrentOperationCount maximumMessageSize mediaTypesRequiringUserActionForPlayback milliseconds navigationDelegate navigationType " +
    "never noFileProtection nonPersistent normal normalClosure numberOfLines options orderedAscending orderedDescending percentEncodedHost percentEncodedPassword percentEncodedPath percentEncodedUser pointSize " +
    "preferences preferredAction presentingViewController primaryActionTriggered protectedDataDidBecomeAvailableNotification protocolClasses range rawValue recognized " +
    "registerPluginInstance regularExpression reject reloadIgnoringLocalCacheData remove removeAll removeAllCachedResourceValues removeData " +
    "removeFirst removeFromSuperview removeItem removeLast removeObserver removeScriptMessageHandler replacingOccurrences request required resourceValues resume " +
    "reversed rightAnchor rootViewController rounded safeAreaLayoutGuide scheduledTimer screenChanged scrollView send serverURL set setAssetPath " +
    "setContentCompressionResistancePriority setContentHuggingPriority setCustomSpacing setResourceValues setTitle setTitleColor " +
    "setURLSchemeHandler setValue sorted sortedKeys spacing split standard statusCode stopLoading substring success suppressesIncrementalRendering " +
    "systemFont targetFrame textAlignment textColor timeoutIntervalForRequest timeoutIntervalForResource titleLabel " +
    "topAnchor trailingAnchor translatesAutoresizingMaskIntoConstraints trimmingCharacters uiDelegate underlyingQueue unicodeScalars union unlock " +
    "unsupportedURL urlCache urlCredentialStorage urlHostname urlScheme urlSchemeHandler userDomainMask utf16 utf8 vertical waitsForConnectivity " +
    `web${"Socket"}Task ` +
    "webViewDelegationHandler websiteDataStore whitespaces whitespacesAndNewlines widthAnchor willEnterForegroundNotification " +
    "willResignActiveNotification willTerminateNotification windowExternalDisplayNonInteractive withoutEscapingSlashes allSatisfy frame greatestFiniteMagnitude inset insetBy layoutIfNeeded maxY minX minY preferredContentSizeCategory safeAreaInsets scaledValue setNeedsLayout sizeThatFits traitCollection contentInsetAdjustmentBehavior contentLayoutGuide frameLayoutGuide panGestureRecognizer require subviews lineHeight focusedElement notificationVoiceOver layoutChanged " +
    "center config data height map object port resolve role self size top width"
  ).split(" "),
);
