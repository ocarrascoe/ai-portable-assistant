import SwiftUI

public enum AipaThemeId: String, CaseIterable, Codable, Sendable, Identifiable {
    case bosque
    case invernadero
    case atardecer
    case cosmos

    public var id: String { rawValue }

    public var displayName: String {
        switch self {
        case .bosque: return "Bosque"
        case .invernadero: return "Invernadero"
        case .atardecer: return "Atardecer"
        case .cosmos: return "Cosmos"
        }
    }

    public var wallpaperAssetName: String {
        "theme_\(rawValue)"
    }
}

public enum AipaThemePreference: String, CaseIterable, Codable, Sendable, Identifiable {
    case auto
    case bosque
    case invernadero
    case atardecer
    case cosmos

    public var id: String { rawValue }

    public var displayName: String {
        switch self {
        case .auto: return "Automatico (hora y clima)"
        case .bosque: return "Bosque"
        case .invernadero: return "Invernadero"
        case .atardecer: return "Atardecer"
        case .cosmos: return "Cosmos"
        }
    }
}

public struct AipaPalette: Sendable, Equatable {
    public let id: AipaThemeId
    public let bgHex: UInt32
    public let cardHex: UInt32
    public let elevatedHex: UInt32
    public let borderHex: UInt32
    public let textPrimaryHex: UInt32
    public let textSecondaryHex: UInt32
    public let accentPrimaryHex: UInt32
    public let accentWarmHex: UInt32
    public let ringIdleHex: UInt32
    public let workingHex: UInt32
    public let speakingHex: UInt32
    public let waitingHex: UInt32
    public let listeningHex: UInt32
    public let errorHex: UInt32

    public var background: Color { Color(hex: bgHex) }
    public var card: Color { Color(hex: cardHex) }
    public var elevated: Color { Color(hex: elevatedHex) }
    public var border: Color { Color(hex: borderHex) }
    public var textPrimary: Color { Color(hex: textPrimaryHex) }
    public var textSecondary: Color { Color(hex: textSecondaryHex) }
    public var accentPrimary: Color { Color(hex: accentPrimaryHex) }
    public var accentWarm: Color { Color(hex: accentWarmHex) }
    public var ringIdle: Color { Color(hex: ringIdleHex) }
    public var working: Color { Color(hex: workingHex) }
    public var speaking: Color { Color(hex: speakingHex) }
    public var waiting: Color { Color(hex: waitingHex) }
    public var listening: Color { Color(hex: listeningHex) }
    public var error: Color { Color(hex: errorHex) }

    public static func resolve(_ id: AipaThemeId) -> AipaPalette {
        switch id {
        case .bosque:
            return AipaPalette(
                id: .bosque,
                bgHex: 0x0F1510,
                cardHex: 0x182219,
                elevatedHex: 0x202D22,
                borderHex: 0x2E4030,
                textPrimaryHex: 0xEDF3EC,
                textSecondaryHex: 0x9FB29E,
                accentPrimaryHex: 0x6BBF73,
                accentWarmHex: 0xE5B25D,
                ringIdleHex: 0x5B8C67,
                workingHex: 0xF0B429,
                speakingHex: 0x34D399,
                waitingHex: 0xF97316,
                listeningHex: 0x38BDF8,
                errorHex: 0xF87171
            )
        case .invernadero:
            return AipaPalette(
                id: .invernadero,
                bgHex: 0x141B17,
                cardHex: 0x1E2822,
                elevatedHex: 0x27352D,
                borderHex: 0x3A4F43,
                textPrimaryHex: 0xF1F7F3,
                textSecondaryHex: 0xA8C0B1,
                accentPrimaryHex: 0x5CC9A7,
                accentWarmHex: 0xE6C068,
                ringIdleHex: 0x6FA18E,
                workingHex: 0xF5B942,
                speakingHex: 0x2ED69B,
                waitingHex: 0xFB923C,
                listeningHex: 0x60A5FA,
                errorHex: 0xFB7185
            )
        case .atardecer:
            return AipaPalette(
                id: .atardecer,
                bgHex: 0x1B1416,
                cardHex: 0x281D20,
                elevatedHex: 0x34262A,
                borderHex: 0x4C373D,
                textPrimaryHex: 0xF8EFEF,
                textSecondaryHex: 0xC6AEB3,
                accentPrimaryHex: 0xF09B6B,
                accentWarmHex: 0xF4C95D,
                ringIdleHex: 0xA47786,
                workingHex: 0xF59E0B,
                speakingHex: 0x34D399,
                waitingHex: 0xF43F5E,
                listeningHex: 0x38BDF8,
                errorHex: 0xEF4444
            )
        case .cosmos:
            return AipaPalette(
                id: .cosmos,
                bgHex: 0x0B1020,
                cardHex: 0x131B33,
                elevatedHex: 0x1B2645,
                borderHex: 0x2B3A63,
                textPrimaryHex: 0xEEF2FF,
                textSecondaryHex: 0x9BA8C7,
                accentPrimaryHex: 0x60A5FA,
                accentWarmHex: 0xFBBF24,
                ringIdleHex: 0x6366F1,
                workingHex: 0xF59E0B,
                speakingHex: 0x10B981,
                waitingHex: 0xFB7185,
                listeningHex: 0x22D3EE,
                errorHex: 0xEF4444
            )
        }
    }
}

public extension Color {
    init(hex: UInt32, opacity: Double = 1.0) {
        let r = Double((hex >> 16) & 0xFF) / 255.0
        let g = Double((hex >> 8) & 0xFF) / 255.0
        let b = Double(hex & 0xFF) / 255.0
        self.init(.sRGB, red: r, green: g, blue: b, opacity: opacity)
    }
}
