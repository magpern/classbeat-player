// The iOS network exception and what holds the files it names (issues #1143 and #1144, ADR 0016 sections 4
// and 8; owner, 2026-12-22): two Swift files may each use the URLSession types named for it, for that check
// alone. Every other Swift file keeps the full check, and the files themselves are pinned to their limits:
// an ephemeral session, no redirect, no say in the certificate checks, made in one place. The rider
// socket's own pins are in ios-socket-shape.ts.
import { sep } from "node:path";
import { hitsWhen, isSwift } from "./ios-sources.ts";

const posix = (path: string): string => path.split(sep).join("/");
const isApp = (path: string): boolean => posix(path).startsWith("ios/App/App/");

export const BACKEND_TRANSPORT = "ios/App/App/BackendTransport.swift";
export const RIDER_SOCKET = "ios/App/App/RiderSocket.swift";
export const SHELL = "ios/App/App/ShellViewController.swift";
export const BACKEND_SETTING = "ios/App/App/Policy/BackendSetting.swift";

export const URL_SESSION = /\b(NS)?URLSession/;
/** The types the transport may name, each as a whole word; any other URLSession type stays a hit. */
export const ALLOWED_TYPES = ["URLSession", "URLSessionConfiguration", "URLSessionDataDelegate", "URLSessionDataTask", "URLSessionTask"] as const;
// The desktop's rule guards read this file too, so the word they ban is put together here.
const SOCKET = "Web" + "Socket";
/** The types the rider's socket may name instead. */
export const SOCKET_TYPES = ["URLSession", "URLSessionConfiguration", "URLSessionTask", `URLSession${SOCKET}Delegate`, `URLSession${SOCKET}Task`] as const;
/** The network's types that a file may name: none, but for the two of the exception. */
export const typesOf = (path: string): readonly string[] => (posix(path) === BACKEND_TRANSPORT ? ALLOWED_TYPES : posix(path) === RIDER_SOCKET ? SOCKET_TYPES : []);
const isTransport = (path: string): boolean => posix(path) === BACKEND_TRANSPORT;

/** The URLSession check: any name in any file, but for the types of the two files the exception names. */
export const networkOutside = hitsWhen((path, v) => URL_SESSION.test(typesOf(path).reduce((s, type) => s.replace(new RegExp(`\\b${type}\\b`, "g"), " "), v)));
/** The socket's task type, named by itself: in the rider's socket and nowhere else. */
export const socketOutside = hitsWhen((path, v) => posix(path) !== RIDER_SOCKET && new RegExp(`\\b(NS)?URLSession${SOCKET}Task`).test(v));

const squash = (v: string): string => v.replace(/\s+/g, " ");
const all = (v: string, re: RegExp): string[] => [...v.matchAll(re)].map((m) => m[1] ?? m[0]);
const same = (a: readonly string[], b: readonly string[]): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Anything that could have the app decide on a certificate or a host itself, in any Swift file. */
const TRUST = /Challenge|URLCredential\b|\bserverTrust|\bSecTrust|\bSecPolicy|\bSec(Certificate|Identity)|\bperformDefaultHandling|\buseCredential|SupportedProtocol|\bTLSCipherSuite|\bsec_protocol_|\bconnectionProxyDictionary/;
export const loosensTrust = hitsWhen((path, v) => isSwift(path) && isApp(path) && TRUST.test(v));

/** The redirect method as it must stand: the answer is nil before anything else, and the new request has no name to give. */
const REDIRECT =
  "willPerformHTTPRedirection response: HTTPURLResponse, newRequest _: URLRequest, completionHandler: @escaping (URLRequest?) -> Void ) { completionHandler(nil) finish(.unreachable) task.cancel() }";
export const followsRedirects = hitsWhen((path, v) => {
  // The rider's socket has its own check for the same (ios-socket-shape.ts).
  if (!isTransport(path)) return isApp(path) && posix(path) !== RIDER_SOCKET && /HTTPRedirection/.test(v);
  const s = squash(v);
  return (
    !s.includes(REDIRECT) ||
    all(s, /HTTPRedirection/g).length !== 1 ||
    // Every answer the delegate gives the system: refuse the redirect, stop, stop, read on.
    !same(all(s, /completionHandler\(([^()]*)\)/g), ["nil", ".cancel", ".cancel", ".allow"]) ||
    all(s, /\bcompletionHandler\b/g).length !== 6
  );
});

/** One session, from the one ephemeral configuration, with one data task and no other kind. */
export const anotherSession = hitsWhen((path, v) => {
  if (!isTransport(path)) return false;
  const s = squash(v);
  return (
    !same(all(s, /\bURLSession(?:\.init)?\s*\(([^()]*)\)/g), ["configuration: configuration, delegate: self, delegateQueue: queue"]) ||
    !same(all(s, /\bURLSessionConfiguration\s*([.(]\s*\w*)/g), [".ephemeral"]) ||
    !same(all(s, /\bURLSession\s*\.\s*(\w+)/g), ["ResponseDisposition"]) ||
    !same(all(s, /\b\w+Task\s*\(([^()]*)\)/g), ["with: request"]) ||
    /\.\s*(default|shared|background)\b/.test(s)
  );
});

/** What the configuration keeps: no cache, credential, cookie or wait, each set once and to nothing else. */
const KEEPS: readonly (readonly [string, string])[] = [
  ["urlCache", "nil"],
  ["urlCredentialStorage", "nil"],
  ["httpCookieStorage", "nil"],
  ["httpShouldSetCookies", "false"],
  ["httpCookieAcceptPolicy", ".never"],
  ["waitsForConnectivity", "false"],
  ["timeoutIntervalForRequest", "Double(timeoutMs) / 1000"],
  ["timeoutIntervalForResource", "Double(timeoutMs) / 1000"],
  ["protocolClasses", "standIns }"],
];
export const keepsMore = hitsWhen(
  (path, v) => isTransport(path) && !same(all(v, /\bconfiguration\.(.*?)[ \t]*$/gm), KEEPS.map(([k, x]) => `${k} = ${x}`)),
);

/** The class is made once in its own file's convenience initialiser and once by the shell, with the
 * build's origin and nothing of a test's; no other app file names it or the delegate. */
export const madeElsewhere = hitsWhen((path, v) => {
  const s = squash(v);
  const once = all(s, /\bHttpsBackendTransport\b/g).length === 1;
  if (isTransport(path)) {
    return !once || !s.includes("final class HttpsBackendTransport: BackendTransport {") || !s.includes("post: post, timeoutMs: TransportContract.timeoutMs, standIns: [])");
  }
  if (!isApp(path)) return false;
  if (posix(path) !== SHELL) return /\b(HttpsBackendTransport|BackendExchange|standIns)\b/.test(s);
  return (
    !once ||
    !s.includes("return HttpsBackendTransport(buildOrigin: origin, allowLoopbackHttp: debug, post: post) }") ||
    !same(all(s, /\bbackendTransport\(([^()]*)\)/g), ["origin: origin, debug: BuildFlavor.isDebug", "origin: String?, debug: Bool"]) ||
    !s.includes("let origin = OriginPolicy.parseBackendOrigin(BackendSetting.backendOrigin, allowLoopbackHttp: BuildFlavor.isDebug)") ||
    /\b(BackendExchange|standIns)\b/.test(s)
  );
});

/** Any way to write to a log, in the app (no token, code or email is ever logged: nothing is). */
const LOGS = /\b(print|debugPrint|dump|NSLog|NSLogv|os_log|os_signpost|OSLog|Logger|syslog|vsyslog|asl_log|printf|fprintf|fputs|puts|perror|CAPLog|FileHandle|OSSignposter)\b/;
export const logs = hitsWhen((path, v) => isSwift(path) && isApp(path) && LOGS.test(v));

/** The committed setting: the enum with its one line, empty or an HTTPS origin. */
const SETTING = /^\s*enum BackendSetting \{\s*static let backendOrigin = "(https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)*(:[1-9][0-9]{0,4})?)?"\s*\}\s*$/;
export const settingOff = hitsWhen((path, v) => posix(path) === BACKEND_SETTING && !SETTING.test(v));
