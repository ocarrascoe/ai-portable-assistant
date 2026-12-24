import Foundation
import WatchConnectivity

@MainActor
final class WatchSessionManager: NSObject, ObservableObject {
    @Published var config: WatchBridgeConfig = WatchConfigStore.load()
    @Published private(set) var connectionEpoch = UUID()
    @Published var isReachable: Bool = false
    @Published var lastSyncNote: String = ""

    override init() {
        super.init()
        activateSession()
    }

    @discardableResult
    private func applyContext(_ context: [String: Any]) -> Bool {
        let next: WatchBridgeConfig
        let accepted: Bool
        switch WatchConfigStore.applySyncedDictionary(context) {
        case .applied(let value), .unchanged(let value):
            next = value
            accepted = true
        case .rejected:
            lastSyncNote = "Sincronizacion rechazada. Revisa el enlace con iPhone."
            return false
        case .keychainFailure:
            next = .empty
            accepted = false
            lastSyncNote = "No se pudo guardar la credencial; conexion desactivada."
        }
        if next.profileId != config.profileId || next.brokerUrl != config.brokerUrl ||
            next.aipaToken != config.aipaToken {
            connectionEpoch = UUID()
        }
        config = next
        return accepted
    }

    private func activateSession() {
        guard WCSession.isSupported() else { return }
        let session = WCSession.default
        session.delegate = self
        session.activate()
        let initialContext = session.receivedApplicationContext
        if !initialContext.isEmpty {
            applyContext(initialContext)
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
            if applyContext(existingContext) && config.hasCredentials {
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
                if self.applyContext(reply) && self.config.hasCredentials {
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
                if self.applyContext(context) {
                    self.lastSyncNote = "Contexto sincronizado con iPhone"
                }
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
            if self.applyContext(applicationContext) {
                self.lastSyncNote = "Contexto actualizado desde iPhone"
            }
        }
    }

    nonisolated func session(_ session: WCSession, didReceiveMessage message: [String: Any]) {
        Task { @MainActor in
            if self.applyContext(message) {
                self.lastSyncNote = "Sincronizacion directa recibida"
            }
        }
    }
}
