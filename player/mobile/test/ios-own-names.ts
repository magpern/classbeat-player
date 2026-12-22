// The names the iOS app and its tests declare themselves (issue #1152, ADR 0016 section 8). ios-reach.ts
// trusts a name because it is ours, so each is listed here by file, on purpose, and none may stand in
// for a name of the system's or of the language. Pure but for the list of files.
import { sep } from "node:path";
import type { Check } from "../../app/test/unit/rule-sources.ts";
import { isSwift, swiftFiles } from "./ios-sources.ts";
import { swiftCode } from "./swift-lex.ts";

const local = (path: string): string => path.split(sep).join("/").replace(/^ios\/App\//, "");
const isApp = (path: string): boolean => local(path).startsWith("App/");
/** A.swift may declare A: its name is on purpose already, in the import map (ios-rules.test.ts). */
const own = (path: string): string => /([^/]*)\.swift$/.exec(local(path))?.[1] ?? "";

/** Every other type, alias, associated type and generic parameter, nested ones too, by file. */
export const OWN: Readonly<Record<string, string>> = {
  "App/BackendTransport.swift": "BackendExchange HttpsBackendTransport",
  "App/DefaultsModeStore.swift": "NotWritten",
  "App/DisplayScene.swift": "DisplaySceneDelegate DisplayScenes SceneRoomSurface",
  "App/ExternalDisplay.swift": "DisplaySource RoomSurface Showing",
  "App/KeepAwake.swift": "ScreenFlag",
  "App/KeychainSecretStore.swift": "KeychainCalls SystemKeychain",
  "App/LockedNavigation.swift": "PageGate",
  "App/ModeController.swift": "Held",
  "App/ModeHolder.swift": "Device ModeEffects ModeStore Pending Teardown WrongTeardown",
  "App/ModeParts.swift": "PhoneDevice",
  "App/ModePlugins.swift": "BridgedCall InstructorModePlugin ModePlugin RiderModePlugin",
  "App/ModeSeams.swift": "ModeScreens PageCall PageLoader ScreenLock",
  "App/PageOpener.swift": "PageSteps Stage",
  "App/PageQuestion.swift": "Call",
  "App/PairingScreenView.swift": "SecondTicker",
  "App/PairingService.swift": "PairingPorts PairingView",
  "App/PairingSizes.swift": "Sizes",
  "App/PairingUi.swift": "PairingScreens Ticker",
  "App/Policy/ExternalDisplayPolicy.swift": "Shown",
  "App/Policy/IntentPolicy.swift": "Arg Refusal Spec",
  "App/Policy/ModePolicy.swift": "Entry Mode",
  "App/Policy/NavigationPolicy.swift": "Decision",
  "App/Policy/PairingProtocol.swift": "Poll Start",
  "App/Policy/PairingRecord.swift": "ClosedSecretStore SecretStore",
  "App/Policy/PairingScreenModel.swift": "Action Key Screen",
  "App/Policy/PairingStates.swift": "Effect Event Notice Paired State Step Waiting",
  "App/Policy/PairingTokenAnswers.swift": "Device Refusal",
  "App/Policy/PluginPolicy.swift": "Names",
  "App/Policy/RiderSession.swift": "Events RiderReply",
  "App/Policy/RiderTransport.swift": "OfflineLink OfflineRiderTransport RiderClose RiderLink RiderLinkEvents",
  "App/Policy/TransportContract.swift": "BackendRequest BackendTransport HttpAnswer HttpMethod OfflineTransport",
  "App/ShellViewController.swift": "AppIdleTimer WebPageLoader",
  "App/UnpairQuestion.swift": "UnpairSteps",
  "AppTests/AnswerPolicyTests.swift": "Secrets",
  "AppTests/BackendPairingTests.swift": "Backend",
  "AppTests/DisplayTests.swift": "DisplayAction DisplayFrame IgnoredMessages",
  "AppTests/ExternalDisplayPolicyTests.swift": "Shown",
  "AppTests/ExternalDisplayTests.swift": "FakeDisplays FakeSurface",
  "AppTests/FakeHttp.swift": "Reply Seen",
  "AppTests/IntentPolicyTests.swift": "Refusal",
  "AppTests/KeepAwakeTests.swift": "FakeFlag",
  "AppTests/ModeControllerTests.swift": "FakeCall FakeLoader FakeLock FakeScreens MemoryStore PairedDevice",
  "AppTests/ModeHolderTests.swift": "Effects FakeDevice Log Store Stuck",
  "AppTests/PageOpenerTests.swift": "Steps",
  "AppTests/PageQuestionTests.swift": "Call",
  "AppTests/PairingAnswersTests.swift": "Call Loader Lock Screens Store",
  "AppTests/PairingFakes.swift": "FakeBackend FakeKeychain FakePairingScreens FakePorts FakeStore FakeTicker PairingRig",
  "AppTests/PairingMachineTests.swift": "M",
  "AppTests/PairingScreenModelTests.swift": "M",
  "AppTests/PairingScreenViewTests.swift": "Floor M",
  "AppTests/RiderFakes.swift": "FakeRiderTransport Link RiderFixtures",
  "AppTests/RiderSessionTests.swift": "Heard",
  "AppTests/ShellTests.swift": "FakeAction FakeFrame FakeTask RecordingHandler ShellMissing",
};

const DECLARES = /\b(?:class|struct|enum|protocol|typealias|associatedtype|actor)\s+(?!(?:func|var|let|subscript)\b)(\w+)/g;
const GENERIC = /\b(?:(?:func|class|struct|enum|actor|protocol|typealias)\s+\w+|init[?!]?|subscript)\s*<([^>]*)>?/g;
/** What a file declares, in alphabetical order: a name declared twice counts twice. */
export function declaredIn(text: string): string[] {
  const code = swiftCode(text).replace(/\bimport\s+[^\n;]+/g, "");
  const parameters = [...code.matchAll(GENERIC)].flatMap((m) => m[1]!.split(",").map((p) => /^\s*((?:each|let)\s+)?(\w*)/.exec(p)![2]!));
  return [...[...code.matchAll(DECLARES)].map((m) => m[1]!), ...parameters].sort();
}
const listed = (path: string): string[] => (OWN[local(path)] ?? "").split(" ").filter((n) => n !== "");
const trusted = (files: typeof swiftFiles): Set<string> =>
  new Set(files.flatMap((f) => [...listed(f.path), ...declaredIn(f.text).filter((n) => n === own(f.path))]));
const APP = trusted(swiftFiles.filter((f) => isApp(f.path)));
const TESTS = trusted(swiftFiles);
/** The names a file may use because they are ours: in the app the app's, never a test's. */
export const ownNames = (path: string): ReadonlySet<string> => (isApp(path) ? APP : TESTS);

/** The first letters of the system's names. */
export const SYSTEM = /^(NS|UI|WK|CF|CG|CA|CI|CT|AV|URL|SF|MP|MC|NW|CB|XC|CAP|Capacitor|HTTP|JSON|Sec|LA|Dispatch|OS)([A-Z]|$)/;
/** A type, a function or a value of ours with a system type's look, or in the place of a function the guards read as Swift's own. */
const STANDS_IN = [
  /\b(?:func|var|let)\s+\(?\s*[A-Z]/,
  /\bcase\s+[A-Z]\w*\s*[(,=\n]/,
  /\bfunc\s+[^\w\s]/,
  /\b(?:func\s+|(?:var|let)\s+(?:\([^)]*)?)\b(?:min|max|abs|zip|stride|swap)\b/,
  /\bfunc\s+(?:precondition(?:Failure)?|assert(?:ionFailure)?|fatalError)\b|\b(?:precondition(?:Failure)?|assert(?:ionFailure)?|fatalError)\b(?!\()/,
];
/** The same as the second or a later name of one `let` or `var`, read with everything in brackets out. */
const LATER_NAME = /,\s*(?:[A-Z]\w*|min|max|abs|zip|stride|swap)\s*(?:=(?!=)|:)/;
function outsideBrackets(code: string): string {
  const out = code.replace(/\([^()[\]]*\)|\[[^()[\]]*\]/g, "");
  return out === code ? out : outsideBrackets(out);
}
/** Hits on a declaration off the list, one that stands in for another, and an extension of a type not ours. */
export const ownNamesOff = (isSystem: (name: string) => boolean): Check => (path, text) => {
  if (!isSwift(path)) return false;
  const code = swiftCode(text);
  const names = declaredIn(text);
  const rest = names.includes(own(path)) ? names.toSpliced(names.indexOf(own(path)), 1) : names;
  return (
    JSON.stringify(rest) !== JSON.stringify(listed(path).sort()) ||
    names.some((n) => SYSTEM.test(n) || isSystem(n)) ||
    STANDS_IN.some((re) => re.test(code)) ||
    LATER_NAME.test(outsideBrackets(code)) ||
    [...code.matchAll(/\bextension\s+([^\s:{]+)/g)].some((m) => !ownNames(path).has(m[1]!.split(".")[0]!))
  );
};
