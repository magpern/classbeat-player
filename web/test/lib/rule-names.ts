// What product rules 9, 10 and 12 forbid (plan section 3), as data a machine can check: the one list for
// every page of web/ and, later, the desktop app. It imports nothing, so another package's tests can take it
// by a relative path without this package's dependencies. A rule guard is never weakened: adding to a list
// here is allowed, removing from it is not.

/** Rule 10: the browser's speech synthesis. Cues are text; nothing speaks them. */
export const SPEECH_APIS: readonly string[] = [
  "speechSynthesis", "SpeechSynthesis", "SpeechSynthesisUtterance", "SpeechSynthesisVoice", "SpeechSynthesisEvent", "SpeechSynthesisErrorEvent",
];

/** Rule 12: camera, microphone and screen capture, and listening to speech (which opens the microphone). */
export const CAPTURE_APIS: readonly string[] = [
  "mediaDevices", "getUserMedia", "webkitGetUserMedia", "mozGetUserMedia", "getDisplayMedia", "MediaRecorder", "ImageCapture",
  "SpeechRecognition", "webkitSpeechRecognition",
];

/** A file input with this attribute opens the camera or the microphone. */
export const CAPTURE_ATTRIBUTE = "capture";

/** The rule an API name breaks, or null when the name is allowed. The whole name, case as written. */
export function apiRule(name: string): string | null {
  if (SPEECH_APIS.includes(name)) return "rule 10, speech synthesis";
  return CAPTURE_APIS.includes(name) ? "rule 12, capture" : null;
}

// Between the words of a name: nothing (an identifier-like key), a space or a line break, a hyphen, a dash,
// an underscore or a soft hyphen.
const GAP = "[\\s_\\u00ad\\u2010-\\u2015-]*";

/** Rule 9: another company's trademarked load names, in any letter case. "Training Stress" covers the Score. */
export const LOAD_NAMES: readonly (readonly [string, RegExp])[] = [
  ["TSS", /\bTSSs?\b/i],
  ["Training Stress Score", new RegExp(`training${GAP}stress`, "i")],
  ["Normalized Power", new RegExp(`normali[sz]ed${GAP}power`, "i")],
  ["Intensity Factor", new RegExp(`intensity${GAP}factor`, "i")],
];

/** The load names a text shows; empty when it shows none. */
export const loadNamesIn = (text: string): string[] => LOAD_NAMES.filter(([, re]) => re.test(text)).map(([name]) => name);
