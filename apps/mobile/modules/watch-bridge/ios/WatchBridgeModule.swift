import ExpoModulesCore
import Foundation
import WatchConnectivity

private final class WatchSessionCoordinator: NSObject, WCSessionDelegate {
    static let shared = WatchSessionCoordinator()
    private var activated = false
    private var lastContext: [String: Any]?

    func activateIfNeeded() {
        guard WCSession.isSupported(), !activated else { return }
        let session = WCSession.default
        session.delegate = self
        session.activate()
        activated = true
    }

    func pushContext(_ context: [String: Any]) -> Bool {
        guard WCSession.isSupported() else { return false }
        lastContext = context
        activateIfNeeded()
        let session = WCSession.default
        guard session.activationState == .activated else { return true }
        do {
            try session.updateApplicationContext(context)
            if session.isReachable {
                session.sendMessage(context, replyHandler: nil, errorHandler: nil)
            }
            return true
        } catch {
            print("[WatchBridge] Failed updating application context: \(error)")
            return false
        }
    }

    func statusDictionary() -> [String: Any] {
        guard WCSession.isSupported() else {
            return ["supported": false, "paired": false, "watchAppInstalled": false, "reachable": false]
        }
        activateIfNeeded()
        let session = WCSession.default
        return [
            "supported": true,
            "paired": session.isPaired,
            "watchAppInstalled": session.isWatchAppInstalled,
            "reachable": session.isReachable,
        ]
    }

    func session(
        _ session: WCSession,
        activationDidCompleteWith activationState: WCSessionActivationState,
        error: Error?
    ) {
        guard activationState == .activated, let pending = lastContext else { return }
        _ = pushContext(pending)
    }

    func session(
        _ session: WCSession,
        didReceiveMessage message: [String: Any],
        replyHandler: @escaping ([String: Any]) -> Void
    ) {
        if (message["action"] as? String) == "requestSync", let context = lastContext {
            replyHandler(context)
        } else {
            replyHandler([:])
        }
    }

    func sessionDidBecomeInactive(_ session: WCSession) {}

    func sessionDidDeactivate(_ session: WCSession) {
        activated = false
        activateIfNeeded()
    }
}

public class WatchBridgeModule: Module {
    public func definition() -> ModuleDefinition {
        Name("WatchBridge")

        OnCreate {
            WatchSessionCoordinator.shared.activateIfNeeded()
        }

        Function("isSupported") { () -> Bool in
            return WCSession.isSupported()
        }

        Function("getStatus") { () -> [String: Any] in
            return WatchSessionCoordinator.shared.statusDictionary()
        }

        Function("syncContext") { (
            brokerUrl: String,
            aipaToken: String,
            activeSessionId: String,
            activeSessionTitle: String,
            profile: String,
            agentProvider: String,
            trackerProvider: String,
            safeReadOnlyMode: Bool?,
            themeId: String
        ) -> Bool in
            let trimmedUrl = brokerUrl.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !trimmedUrl.isEmpty else { return false }
            let resolvedTheme = themeId.trimmingCharacters(in: .whitespacesAndNewlines)
            let resolvedTitle = activeSessionTitle.trimmingCharacters(in: .whitespacesAndNewlines)
            var payload: [String: Any] = [
                "brokerUrl": trimmedUrl,
                "aipaToken": aipaToken.trimmingCharacters(in: .whitespacesAndNewlines),
                "activeSessionId": activeSessionId.trimmingCharacters(in: .whitespacesAndNewlines),
                "activeSessionTitle": resolvedTitle.isEmpty ? "AIPA" : resolvedTitle,
                "profile": profile.isEmpty ? "enterprise_safe" : profile,
                "agentProvider": agentProvider.isEmpty ? "copilot" : agentProvider,
                "trackerProvider": trackerProvider.isEmpty ? "none" : trackerProvider,
                "themeId": resolvedTheme.isEmpty ? "bosque" : resolvedTheme,
                "syncedAt": ISO8601DateFormatter().string(from: Date()),
            ]
            if let safeReadOnlyMode {
                payload["safeReadOnlyMode"] = safeReadOnlyMode
            }
            return WatchSessionCoordinator.shared.pushContext(payload)
        }
    }
}
