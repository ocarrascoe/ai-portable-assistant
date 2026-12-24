import Foundation
import os
#if canImport(WatchConnectivity)
import WatchConnectivity
#endif

@MainActor
public final class PhoneWatchSessionBridge: NSObject {
    public static let shared = PhoneWatchSessionBridge()

    private let cachedJSON = OSAllocatedUnfairLock<Data>(initialState: Data("{}".utf8))

    public override init() {
        super.init()
        #if canImport(WatchConnectivity) && os(iOS)
        if WCSession.isSupported() {
            let session = WCSession.default
            session.delegate = self
            session.activate()
        }
        #endif
    }

    public func syncContext(_ payload: [String: Any]) {
        let defaults = UserDefaults.standard
        let sourceKey = "aipa_watch_sync_source"
        let revisionKey = "aipa_watch_sync_revision"
        let source = defaults.string(forKey: sourceKey) ?? UUID().uuidString
        let previousRevision = defaults.integer(forKey: revisionKey)
        guard previousRevision >= 0 && previousRevision < Int.max else { return }
        let revision = previousRevision + 1
        defaults.set(source, forKey: sourceKey)
        defaults.set(revision, forKey: revisionKey)
        var context = payload
        context["syncSource"] = source
        context["syncRevision"] = revision
        if let data = try? JSONSerialization.data(withJSONObject: context) {
            cachedJSON.withLock { $0 = data }
        }
        deliverCachedContext()
    }

    private func deliverCachedContext() {
        #if canImport(WatchConnectivity) && os(iOS)
        guard WCSession.isSupported() else { return }
        let session = WCSession.default
        guard session.activationState == .activated else { return }
        let context = snapshotContext()
        guard !context.isEmpty else { return }
        do {
            try session.updateApplicationContext(context)
        } catch {
            Logger(subsystem: "dev.aipa.assistant", category: "WatchSync")
                .error("Failed to update watch context: \(error.localizedDescription, privacy: .public)")
        }
        if session.isReachable {
            session.sendMessage(context, replyHandler: nil, errorHandler: nil)
        }
        #endif
    }

    nonisolated fileprivate func snapshotContext() -> [String: Any] {
        let data = cachedJSON.withLock { $0 }
        return (try? JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:]
    }
}

#if canImport(WatchConnectivity) && os(iOS)
extension PhoneWatchSessionBridge: WCSessionDelegate {
    nonisolated public func session(
        _ session: WCSession,
        activationDidCompleteWith activationState: WCSessionActivationState,
        error: Error?
    ) {
        guard activationState == .activated else { return }
        Task { @MainActor in self.deliverCachedContext() }
    }

    nonisolated public func sessionDidBecomeInactive(_ session: WCSession) {}

    nonisolated public func sessionDidDeactivate(_ session: WCSession) {
        session.activate()
    }

    nonisolated public func session(
        _ session: WCSession,
        didReceiveMessage message: [String: Any],
        replyHandler: @escaping ([String: Any]) -> Void
    ) {
        replyHandler(snapshotContext())
    }
}
#endif
