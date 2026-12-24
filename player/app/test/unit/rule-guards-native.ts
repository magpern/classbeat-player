// The native ways to speak or capture that rules 9, 10 and 12's guard looks for (rule-guards-read.ts), and the
// ways a script or a call runs a speaking command. Each name is its own entry, and rule-guards.test.ts holds a
// line for each that must be caught. Only ever added to.

/** A finding when every pattern of an entry is in the same file. */
export type Native = readonly [name: string, ...patterns: RegExp[]];

export const NATIVE_NAMES: readonly Native[] = [
  ["SpeechSynthesizer", /SpeechSynthesi/i],
  ["SpeechUtterance", /SpeechUtterance/i],
  ["System.Speech", /System\.Speech/i],
  ["SpVoice", /\bSpVoice\b/i],
  ["SAPI", /\bSAPI\b/i],
  ["TextToSpeech", /\bTextToSpeech\b/i],
  ["UtteranceProgressListener", /UtteranceProgressListener/],
  ["espeak", /\bespeak\b/],
  ["spd-say", /\bspd-say\b/],
  ["SFSpeech", /SFSpeech/],
  ["SpeechRecognizer", /SpeechRecogni/i],
  ["RecognizerIntent", /\bRecognizerIntent\b/],
  ["ACTION_RECOGNIZE_SPEECH", /\bACTION_RECOGNIZE_SPEECH\b/],
  ["AVCapture", /AVCapture/],
  ["AVAudioRecorder", /AVAudioRecorder/],
  ["AVAudioEngine input", /\bAVAudioEngine\b/, /\binputNode\b/],
  ["UIImagePickerController", /UIImagePickerController/],
  ["DataScannerViewController", /\bDataScannerViewController\b/],
  ["RPScreenRecorder", /RPScreenRecorder/],
  ["SCStream", /\bSCStream/],
  ["ARSession", /\bARSession\b/],
  ["ARView", /\bARView\b/],
  ["camera2", /android\.hardware\.camera2\b/],
  ["android.hardware.Camera", /android\.hardware\.Camera\b/],
  ["androidx.camera", /androidx\.camera/],
  ["CameraManager", /\bCameraManager\b/],
  ["CAMERA_SERVICE", /\bCAMERA_SERVICE\b/],
  ["ProcessCameraProvider", /\bProcessCameraProvider\b/],
  ["AudioRecord", /\bAudioRecord\b/],
  ["MediaProjection", /\bMediaProjection/],
  ["TakePicture", /\bActivityResultContracts\s*\.\s*TakePicture/],
  ["TakeVideo", /\bActivityResultContracts\s*\.\s*TakeVideo\b/],
  ["CaptureVideo", /\bActivityResultContracts\s*\.\s*CaptureVideo\b/],
  ["IMAGE_CAPTURE", /(?<!RESOURCE_)IMAGE_CAPTURE\b/],
  ["VIDEO_CAPTURE", /(?<!RESOURCE_)VIDEO_CAPTURE\b/],
  // A web view's own names for a page's capture: naming them is how it is refused, granting it is not.
  ["a page's video capture granted on Android", /\bRESOURCE_VIDEO_CAPTURE\b/, /\.\s*grant\s*\(/],
  ["a page's audio capture granted on Android", /\bRESOURCE_AUDIO_CAPTURE\b/, /\.\s*grant\s*\(/],
  ["a page's capture granted on iOS", /requestMediaCapturePermissionFor/, /\.grant\b/],
  ["Windows.Media.Capture", /Windows\.Media\.Capture/],
  ["MediaCapture", /(?<![A-Za-z])MediaCapture(?![A-Za-z])/],
  ["desktopCapturer", /\bdesktopCapturer\b/],
  ["screencapture", /\bscreencapture\b/],
  ["imagesnap", /\bimagesnap\b/],
  ["arecord", /\barecord\b/],
  ["parecord", /\bparecord\b/],
  ["pw-record", /\bpw-record\b/],
];

/** The speaking command of macOS and the package that wraps it, as a script or a call runs them. */
export const COMMANDS: readonly Native[] = [
  ["say by its path", /usr\/bin\/say\b/],
  // The app hands its runners the program's name: `run("say", [cue])`.
  ["say as a call's program", /\(\s*(["'`])say\1\s*[,)]/],
  ["say at the start of a string", /(["'`])[ \t]*say[ \t]/],
  ["say at the start of a script line", /(?:^|\\n)[ \t]*say[ \t]/m],
  ["to say in a script", /\bto say /],
  ["say from a JavaScript for Automation script", /\bincludeStandardAdditions\b/, /\.say\s*\(/],
  ["the say package", /\b(?:from|import)\s*(["'])say\1/],
];

/** The `say` package in a manifest. */
export const SAY_DEPENDENCY: Native = ["the say package", /"say"\s*:\s*"/];

/** The names of the entries whose patterns are all in one of these views of a file. */
export const nativeHits = (entries: readonly Native[], views: readonly string[]): string[] =>
  entries.filter(([, ...patterns]) => views.some((v) => patterns.every((re) => re.test(v)))).map(([name]) => name);
