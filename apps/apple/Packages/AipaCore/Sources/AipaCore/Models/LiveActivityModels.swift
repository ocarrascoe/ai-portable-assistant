import Foundation

/// Lightweight snapshot shared with the Home Screen Widget and Live Activity.
/// Zero sensitive content or raw prompts are stored here.
public struct AipaWidgetSnapshot: Codable, Sendable, Equatable {
    public let assistantName: String
    public let profileLabel: String
    public let themeId: String
    public let runningCount: Int
    public let waitingCount: Int
    public let isRecording: Bool
    public let statusText: String
    public let updatedAt: Date

    public init(
        assistantName: String,
        profileLabel: String,
        themeId: String,
        runningCount: Int,
        waitingCount: Int,
        isRecording: Bool,
        statusText: String,
        updatedAt: Date = Date()
    ) {
        self.assistantName = assistantName
        self.profileLabel = profileLabel
        self.themeId = themeId
        self.runningCount = runningCount
        self.waitingCount = waitingCount
        self.isRecording = isRecording
        self.statusText = statusText
        self.updatedAt = updatedAt
    }

    public static let storageKey = "aipa_widget_snapshot_v1"
    public static let placeholder = AipaWidgetSnapshot(
        assistantName: "AIPA",
        profileLabel: "Personal",
        themeId: AipaThemeId.bosque.rawValue,
        runningCount: 0,
        waitingCount: 0,
        isRecording: false,
        statusText: "Listo"
    )

    public static func save(_ snapshot: AipaWidgetSnapshot, suiteName: String? = nil) {
        let defaults = suiteName.flatMap { UserDefaults(suiteName: $0) } ?? UserDefaults.standard
        if let data = try? JSONEncoder().encode(snapshot) {
            defaults.set(data, forKey: storageKey)
        }
    }

    public static func load(suiteName: String? = nil) -> AipaWidgetSnapshot {
        let defaults = suiteName.flatMap { UserDefaults(suiteName: $0) } ?? UserDefaults.standard
        guard let data = defaults.data(forKey: storageKey),
              let decoded = try? JSONDecoder().decode(AipaWidgetSnapshot.self, from: data) else {
            return .placeholder
        }
        return decoded
    }
}

#if canImport(ActivityKit) && os(iOS)
import ActivityKit

public struct AipaActivityAttributes: ActivityAttributes, Sendable {
    public struct ContentState: Codable, Hashable, Sendable {
        public var statusText: String
        public var mode: String
        public var runningCount: Int
        public var waitingCount: Int
        public var themeId: String
        public var startedAt: Date?

        public init(
            statusText: String,
            mode: String,
            runningCount: Int,
            waitingCount: Int,
            themeId: String,
            startedAt: Date? = nil
        ) {
            self.statusText = statusText
            self.mode = mode
            self.runningCount = runningCount
            self.waitingCount = waitingCount
            self.themeId = themeId
            self.startedAt = startedAt
        }
    }

    public var assistantName: String
    public var profileLabel: String

    public init(assistantName: String, profileLabel: String) {
        self.assistantName = assistantName
        self.profileLabel = profileLabel
    }
}
#endif
