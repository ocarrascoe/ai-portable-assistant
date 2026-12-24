import AppIntents
import Foundation

extension Notification.Name {
    static let aipaStartVoiceFromIntent = Notification.Name("dev.aipa.startVoiceFromIntent")
    static let aipaRefreshFromIntent = Notification.Name("dev.aipa.refreshFromIntent")
}

struct StartVoiceCaptureIntent: AppIntent {
    static let title: LocalizedStringResource = "Hablar con el asistente"
    static let description = IntentDescription("Abre el asistente e inicia una nota de voz.")
    static let openAppWhenRun: Bool = true

    func perform() async throws -> some IntentResult {
        await MainActor.run {
            NotificationCenter.default.post(name: .aipaStartVoiceFromIntent, object: nil)
        }
        return .result()
    }
}

struct RefreshStatusIntent: AppIntent {
    static let title: LocalizedStringResource = "Actualizar estado"
    static let description = IntentDescription("Abre el asistente y actualiza sesiones y aprobaciones.")
    static let openAppWhenRun: Bool = true

    func perform() async throws -> some IntentResult {
        await MainActor.run {
            NotificationCenter.default.post(name: .aipaRefreshFromIntent, object: nil)
        }
        return .result()
    }
}

struct AipaShortcutsProvider: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: StartVoiceCaptureIntent(),
            phrases: [
                "Hablar con \(.applicationName)",
                "Dictar a \(.applicationName)",
            ],
            shortTitle: "Hablar",
            systemImageName: "mic.fill"
        )
        AppShortcut(
            intent: RefreshStatusIntent(),
            phrases: [
                "Actualizar \(.applicationName)",
                "Estado de \(.applicationName)",
            ],
            shortTitle: "Estado",
            systemImageName: "arrow.clockwise"
        )
    }
}
