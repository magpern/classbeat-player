// Instructor mode's class intents on the bridge (issue #1133), as Android's InstructorBridge.kt: each
// call goes to InstructorIntents. An answer that comes after instructor mode closed (a sync that ended in
// a switch) is refused, never sent to the next mode's page; one that does go is put through the
// controller's last check. Every method runs on the main thread. Pure: no import at all.
final class InstructorBridge {
    private let intents: InstructorIntents
    private let live: () -> Bool
    private let answer: (PageCall, [String: Any]) -> Void

    /// `live` says whether instructor mode's plugin is still the one on the bridge; `answer` is the
    /// controller's checked answer.
    init(intents: InstructorIntents, live: @escaping () -> Bool, answer: @escaping (PageCall, [String: Any]) -> Void) {
        self.intents = intents
        self.live = live
        self.answer = answer
    }

    /// One of listClasses, syncNow and getClass; IntentPolicy has checked the arguments' types,
    /// InstructorIntents checks the id's form.
    func handle(_ name: String, _ args: [String: Any], _ call: PageCall) {
        let reply = self.reply(call)
        switch name {
        case "listClasses": intents.listClasses(reply)
        case "syncNow": intents.syncNow(reply)
        case "getClass": intents.getClass(args["id"] as? String ?? "", reply)
        default: call.refuse()
        }
    }

    func unpair() {
        intents.unpair()
    }

    private func reply(_ call: PageCall) -> ClassReply {
        return { [weak self] data in
            guard let self = self, let data = data, self.live() else { return call.refuse() }
            self.answer(call, data)
        }
    }
}
