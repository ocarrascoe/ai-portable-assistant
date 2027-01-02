import AipaCore
import Foundation
import UserNotifications

@MainActor
extension AppStore {
    public func setAnchorSession(_ sessionId: String?) {
        guard let idx = profiles.firstIndex(where: { $0.id == activeProfileId }) else { return }
        profiles[idx].anchorSessionId = sessionId
        persistProfiles()
        syncWatchContext()
    }

    public func setTheme(_ next: AipaThemeId) {
        themeId = next
        themePreference = AipaThemePreference(rawValue: next.rawValue) ?? .auto
        autoWeatherSummary = nil
        defaults.set(next.rawValue, forKey: Self.themeKey)
        defaults.set(themePreference.rawValue, forKey: Self.themePreferenceKey)
        syncWatchContext()
        syncLiveActivity()
    }

    public func setThemePreference(_ pref: AipaThemePreference) {
        themePreference = pref
        defaults.set(pref.rawValue, forKey: Self.themePreferenceKey)
        if pref == .auto {
            Task { await refreshAutoTheme(force: true) }
        } else if let direct = AipaThemeId(rawValue: pref.rawValue) {
            themeId = direct
            autoWeatherSummary = nil
            defaults.set(direct.rawValue, forKey: Self.themeKey)
            syncWatchContext()
            syncLiveActivity()
        }
    }

    public func refreshAutoTheme(force: Bool = false) async {
        guard themePreference == .auto else { return }
        let resolved = await AutoThemeCoordinator.shared.resolve(forceRefresh: force)
        guard themePreference == .auto else { return }
        autoWeatherSummary = resolved.summary
        if themeId != resolved.themeId {
            themeId = resolved.themeId
            defaults.set(resolved.themeId.rawValue, forKey: Self.themeKey)
            syncWatchContext()
            syncLiveActivity()
        }
    }

    public func setLanguage(_ next: AppLanguage) {
        language = next
        defaults.set(next.rawValue, forKey: Self.languageKey)
        showNotice(next.tr("Idioma: Español", "Language: English"))
    }

    public func setTTSEnabled(_ enabled: Bool) {
        ttsEnabled = enabled
        defaults.set(enabled, forKey: Self.ttsKey)
        if !enabled { SpeechSynthesizer.shared.stop() }
    }

    public func setReviewVoiceBeforeSend(_ enabled: Bool) {
        reviewVoiceBeforeSend = enabled
        defaults.set(enabled, forKey: Self.reviewVoiceKey)
    }

    public func setHomeShortcutModuleId(_ id: String) {
        homeShortcutModuleId = id
        defaults.set(id, forKey: Self.homeShortcutKey)
    }

    public func saveQuickPrompts(_ next: [QuickPromptChip]) {
        guard let profile = activeProfile else { return }
        quickPrompts = next
        if let data = try? JSONEncoder().encode(next) {
            defaults.set(data, forKey: "\(Self.quickPromptsKey).\(profile.id)")
        }
    }

    public func markSessionUnread(_ sessionId: String) {
        if let match = sessions.first(where: { $0.id == sessionId }), match.isAutomation {
            return
        }
        if unreadSessions.markUnread(sessionId, currentlyOpenSessionId: openTranscriptSessionId) {
            persistUnreadSessions()
            syncAppIconBadge()
        }
    }

    public func markSessionRead(_ sessionId: String, forceBrokerSync: Bool = false) {
        let removedLocal = unreadSessions.markRead(sessionId)
        var hadUnreadNotif = false
        for idx in notificationHistory.indices where !notificationHistory[idx].read && notificationHistory[idx].conversationId == sessionId {
            notificationHistory[idx].read = true
            hadUnreadNotif = true
        }
        if hadUnreadNotif {
            unreadNotificationsCount = notificationHistory.filter { !$0.read }.count
        }
        if removedLocal || hadUnreadNotif {
            persistUnreadSessions()
            syncAppIconBadge()
        }
        if completionSessionId == sessionId {
            completionBanner = nil
            completionSessionId = nil
        }
        if removedLocal || hadUnreadNotif || forceBrokerSync, let client = activeClient {
            let epoch = profileEpoch
            Task {
                try? await client.markNotificationsRead(conversationId: sessionId)
                guard profileEpoch == epoch else { return }
                if let notifResp = try? await client.notificationHistory(limit: 30),
                   profileEpoch == epoch {
                    unreadNotificationsCount = notifResp.unreadCount
                    notificationHistory = notifResp.items
                }
            }
        }
    }

    public func markAllSessionsRead() {
        unreadSessions.clearAll()
        for idx in notificationHistory.indices where !notificationHistory[idx].read {
            notificationHistory[idx].read = true
        }
        unreadNotificationsCount = 0
        completionBanner = nil
        completionSessionId = nil
        persistUnreadSessions()
        syncAppIconBadge()
        if let client = activeClient {
            let epoch = profileEpoch
            Task {
                try? await client.markNotificationsRead(conversationId: nil)
                guard profileEpoch == epoch else { return }
                if let notifResp = try? await client.notificationHistory(limit: 30),
                   profileEpoch == epoch {
                    unreadNotificationsCount = notifResp.unreadCount
                    notificationHistory = notifResp.items
                }
            }
        }
    }

    func persistUnreadSessions() {
        guard let profile = activeProfile else { return }
        if let data = try? JSONEncoder().encode(unreadSessions) {
            defaults.set(data, forKey: "\(Self.unreadSessionsKey).\(profile.id)")
        }
    }

    func loadProfileUnreadSessions() {
        guard let profile = activeProfile,
              let data = defaults.data(forKey: "\(Self.unreadSessionsKey).\(profile.id)"),
              let decoded = try? JSONDecoder().decode(UnreadSessionTracker.self, from: data) else {
            unreadSessions = UnreadSessionTracker()
            return
        }
        unreadSessions = decoded
    }

    func loadProfileQuickPrompts() {
        guard let profile = activeProfile,
              let data = defaults.data(forKey: "\(Self.quickPromptsKey).\(profile.id)"),
              let decoded = try? JSONDecoder().decode([QuickPromptChip].self, from: data),
              !decoded.isEmpty else {
            quickPrompts = QuickPromptChip.defaults
            return
        }
        quickPrompts = decoded
    }

    public func syncWatchContext() {
        guard let profile = activeProfile else {
            watchBridge.syncContext([
                "profileId": "",
                "brokerUrl": "",
                "aipaToken": "",
                "activeSessionId": "",
                "activeSessionTitle": "AIPA",
                "profile": "enterprise_safe",
                "agentProvider": "copilot",
                "trackerProvider": "none",
                "themeId": themeId.rawValue,
            ])
            return
        }
        let token = keychain.loadToken(for: profile.id) ?? ""
        watchBridge.syncContext([
            "profileId": profile.id,
            "brokerUrl": profile.brokerUrl,
            "aipaToken": token,
            "activeSessionId": anchorSession?.id ?? "",
            "activeSessionTitle": anchorSession?.title ?? profile.assistantName,
            "profile": profile.profile.rawValue,
            "agentProvider": profile.agentProvider,
            "trackerProvider": trackerProvider,
            "themeId": themeId.rawValue,
            "syncedAt": ISO8601DateFormatter().string(from: Date()),
        ])
    }

    public func syncAppIconBadge() {
        #if os(iOS)
        let total = unreadSessions.count + pendingApprovals.count
        Task {
            let center = UNUserNotificationCenter.current()
            let settings = await center.notificationSettings()
            switch settings.authorizationStatus {
            case .authorized, .provisional, .ephemeral:
                try? await center.setBadgeCount(total)
            case .notDetermined:
                let granted = (try? await center.requestAuthorization(options: [.badge, .alert, .sound])) ?? false
                if granted {
                    try? await center.setBadgeCount(total)
                }
            default:
                break
            }
        }
        #endif
    }

    public func syncLiveActivity(isRecording: Bool = false, recordingStartedAt: Date? = nil) {
        guard let profile = activeProfile else {
            LiveActivityCoordinator.shared.endAll()
            return
        }
        let running = sessions.filter(\.isRunning).count
        let waiting = pendingApprovals.count
        LiveActivityCoordinator.shared.syncState(
            assistantName: profile.assistantName,
            profileLabel: profile.profile.shortLabel,
            themeId: themeId,
            runningCount: running,
            waitingCount: waiting,
            isRecording: isRecording,
            recordingStartedAt: recordingStartedAt
        )
    }

    public func showNotice(_ text: String) {
        statusNotice = text
        Task { [weak self] in
            try? await Task.sleep(nanoseconds: 3_500_000_000)
            if self?.statusNotice == text {
                self?.statusNotice = nil
            }
        }
    }

    func clearSessionState() {
        profileEpoch = UUID()
        pendingVoiceTrigger = false
        LiveActivityCoordinator.shared.endAll()
        SpeechSynthesizer.shared.stop()
        previousStatuses.removeAll()
        capabilities = nil
        sessions = []
        workspaces = []
        trackerProvider = "none"
        trackerItems = []
        activeTaskDispatches.removeAll()
        unreadNotificationsCount = 0
        notificationHistory = []
        notificationStatus = nil
        selectedSessionId = nil
        openTranscriptSessionId = nil
        transcript = []
        transcriptTotalCount = 0
        transcriptHasMore = false
        transcriptLiveRunning = false
        transcriptCurrentAction = nil
        isRefreshing = false
        isBusy = false
        errorBanner = nil
        statusNotice = nil
        completionBanner = nil
        completionSessionId = nil
        loadProfileUnreadSessions()
        loadProfileQuickPrompts()
    }

    func persistProfiles() {
        if let data = try? JSONEncoder().encode(profiles) {
            defaults.set(data, forKey: Self.profilesKey)
        }
        defaults.set(activeProfileId, forKey: Self.activeProfileKey)
    }

    public func exportDeviceTransferURI() throws -> String {
        let items: [DeviceTransferProfile] = profiles.compactMap { prof in
            guard let tok = keychain.loadToken(for: prof.id), !tok.isEmpty else { return nil }
            return DeviceTransferProfile(profile: prof, token: tok)
        }
        let bundle = DeviceTransferBundle(
            profiles: items,
            activeProfileId: activeProfileId,
            themeId: themeId.rawValue,
            themePreference: themePreference.rawValue,
            language: language.rawValue,
            ttsEnabled: ttsEnabled,
            reviewVoiceBeforeSend: reviewVoiceBeforeSend,
            homeShortcutModuleId: homeShortcutModuleId,
            quickPrompts: quickPrompts
        )
        return try DeviceTransferCodec.encode(bundle)
    }

    public func importDeviceTransferURI(_ raw: String) async throws {
        let bundle = try DeviceTransferCodec.decode(raw)
        for entry in bundle.profiles {
            try keychain.saveToken(entry.token, for: entry.profile.id)
            if let idx = profiles.firstIndex(where: { $0.id == entry.profile.id }) {
                profiles[idx] = entry.profile
            } else {
                profiles.append(entry.profile)
            }
        }

        if let nextLang = AppLanguage(rawValue: bundle.language) {
            language = nextLang
            defaults.set(nextLang.rawValue, forKey: Self.languageKey)
        }
        if let nextTheme = AipaThemeId(rawValue: bundle.themeId) {
            themeId = nextTheme
            defaults.set(nextTheme.rawValue, forKey: Self.themeKey)
        }
        if let nextPref = AipaThemePreference(rawValue: bundle.themePreference) {
            themePreference = nextPref
            defaults.set(nextPref.rawValue, forKey: Self.themePreferenceKey)
        }
        ttsEnabled = bundle.ttsEnabled
        defaults.set(bundle.ttsEnabled, forKey: Self.ttsKey)
        reviewVoiceBeforeSend = bundle.reviewVoiceBeforeSend
        defaults.set(bundle.reviewVoiceBeforeSend, forKey: Self.reviewVoiceKey)
        homeShortcutModuleId = bundle.homeShortcutModuleId
        defaults.set(bundle.homeShortcutModuleId, forKey: Self.homeShortcutKey)

        let targetId = bundle.activeProfileId ?? bundle.profiles.first?.profile.id
        if let targetId {
            activeProfileId = targetId
        }
        persistProfiles()
        if !bundle.quickPrompts.isEmpty {
            saveQuickPrompts(bundle.quickPrompts)
        }
        clearSessionState()
        showOnboarding = false
        showNotice(language.tr(
            "Configuracion importada (\(bundle.profiles.count) perfil(es))",
            "Configuration imported (\(bundle.profiles.count) profile(s))"
        ))
        await refreshAll()
    }
}
