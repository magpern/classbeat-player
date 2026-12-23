// What of the platform's network, socket and system-call packages the phone shell's Kotlin may name
// (ADR 0011 §8): an allowlist by file, so a class nobody thought of is refused like a known one. It
// stands beside the network check of rules.test.ts, which stays in full.
import { join } from "node:path";
import { BACKEND_TRANSPORT, type Check, type KtMutation, ktViews, MAIN_ACTIVITY, RIDER_HANDSHAKE, RIDER_SOCKET } from "./rule-sources.ts";

const MAIN = ["android", "app", "src", "main", "kotlin", "org", "classbeat", "player"];
const TESTS = ["android", "app", "src", "test", "kotlin", "org", "classbeat", "player"];
const FAKES = [...TESTS, "fake"];

/** The packages that hold a way onto the network, to its security or to a system call, with everything below them. */
const WATCHED = [
  "java.net", "javax.net", "java.nio.channels", "java.security", "java.rmi", "javax.rmi", "javax.naming", "javax.management",
  "android.net", "android.system", "libcore", "dalvik", "jdk", "sun", "com.sun", "com.android", "org.conscrypt",
  "org.apache.http", "org.eclipse.jetty", "io.netty",
];
// A name may be written with spaces, line breaks or (once out) comments around its dots.
const DOT = "\\s*\\.\\s*";
const NAMES = new RegExp(`(?<![\\w$.])(?<!\\.\\s+)(?:${WATCHED.map((p) => p.replaceAll(".", DOT)).join("|")})(?!\\w)(?:${DOT}(?:\\w+|\\*))*`, "g");

const BUILD_PLUGINS = ["com.android.application", "com.android.library"];
/** The names each file may use, in full. A file that is not here may name none. */
export const NAMES_BY_FILE: ReadonlyMap<string, readonly string[]> = new Map([
  [join("android", "build.gradle.kts"), BUILD_PLUGINS],
  [join("android", "app", "build.gradle.kts"), ["com.android.application", "com.android.build.api.artifact.SingleArtifact"]],
  [BACKEND_TRANSPORT, ["java.net.URI", "javax.net.ssl.HttpsURLConnection", "javax.net.ssl.SSLSocketFactory"]],
  [RIDER_SOCKET, ["java.net.InetAddress", "java.net.InetSocketAddress", "java.net.Socket", "java.security.SecureRandom", "javax.net.ssl.SSLSocket", "javax.net.ssl.SSLSocketFactory"]],
  [RIDER_HANDSHAKE, ["java.security.MessageDigest"]],
  [join(...MAIN, "backend", "CanonicalJson.kt"), ["java.security.MessageDigest"]],
  [join(...MAIN, "pairing", "KeystoreSecretStore.kt"), ["java.security.KeyStore"]],
  [join(...MAIN, "policy", "NavigationPolicy.kt"), ["java.net.URI", "java.net.URISyntaxException"]],
  [join(...MAIN, "pairing", "AndroidPairingPorts.kt"), ["android.net.Uri"]],
  [join(...MAIN, "LockedChromeClient.kt"), ["android.net.Uri"]],
  [join(...MAIN, "LockedWebViewClient.kt"), ["android.net.Uri", "android.net.http.SslError"]],
  [join(...MAIN, "BridgeLockdown.kt"), ["java.net.CookieHandler"]],
  [join(...MAIN, "mode", "RoomPresentation.kt"), ["android.net.http.SslError"]],
  // The test of the key store stands in for Android's.
  [
    join(...TESTS, "pairing", "KeystoreSecretStoreTest.kt"),
    [
      "java.security.Key", "java.security.KeyStoreSpi", "java.security.Provider", "java.security.SecureRandom", "java.security.Security",
      "java.security.cert.Certificate", "java.security.spec.AlgorithmParameterSpec",
    ],
  ],
  // Loopback addresses that refuse or never answer: they send nothing.
  [
    join(...FAKES, "LoopbackAddresses.kt"),
    ["java.net.InetAddress", "java.net.InetSocketAddress", "java.net.SocketTimeoutException", "javax.net.ServerSocketFactory", "javax.net.SocketFactory"],
  ],
  // The tests' one server, on the loopback address.
  [
    join(...FAKES, "LoopbackHttps.kt"),
    [
      "java.net.InetAddress", "java.security.KeyStore", "java.security.Provider", "java.security.Security", "javax.net.ssl.KeyManagerFactory", "javax.net.ssl.SSLContext", "javax.net.ssl.SSLSocketFactory", "javax.net.ssl.TrustManager",
      "javax.net.ssl.TrustManagerFactory", "org.conscrypt.OpenSSLProvider", "org.conscrypt.TrustManagerImpl",
    ],
  ],
]);

/** The watched names in one view of a file, each written plainly. */
const namesIn = (view: string): string[] => [...view.replaceAll("`", "").matchAll(NAMES)].map((m) => m[0].replaceAll(/\s+/g, ""));

/** Whether a file names something of the watched packages that it is not listed for. */
export const namesNetwork: Check = (path, text, views = ktViews) =>
  views(text).some((v) => namesIn(v).some((n) => !(NAMES_BY_FILE.get(path) ?? []).includes(n)));

/** The listed names a file does not use (any more), so that the list never holds more than is needed. */
export const unusedNames = (path: string, text: string): string[] =>
  (NAMES_BY_FILE.get(path) ?? []).filter((n) => !ktViews(text).every((v) => namesIn(v).includes(n)));

/**
 * A socket by any class's or method's name, whatever package it came from (`createSocket`,
 * `LocalSocket`, `SocketChannel`), and `toURL`, whose value reads its address by itself.
 */
const SOCKET = /[\p{L}\p{N}_]*socket[\p{L}\p{N}_]*|\btoURL\b/giu;
export const SOCKETS_BY_FILE: ReadonlyMap<string, readonly string[]> = new Map([
  // The factory the loopback tests hand in; the app's is null.
  [BACKEND_TRANSPORT, ["SSLSocketFactory", "sslSocketFactory", "toURL"]],
  [RIDER_SOCKET, ["RiderSocket", "InetSocketAddress", "Socket", "SSLSocket", "SSLSocketFactory", "createSocket", "socket"]],
  // The words of the handshake's text, and the socket's class where the app builds it.
  [RIDER_HANDSHAKE, ["WebSocket", "websocket"]],
  [MAIN_ACTIVITY, ["RiderSocket"]],
  [join(...TESTS, "rider", "RiderSocketTest.kt"), ["RiderSocketTest", "RiderSocket", "socket"]],
  [join(...FAKES, "LoopbackAddresses.kt"), ["InetSocketAddress", "SocketTimeoutException", "ServerSocketFactory", "SocketFactory", "createSocket", "createServerSocket", "RiderSocket"]],
  [join(...FAKES, "LoopbackHttps.kt"), ["SSLSocketFactory", "serverSocketFactory", "createServerSocket", "socketFactory"]],
]);
export const namesSocket: Check = (path, text, views = ktViews) =>
  views(text).some((v) => [...v.matchAll(SOCKET)].some((m) => !(SOCKETS_BY_FILE.get(path) ?? []).includes(m[0])));

// Ways round a check by name: another program, native code, a class looked up by its name, and a
// channel or a file system got from another object, which needs no import. The tests start the JDK's
// keytool and look plugins up by name; the app does neither.
const ROUND = /(?<!Notification)Channel\b|FileSystem|\bprovider\s*\(|::\s*provider\b|ProcessBuilder\b|\bgetRuntime\b|\bloadLibrary\b|\bSystem\s*\.\s*load\b|\bforName\b|\bloadClass\b|\bdefineClass\b|ClassLoader\b/i;
export const goesRound: Check = (path, text, views = ktViews) => path.startsWith(join("android", "app", "src", "main")) && views(text).some((v) => ROUND.test(v));

const NAVIGATION = join(...MAIN, "policy", "NavigationPolicy.kt");
const W = "val webView = bridge.webView";
const I = "import java.net.URISyntaxException";
const after = (line: string): string => `${W}; ${line}`;
const hidden = (line: string): string => `${W}; val s = "//"; ${line}`;

export const NAMED = "a network, socket or system-call package";
export const SOCKETS = "a socket or an address to read, by its name";
export const ROUNDS = "a way round the names";
/** Each must be caught in a real file that is clean without it. */
export const NETWORK_MUTATIONS: readonly KtMutation[] = [
  [NAMED, NAVIGATION, I, `${I}\nimport java.nio.channels.SocketChannel`, false],
  [NAMED, NAVIGATION, I, `${I}\nimport java.nio.channels.*`, false],
  [NAMED, NAVIGATION, I, `${I}\nimport java.net.*`, false],
  [NAMED, NAVIGATION, I, `${I}\nimport java.net.ServerSocket`, false],
  [NAMED, NAVIGATION, I, `${I}\nimport java.net.URL as Address`, false],
  [NAMED, NAVIGATION, I, `${I}\nimport javax.net.SocketFactory`, false],
  [NAMED, NAVIGATION, I, `${I}\nimport javax.net.ssl.SSLSocket`, false],
  [NAMED, NAVIGATION, I, `${I}\nimport android.net.http.HttpEngine`, false],
  [NAMED, NAVIGATION, I, `${I}\nimport android.net.LocalSocket`, false],
  [NAMED, NAVIGATION, I, `${I}\nimport android.system.Os`, false],
  [NAMED, NAVIGATION, I, `${I}\nimport java.security.Security`, false],
  [NAMED, NAVIGATION, I, `${I}\nimport java.security.Security as S`, false],
  [NAMED, NAVIGATION, I, `${I}\nimport java.security.*`, false],
  [NAMED, RIDER_SOCKET, "import java.security.SecureRandom", "import java.security.SecureRandom\nimport java.security.Security", false],
  [NAMED, MAIN_ACTIVITY, W, after("java.security.Security.insertProviderAt(p, 1)"), false],
  [NAMED, NAVIGATION, I, `${I}\nimport \`java\`.\`net\`.InetAddress`, false],
  [NAMED, MAIN_ACTIVITY, W, after("val a = java . net\n  . InetAddress.getByName(h)"), false],
  [NAMED, MAIN_ACTIVITY, W, after("val a = java./* */net.InetAddress.getByName(h)"), false],
  [NAMED, MAIN_ACTIVITY, W, after('val a = "java.net.InetAddress"'), false],
  [NAMED, MAIN_ACTIVITY, W, hidden("val u = android.net.Uri.EMPTY"), true],
  [NAMED, BACKEND_TRANSPORT, "import java.net.URI", "import java.net.URI\nimport java.net.InetSocketAddress", false],
  [NAMED, RIDER_SOCKET, "import java.net.Socket", "import java.net.Socket\nimport java.net.ServerSocket", false],
  [NAMED, RIDER_HANDSHAKE, "import java.util.Base64", "import java.net.Socket\nimport java.util.Base64", false],
  [SOCKETS, RIDER_SOCKET, "secured = socket", "secured = socket; DatagramSocket()", false],
  [SOCKETS, RIDER_HANDSHAKE, "import java.util.Base64", "import java.util.Base64; val c = Socket(h, 1)", false],
  [SOCKETS, MAIN_ACTIVITY, W, after("val c = SocketChannel.open()"), false],
  [SOCKETS, MAIN_ACTIVITY, W, after("val c = ServerSocket(1)"), false],
  [SOCKETS, MAIN_ACTIVITY, W, after("val c = factory.createSocket(h, 1)"), false],
  [SOCKETS, MAIN_ACTIVITY, W, after("val fd = Os.socket(2, 1, 0)"), false],
  [SOCKETS, MAIN_ACTIVITY, W, hidden("val c = Socket(h, 1)"), true],
  [SOCKETS, MAIN_ACTIVITY, W, after("val t = address.toURL().readText()"), false],
  [SOCKETS, BACKEND_TRANSPORT, "tls?.let { conn.sslSocketFactory = it }", "tls?.let { it.createSocket(h, 1) }", false],
  [ROUNDS, MAIN_ACTIVITY, W, after('val p = ProcessBuilder("curl")'), false],
  [ROUNDS, MAIN_ACTIVITY, W, after('Runtime.getRuntime().exec("curl")'), false],
  [ROUNDS, MAIN_ACTIVITY, W, after('System.loadLibrary("x")'), false],
  [ROUNDS, MAIN_ACTIVITY, W, after('System.load("/x")'), false],
  [ROUNDS, MAIN_ACTIVITY, W, after('val c = Class.forName("java.n" + "et.Socket")'), false],
  [ROUNDS, MAIN_ACTIVITY, W, hidden("DexClassLoader(a, b, c, d)"), true],
  [ROUNDS, MAIN_ACTIVITY, W, after("path.fileSystem.provider().newFileChannel(path, options)"), false],
  [ROUNDS, MAIN_ACTIVITY, W, after("val f = path.fileSystem"), false],
  [ROUNDS, MAIN_ACTIVITY, W, after("val f = path.getFileSystem()"), false],
  [ROUNDS, MAIN_ACTIVITY, W, after("val c = system.provider().newByteChannel(path, options)"), false],
  [ROUNDS, MAIN_ACTIVITY, W, after("val p = system . provider ()"), false],
  [ROUNDS, MAIN_ACTIVITY, W, after("val p = system::provider"), false],
  [ROUNDS, MAIN_ACTIVITY, W, after("val c = java.io.FileOutputStream(f).channel"), false],
  [ROUNDS, MAIN_ACTIVITY, W, after("val c = java.io.RandomAccessFile(f, m).getChannel()"), false],
];
