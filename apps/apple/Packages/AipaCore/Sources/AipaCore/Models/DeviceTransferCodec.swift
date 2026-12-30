import Foundation

public struct DeviceTransferProfile: Codable, Sendable, Equatable {
    public let profile: SavedProfile
    public let token: String

    public init(profile: SavedProfile, token: String) {
        self.profile = profile
        self.token = token
    }
}

public struct DeviceTransferBundle: Codable, Sendable, Equatable {
    public static let currentVersion = 1

    public let version: Int
    public let profiles: [DeviceTransferProfile]
    public let activeProfileId: String?
    public let themeId: String
    public let themePreference: String
    public let language: String
    public let ttsEnabled: Bool
    public let reviewVoiceBeforeSend: Bool
    public let homeShortcutModuleId: String
    public let quickPrompts: [QuickPromptChip]

    public init(
        version: Int = Self.currentVersion,
        profiles: [DeviceTransferProfile],
        activeProfileId: String? = nil,
        themeId: String = AipaThemeId.bosque.rawValue,
        themePreference: String = AipaThemePreference.auto.rawValue,
        language: String = AppLanguage.en.rawValue,
        ttsEnabled: Bool = false,
        reviewVoiceBeforeSend: Bool = true,
        homeShortcutModuleId: String = "",
        quickPrompts: [QuickPromptChip] = []
    ) {
        self.version = version
        self.profiles = profiles
        self.activeProfileId = activeProfileId
        self.themeId = themeId
        self.themePreference = themePreference
        self.language = language
        self.ttsEnabled = ttsEnabled
        self.reviewVoiceBeforeSend = reviewVoiceBeforeSend
        self.homeShortcutModuleId = homeShortcutModuleId
        self.quickPrompts = quickPrompts
    }
}

public enum DeviceTransferError: LocalizedError, Sendable, Equatable {
    case emptyProfiles
    case invalidURI
    case unsupportedVersion(Int)
    case invalidPayload
    case insecureBrokerURL(String)

    public var errorDescription: String? {
        switch self {
        case .emptyProfiles:
            "No profiles available to transfer."
        case .invalidURI:
            "Invalid transfer link or QR code."
        case .unsupportedVersion(let v):
            "Unsupported transfer version (\(v))."
        case .invalidPayload:
            "Could not decode the transfer payload."
        case .insecureBrokerURL(let url):
            "Refused insecure broker URL: \(url)"
        }
    }
}

public enum DeviceTransferCodec {
    public static let scheme = "aipa"
    public static let host = "transfer"

    public static func encode(_ bundle: DeviceTransferBundle) throws -> String {
        guard !bundle.profiles.isEmpty else {
            throw DeviceTransferError.emptyProfiles
        }
        let data = try JSONEncoder().encode(bundle)
        let b64 = data.base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
        var comps = URLComponents()
        comps.scheme = scheme
        comps.host = host
        comps.queryItems = [
            URLQueryItem(name: "v", value: String(bundle.version)),
            URLQueryItem(name: "data", value: b64),
        ]
        guard let str = comps.string else {
            throw DeviceTransferError.invalidPayload
        }
        return str
    }

    public static func decode(_ raw: String) throws -> DeviceTransferBundle {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let comps = URLComponents(string: trimmed),
              comps.scheme?.lowercased() == scheme,
              comps.host?.lowercased() == host,
              let encoded = comps.queryItems?.first(where: { $0.name == "data" })?.value,
              !encoded.isEmpty else {
            throw DeviceTransferError.invalidURI
        }

        var b64 = encoded
            .replacingOccurrences(of: "-", with: "+")
            .replacingOccurrences(of: "_", with: "/")
        let remainder = b64.count % 4
        if remainder > 0 {
            b64.append(String(repeating: "=", count: 4 - remainder))
        }
        guard let data = Data(base64Encoded: b64) else {
            throw DeviceTransferError.invalidPayload
        }

        let bundle: DeviceTransferBundle
        do {
            bundle = try JSONDecoder().decode(DeviceTransferBundle.self, from: data)
        } catch {
            throw DeviceTransferError.invalidPayload
        }

        guard bundle.version == DeviceTransferBundle.currentVersion else {
            throw DeviceTransferError.unsupportedVersion(bundle.version)
        }
        guard !bundle.profiles.isEmpty else {
            throw DeviceTransferError.emptyProfiles
        }

        for entry in bundle.profiles {
            if let url = URL(string: entry.profile.brokerUrl),
               let host = url.host?.lowercased(),
               let scheme = url.scheme?.lowercased() {
                let isLoopback = host == "localhost" || host == "127.0.0.1" || host == "::1"
                if scheme != "https" && !(scheme == "http" && isLoopback) {
                    throw DeviceTransferError.insecureBrokerURL(entry.profile.brokerUrl)
                }
            } else {
                throw DeviceTransferError.insecureBrokerURL(entry.profile.brokerUrl)
            }
        }

        return bundle
    }
}
