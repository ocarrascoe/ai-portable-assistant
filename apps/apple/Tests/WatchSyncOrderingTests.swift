import Foundation

@main
struct WatchSyncOrderingTests {
    static func main() {
        func accepts(_ source: String?, _ revision: Int, _ incoming: String?, _ next: Int?, _ present: Bool = true) -> Bool {
            WatchSyncOrdering.accepts(
                currentSource: source,
                currentRevision: revision,
                incomingSource: incoming,
                incomingRevision: next,
                hasOrderingFields: present
            )
        }

        precondition(!accepts(nil, 0, nil, nil, false))
        precondition(accepts(nil, 0, "phone", 1))
        precondition(accepts("phone", 2, "phone", 3))
        precondition(!accepts("phone", 3, "phone", 2))
        precondition(!accepts("phone", 3, "phone", 3))
        precondition(!accepts("phone", 3, "other-phone", 4))
        precondition(!accepts("phone", 3, nil, nil, false))
        precondition(!accepts(nil, 0, nil, 1))
        precondition(!accepts(nil, 0, "", 1))
        precondition(WatchSyncOrdering.isObsolete(currentSource: "phone", currentRevision: 3, incomingSource: "phone", incomingRevision: 3))
        precondition(WatchSyncOrdering.isObsolete(currentSource: "phone", currentRevision: 3, incomingSource: "phone", incomingRevision: 2))
        precondition(!WatchSyncOrdering.isObsolete(currentSource: "phone", currentRevision: 3, incomingSource: "other", incomingRevision: 2))
        precondition(!WatchSyncOrdering.isObsolete(currentSource: nil, currentRevision: 0, incomingSource: nil, incomingRevision: nil))
        print("Watch sync ordering tests passed")
    }
}
