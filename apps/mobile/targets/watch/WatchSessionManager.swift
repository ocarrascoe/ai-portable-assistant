import Foundation
import WatchConnectivity

@MainActor
final class WatchSessionManager: NSObject, ObservableObject {
    @Published var config: WatchBridgeConfig = WatchConfigStore.load()
    @Published var isReachable: Bool = false
    @Published var lastSyncNote: String = ""

    override init() {
        super.init()
        activateSession()
    }

    private func activateSession() {
        guard WCSession.isSupported() else { return }
        let session = WCSession.default
        session.delegate = self
        session.activate()
        let initialContext = session.receivedApplicationContext
        if !initialContext.isEmpty {
            config = WatchConfigStore.applySyncedDictionary(initialContext)
        }
        isReachable = session.isReachable
    }

    func toggleSafeMode(_ enabled: Bool) {
        WatchConfigStore.setSafeReadOnlyMode(enabled)
        config.safeReadOnlyMode = enabled
    }

    func toggleAutoSpeak(_ enabled: Bool) {
        WatchConfigStore.setAutoSpeakReplies(enabled)
        config.autoSpeakReplies = enabled
    }

    func requestSyncFromPhone() {
        guard WCSession.isSupported() else { return }
        let session = WCSession.default
        if session.activationState != .activated {
            session.delegate = self
            session.activate()
            return
        }
        let existingContext = session.receivedApplicationContext
        if !existingContext.isEmpty {
            let updated = WatchConfigStore.applySyncedDictionary(existingContext)
            if updated.hasCredentials {
                config = updated
                lastSyncNote = "Credenciales sincronizadas con iPhone"
                return
            }
        }
        guard session.isReachable else {
            lastSyncNote = "Abre AIPA en iPhone para sincronizar"
            return
        }
        session.sendMessage(["action": "requestSync"]) { reply in
            guard !reply.isEmpty else { return }
            Task { @MainActor in
                self.config = WatchConfigStore.applySyncedDictionary(reply)
                if self.config.hasCredentials {
                    self.lastSyncNote = "Credenciales sincronizadas con iPhone"
                }
            }
        } errorHandler: { _ in
            Task { @MainActor in
                self.lastSyncNote = "No se pudo sincronizar con iPhone"
            }
        }
    }
}

extension WatchSessionManager: WCSessionDelegate {
    nonisolated func session(
        _ session: WCSession,
        activationDidCompleteWith activationState: WCSessionActivationState,
        error: Error?
    ) {
        let context = session.receivedApplicationContext
        let reachable = session.isReachable
        Task { @MainActor in
            self.isReachable = reachable
            if !context.isEmpty {
                self.config = WatchConfigStore.applySyncedDictionary(context)
                self.lastSyncNote = "Credenciales sincronizadas con iPhone"
            } else if !self.config.hasCredentials && reachable {
                self.requestSyncFromPhone()
            }
        }
    }

    nonisolated func sessionReachabilityDidChange(_ session: WCSession) {
        let reachable = session.isReachable
        Task { @MainActor in
            self.isReachable = reachable
            if reachable && !self.config.hasCredentials {
                self.requestSyncFromPhone()
            }
        }
    }

    nonisolated func session(_ session: WCSession, didReceiveApplicationContext applicationContext: [String: Any]) {
        Task { @MainActor in
            self.config = WatchConfigStore.applySyncedDictionary(applicationContext)
            self.lastSyncNote = "Contexto actualizado desde iPhone"
        }
    }

    nonisolated func session(_ session: WCSession, didReceiveMessage message: [String: Any]) {
        Task { @MainActor in
            self.config = WatchConfigStore.applySyncedDictionary(message)
            self.lastSyncNote = "Sincronizacion directa recibida"
        }
    }
}
