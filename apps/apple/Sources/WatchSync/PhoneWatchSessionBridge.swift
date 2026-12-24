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
        if let data = try? JSONSerialization.data(withJSONObject: payload) {
            cachedJSON.withLock { $0 = data }
        }
        #if canImport(WatchConnectivity) && os(iOS)
        guard WCSession.isSupported() else { return }
        let session = WCSession.default
        guard session.activationState == .activated else { return }
        try? session.updateApplicationContext(payload)
        if session.isReachable {
            session.sendMessage(payload, replyHandler: nil, errorHandler: nil)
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
    ) {}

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
