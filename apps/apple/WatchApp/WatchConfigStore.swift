import Foundation
import Security

struct WatchBridgeConfig: Equatable {
    var brokerUrl: String
    var aipaToken: String
    var activeSessionId: String
    var activeSessionTitle: String
    var profile: String
    var agentProvider: String
    var trackerProvider: String
    var safeReadOnlyMode: Bool
    var autoSpeakReplies: Bool
    var themeId: String
    var syncedAt: String

    static let empty = WatchBridgeConfig(
        brokerUrl: "",
        aipaToken: "",
        activeSessionId: "",
        activeSessionTitle: "AIPA",
        profile: "enterprise_safe",
        agentProvider: "copilot",
        trackerProvider: "none",
        safeReadOnlyMode: false,
        autoSpeakReplies: false,
        themeId: "bosque",
        syncedAt: ""
    )

    var theme: WatchTheme {
        WatchTheme.resolve(themeId)
    }

    var isEnterpriseSafe: Bool {
        profile.lowercased() == "enterprise_safe"
    }

    var hasCredentials: Bool {
        !brokerUrl.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty &&
        !aipaToken.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }
}

enum WatchKeychain {
    private static let service = "dev.aipa.assistant.watch"
    private static let account = "aipa_token"

    static func saveToken(_ token: String) {
        let data = Data(token.utf8)
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
        SecItemDelete(query as CFDictionary)
        guard !token.isEmpty else { return }
        var addQuery = query
        addQuery[kSecValueData as String] = data
        addQuery[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(addQuery as CFDictionary, nil)
    }

    static func loadToken() -> String {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
        ]
        var item: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &item)
        guard status == errSecSuccess,
              let data = item as? Data,
              let str = String(data: data, encoding: .utf8) else {
            return ""
        }
        return str
    }
}

enum WatchConfigStore {
    private static let urlKey = "aipa_watch_broker_url"
    private static let sessionIdKey = "aipa_watch_active_session_id"
    private static let titleKey = "aipa_watch_active_session_title"
    private static let profileKey = "aipa_watch_profile"
    private static let agentProviderKey = "aipa_watch_agent_provider"
    private static let trackerProviderKey = "aipa_watch_tracker_provider"
    private static let safeModeKey = "aipa_watch_safe_readonly"
    private static let autoSpeakKey = "aipa_watch_auto_speak"
    private static let themeKey = "aipa_watch_theme_id"
    private static let syncedAtKey = "aipa_watch_synced_at"

    static func load() -> WatchBridgeConfig {
        let defaults = UserDefaults.standard
        var config = WatchBridgeConfig.empty
        if let savedUrl = defaults.string(forKey: urlKey), !savedUrl.isEmpty {
            config.brokerUrl = savedUrl
        }
        config.aipaToken = WatchKeychain.loadToken()
        config.activeSessionId = defaults.string(forKey: sessionIdKey) ?? ""
        config.activeSessionTitle = defaults.string(forKey: titleKey) ?? "AIPA"
        if let savedProfile = defaults.string(forKey: profileKey), !savedProfile.isEmpty {
            config.profile = savedProfile
        }
        if let savedAgent = defaults.string(forKey: agentProviderKey), !savedAgent.isEmpty {
            config.agentProvider = savedAgent
        }
        if let savedTracker = defaults.string(forKey: trackerProviderKey), !savedTracker.isEmpty {
            config.trackerProvider = savedTracker
        }
        if defaults.object(forKey: safeModeKey) != nil {
            config.safeReadOnlyMode = defaults.bool(forKey: safeModeKey)
        }
        if defaults.object(forKey: autoSpeakKey) != nil {
            config.autoSpeakReplies = defaults.bool(forKey: autoSpeakKey)
        }
        if let savedTheme = defaults.string(forKey: themeKey), !savedTheme.isEmpty {
            config.themeId = savedTheme
        }
        config.syncedAt = defaults.string(forKey: syncedAtKey) ?? ""
        return config
    }

    static func applySyncedDictionary(_ dict: [String: Any]) -> WatchBridgeConfig {
        let defaults = UserDefaults.standard
        if let url = dict["brokerUrl"] as? String, !url.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            defaults.set(url.trimmingCharacters(in: .whitespacesAndNewlines), forKey: urlKey)
        }
        if let token = dict["aipaToken"] as? String, !token.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            WatchKeychain.saveToken(token.trimmingCharacters(in: .whitespacesAndNewlines))
        }
        if let sid = dict["activeSessionId"] as? String {
            defaults.set(sid, forKey: sessionIdKey)
        }
        if let title = dict["activeSessionTitle"] as? String, !title.isEmpty {
            defaults.set(title, forKey: titleKey)
        }
        if let profile = dict["profile"] as? String, !profile.isEmpty {
            defaults.set(profile, forKey: profileKey)
        }
        if let agent = dict["agentProvider"] as? String, !agent.isEmpty {
            defaults.set(agent, forKey: agentProviderKey)
        }
        if let tracker = dict["trackerProvider"] as? String, !tracker.isEmpty {
            defaults.set(tracker, forKey: trackerProviderKey)
        }
        if let synced = dict["syncedAt"] as? String {
            defaults.set(synced, forKey: syncedAtKey)
        }
        if let safeMode = dict["safeReadOnlyMode"] as? Bool {
            defaults.set(safeMode, forKey: safeModeKey)
        }
        if let themeId = dict["themeId"] as? String, !themeId.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            defaults.set(themeId.trimmingCharacters(in: .whitespacesAndNewlines), forKey: themeKey)
        }
        return load()
    }

    static func setSafeReadOnlyMode(_ enabled: Bool) {
        UserDefaults.standard.set(enabled, forKey: safeModeKey)
    }

    static func setAutoSpeakReplies(_ enabled: Bool) {
        UserDefaults.standard.set(enabled, forKey: autoSpeakKey)
    }
}
