// The last check before anything goes to the page (issue #896), split out of ModeController.swift in issue
// #1133: every answer to a page call is given here, and one that carries a token the phone holds is
// refused instead. Pure: no import at all.
final class PageAnswers {
    private let secrets: () -> [String]

    /// `secrets` is every token the phone holds now, read afresh for each answer.
    init(secrets: @escaping () -> [String]) {
        self.secrets = secrets
    }

    /// Whether an answer may go to the page: never one that carries a token the phone holds.
    func mayAnswer(_ data: [String: Any]) -> Bool {
        AnswerPolicy.mayAnswer(data, secrets())
    }

    func answer(_ call: PageCall, _ data: [String: Any]) {
        if mayAnswer(data) {
            call.answer(data)
        } else {
            call.refuse()
        }
    }
}
