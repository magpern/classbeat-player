// How long a test waits for something that must happen (issue #1183): only to end a run that hangs, never to
// measure. The simulator on CI has stood still for seconds in tests that do nothing slow, so a test waits for
// the event and does not say how soon it must come. A test that passes waits only as long as it takes.
enum Patience {
    /// Under the 60 seconds after which the system gives a request up by itself: a limit of ours that is gone is
    /// then a test that fails, never an answer that comes from the system.
    static let seconds = 50.0
    /// The transport's limit in the tests that are not about it. Far longer than a test waits, so a call that is
    /// never answered fails its test and cannot end as "unreachable" first. No default has this value, so a
    /// request that carries it has it from the transport.
    static let limitMs = 180_000
}
