// How long a test waits for something that must happen (issue #1183): only to end a run that hangs, never to
// measure. The simulator on CI has stood still for seconds in tests that do nothing slow, so a test waits for
// the event and does not say how soon it must come. A test that passes waits only as long as it takes.
enum Patience {
    static let seconds = 60.0
    static let ms = 60_000
}
