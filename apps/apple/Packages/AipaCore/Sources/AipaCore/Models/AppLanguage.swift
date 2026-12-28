import Foundation

public enum AppLanguage: String, CaseIterable, Identifiable, Codable, Sendable {
    case es
    case en

    public var id: String { rawValue }

    public var displayName: String {
        switch self {
        case .es: "Español"
        case .en: "English"
        }
    }

    public var locale: Locale {
        Locale(identifier: rawValue)
    }

    public static func resolveDefault(preferredLanguages: [String] = Locale.preferredLanguages) -> AppLanguage {
        if let first = preferredLanguages.first?.lowercased(), first.hasPrefix("es") {
            return .es
        }
        return .en
    }

    /// Instant runtime lookup for bilingual ES/EN UI copy.
    public func tr(_ es: String, _ en: String) -> String {
        switch self {
        case .es: es
        case .en: en
        }
    }
}
