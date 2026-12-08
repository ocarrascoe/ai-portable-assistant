import AppIntents
import Foundation

@MainActor
final class WatchLaunchTrigger: ObservableObject {
    static let shared = WatchLaunchTrigger()

    @Published private(set) var pendingDictationToken: UUID?

    func requestDictation() {
        pendingDictationToken = UUID()
    }

    func consumeDictation() {
        pendingDictationToken = nil
    }
}

struct DictateToAipaIntent: AppIntent {
    static let title: LocalizedStringResource = "Dictar a AIPA"
    static let description = IntentDescription("Abre AIPA en el reloj y empieza a escuchar una orden de voz.")
    static let openAppWhenRun: Bool = true

    func perform() async throws -> some IntentResult {
        await MainActor.run {
            WatchLaunchTrigger.shared.requestDictation()
        }
        return .result()
    }
}

struct AipaWatchShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: DictateToAipaIntent(),
            phrases: [
                "Dictar a \(.applicationName)",
                "Hablar con \(.applicationName)",
                "Orden para \(.applicationName)",
            ],
            shortTitle: "Hablar con AIPA",
            systemImageName: "waveform.circle.fill"
        )
    }
}
