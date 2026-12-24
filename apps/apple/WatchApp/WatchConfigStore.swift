import Foundation
import Security

enum WatchSyncOrdering {
    static func isObsolete(
        currentSource: String?,
        currentRevision: Int,
        incomingSource: String?,
        incomingRevision: Int?
    ) -> Bool {
        guard let currentSource, !currentSource.isEmpty, incomingSource == currentSource,
              let incomingRevision, incomingRevision > 0 else { return false }
        return incomingRevision <= currentRevision
    }

    static func accepts(
        currentSource: String?,
        currentRevision: Int,
        incomingSource: String?,
        incomingRevision: Int?,
        hasOrderingFields: Bool
    ) -> Bool {
        if !hasOrderingFields { return false }
        guard let source = incomingSource, !source.isEmpty,
              let revision = incomingRevision, revision > 0 else { return false }
        return (currentSource == nil || currentSource == source) && revision > currentRevision
    }
}

struct WatchBridgeConfig: Equatable {
    var profileId: String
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
        profileId: "",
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

enum WatchSyncOutcome {
    case applied(WatchBridgeConfig)
    case unchanged(WatchBridgeConfig)
    case rejected(WatchBridgeConfig)
    case keychainFailure
}

enum WatchKeychain {
    private static let service = "dev.aipa.assistant.watch"
    private static let account = "aipa_token"

    static func saveToken(_ token: String) -> Bool {
        let data = Data(token.utf8)
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
        let deleted = SecItemDelete(query as CFDictionary)
        guard deleted == errSecSuccess || deleted == errSecItemNotFound else { return false }
        guard !token.isEmpty else { return true }
        var addQuery = query
        addQuery[kSecValueData as String] = data
        addQuery[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        return SecItemAdd(addQuery as CFDictionary, nil) == errSecSuccess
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
    private static let profileIdKey = "aipa_watch_profile_id"
    private static let sourceKey = "aipa_watch_sync_source"
    private static let revisionKey = "aipa_watch_sync_revision"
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
        guard defaults.string(forKey: sourceKey) != nil else { return .empty }
        var config = WatchBridgeConfig.empty
        config.profileId = defaults.string(forKey: profileIdKey) ?? ""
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

    static func applySyncedDictionary(_ dict: [String: Any]) -> WatchSyncOutcome {
        let defaults = UserDefaults.standard
        let currentSource = defaults.string(forKey: sourceKey)
        let currentRevision = defaults.integer(forKey: revisionKey)
        let incomingSource = dict["syncSource"] as? String
        let incomingRevision = dict["syncRevision"] as? Int
        guard WatchSyncOrdering.accepts(
            currentSource: currentSource,
            currentRevision: currentRevision,
            incomingSource: incomingSource,
            incomingRevision: incomingRevision,
            hasOrderingFields: dict["syncSource"] != nil || dict["syncRevision"] != nil
        ) else {
            if WatchSyncOrdering.isObsolete(
                currentSource: currentSource,
                currentRevision: currentRevision,
                incomingSource: incomingSource,
                incomingRevision: incomingRevision
            ) {
                return .unchanged(load())
            }
            return .rejected(load())
        }
        if let source = dict["syncSource"] as? String,
           let revision = dict["syncRevision"] as? Int,
           !source.isEmpty, revision > 0 {
            guard let profileId = dict["profileId"] as? String,
                  let url = dict["brokerUrl"] as? String,
                  let token = dict["aipaToken"] as? String else { return .rejected(load()) }
            let cleanURL = url.trimmingCharacters(in: .whitespacesAndNewlines)
            let cleanToken = token.trimmingCharacters(in: .whitespacesAndNewlines)
            guard cleanURL.isEmpty == cleanToken.isEmpty,
                  cleanURL.isEmpty || !profileId.isEmpty else { return .rejected(load()) }
            guard WatchKeychain.saveToken(cleanToken) else {
                defaults.removeObject(forKey: urlKey)
                defaults.removeObject(forKey: sessionIdKey)
                NSLog("AIPA watch: unable to update Keychain; connection disabled")
                return .keychainFailure
            }
            defaults.set(source, forKey: sourceKey)
            defaults.set(revision, forKey: revisionKey)
            defaults.set(profileId, forKey: profileIdKey)
            defaults.set(cleanURL, forKey: urlKey)
        } else { return .rejected(load()) }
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
        return .applied(load())
    }

    static func setSafeReadOnlyMode(_ enabled: Bool) {
        UserDefaults.standard.set(enabled, forKey: safeModeKey)
    }

    static func setAutoSpeakReplies(_ enabled: Bool) {
        UserDefaults.standard.set(enabled, forKey: autoSpeakKey)
    }
}
