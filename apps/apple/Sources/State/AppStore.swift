import AipaCore
import Foundation
import Observation

@Observable
@MainActor
public final class AppStore {
    public var profiles: [SavedProfile] = []
    public var activeProfileId: String?
    public var themeId: AipaThemeId = .bosque
    public var ttsEnabled: Bool = false
    public var reviewVoiceBeforeSend: Bool = false
    public var quickPrompts: [QuickPromptChip] = QuickPromptChip.defaults

    public var capabilities: CapabilitiesResponse?
    public var sessions: [AgentSession] = []
    public var workspaces: [WorkspaceEntry] = []
    public var trackerProvider: String = "none"
    public var trackerItems: [TrackerItem] = []
    public var unreadNotificationsCount: Int = 0
    public var notificationHistory: [NotificationHistoryEntry] = []
    public var notificationStatus: NotificationStatusResponse?

    public var selectedSessionId: String?
    public var openTranscriptSessionId: String?
    public var transcript: [TranscriptMessage] = []
    public var transcriptTotalCount: Int = 0
    public var transcriptHasMore: Bool = false
    public var transcriptLiveRunning: Bool = false
    public var transcriptCurrentAction: String?

    public var isRefreshing: Bool = false
    public var isBusy: Bool = false
    public var isSceneActive: Bool = true
    public var errorBanner: String?
    public var statusNotice: String?
    public var completionBanner: String?
    public var showOnboarding: Bool = false
    public var pendingPairingURI: String?

    public var selectedTab: RootTab = .home
    public var hapticTrigger: Int = 0

    @ObservationIgnored private let defaults = UserDefaults.standard
    @ObservationIgnored private let keychain = KeychainStore()
    @ObservationIgnored private let signer: ApprovalSigner
    @ObservationIgnored private var sseTask: Task<Void, Never>?
    @ObservationIgnored private var pollingTask: Task<Void, Never>?
    @ObservationIgnored private var previousStatuses: [String: String] = [:]
    @ObservationIgnored private var cachedClient: (profileId: String, url: String, token: String, client: AipaBrokerClient)?
    @ObservationIgnored private var watchBridge = PhoneWatchSessionBridge.shared

    private static let profilesKey = "aipa_native_profiles_v1"
    private static let activeProfileKey = "aipa_native_active_profile_v1"
    private static let themeKey = "aipa_native_theme_v1"
    private static let ttsKey = "aipa_native_tts_v1"
    private static let reviewVoiceKey = "aipa_native_review_voice_v1"
    private static let quickPromptsKey = "aipa_native_quick_prompts_v1"

    public init() {
        self.signer = ApprovalSigner(storage: keychain)
        hydrate()
    }

    public var palette: AipaPalette { AipaPalette.resolve(themeId) }

    public var activeProfile: SavedProfile? {
        profiles.first(where: { $0.id == activeProfileId }) ?? profiles.first
    }

    public var assistantName: String {
        activeProfile?.assistantName ?? "AIPA"
    }

    public var activeClient: AipaBrokerClient? {
        guard let profile = activeProfile else { return nil }
        let token = keychain.loadToken(for: profile.id) ?? ""
        if let cached = cachedClient,
           cached.profileId == profile.id,
           cached.url == profile.brokerUrl,
           cached.token == token {
            return cached.client
        }
        guard let client = try? AipaBrokerClient(
            rawBaseURL: profile.brokerUrl,
            token: token,
            deviceId: "aipa-iphone-\(profile.id.prefix(8))"
        ) else {
            return nil
        }
        cachedClient = (profile.id, profile.brokerUrl, token, client)
        return client
    }

    public var hasActiveAgents: Bool {
        sessions.contains { $0.isRunning || $0.isWaiting }
    }

    public var pendingApprovals: [(session: AgentSession, interaction: PendingInteraction)] {
        var result: [(AgentSession, PendingInteraction)] = []
        for session in sessions {
            for interaction in session.pendingInteractions {
                result.append((session, interaction))
            }
        }
        return result
    }

    public var primarySessions: [AgentSession] {
        sessions.filter { !$0.isSubagent && !$0.archived }
            .sorted { lhs, rhs in
                if lhs.id == activeProfile?.anchorSessionId { return true }
                if rhs.id == activeProfile?.anchorSessionId { return false }
                if lhs.pinned != rhs.pinned { return lhs.pinned && !rhs.pinned }
                return lhs.updatedAt > rhs.updatedAt
            }
    }

    public var anchorSession: AgentSession? {
        if let id = activeProfile?.anchorSessionId, let match = sessions.first(where: { $0.id == id }) {
            return match
        }
        return primarySessions.first ?? sessions.first
    }

    public var selectedSession: AgentSession? {
        if let id = selectedSessionId, let match = sessions.first(where: { $0.id == id }) {
            return match
        }
        return anchorSession
    }

    public func hydrate() {
        if let data = defaults.data(forKey: Self.profilesKey),
           let decoded = try? JSONDecoder().decode([SavedProfile].self, from: data) {
            profiles = decoded
        }
        activeProfileId = defaults.string(forKey: Self.activeProfileKey) ?? profiles.first?.id
        if let rawTheme = defaults.string(forKey: Self.themeKey), let parsed = AipaThemeId(rawValue: rawTheme) {
            themeId = parsed
        }
        ttsEnabled = defaults.bool(forKey: Self.ttsKey)
        reviewVoiceBeforeSend = defaults.bool(forKey: Self.reviewVoiceKey)
        if let data = defaults.data(forKey: Self.quickPromptsKey),
           let decoded = try? JSONDecoder().decode([QuickPromptChip].self, from: data),
           !decoded.isEmpty {
            quickPrompts = decoded
        }
        if activeProfile == nil {
            showOnboarding = true
        }
        syncWatchContext()
    }

    public func startLiveSync() {
        stopLiveSync()
        guard let client = activeClient, isSceneActive else { return }

        Task { await refreshAll() }

        sseTask = Task { [weak self] in
            for await _ in SSEStreamClient.events(for: client) {
                if Task.isCancelled { break }
                await self?.refreshAll()
            }
        }

        pollingTask = Task { [weak self] in
            while !Task.isCancelled {
                let fast = await MainActor.run {
                    (self?.openTranscriptSessionId != nil) || (self?.hasActiveAgents == true)
                }
                let delay: UInt64 = fast ? 3_000_000_000 : 15_000_000_000
                try? await Task.sleep(nanoseconds: delay)
                if Task.isCancelled { break }
                await self?.refreshAll()
            }
        }
    }

    public func stopLiveSync() {
        sseTask?.cancel()
        sseTask = nil
        pollingTask?.cancel()
        pollingTask = nil
    }

    public func handleScenePhase(active: Bool) {
        isSceneActive = active
        if active {
            startLiveSync()
        } else {
            stopLiveSync()
        }
    }

    public func handleIncomingURL(_ url: URL) {
        let raw = url.absoluteString
        if raw.hasPrefix("aipa://pair") {
            pendingPairingURI = raw
            showOnboarding = true
            return
        }
        if raw.hasPrefix("aipa://session/") {
            let sid = raw.dropFirst("aipa://session/".count)
                .split(whereSeparator: { $0 == "?" || $0 == "#" })
                .first
                .map(String.init)?
                .removingPercentEncoding ?? ""
            if !sid.isEmpty {
                selectedSessionId = sid
                openTranscriptSessionId = sid
                selectedTab = .sessions
                Task { await loadTranscript(sessionId: sid) }
            }
        }
    }

    /// Fetches core broker state in parallel via `async let` and assigns only changed values.
    public func refreshAll() async {
        guard let client = activeClient else { return }
        isRefreshing = true
        defer { isRefreshing = false }

        do {
            async let capsReq = client.capabilities()
            async let sessionsReq = client.listSessions()
            async let notifReq = try? client.notificationHistory(limit: 30)
            async let wsReq = try? client.listWorkspaces()

            let (caps, fetchedSessions, notifResp, fetchedWorkspaces) = try await (capsReq, sessionsReq, notifReq, wsReq)

            if capabilities != caps { capabilities = caps }
            if let notifResp {
                if unreadNotificationsCount != notifResp.unreadCount {
                    unreadNotificationsCount = notifResp.unreadCount
                }
                if notificationHistory != notifResp.items {
                    notificationHistory = notifResp.items
                }
            }
            if let fetchedWorkspaces, workspaces != fetchedWorkspaces {
                workspaces = fetchedWorkspaces
            }

            await detectCompletions(client: client, sessions: fetchedSessions)

            if sessions != fetchedSessions {
                sessions = fetchedSessions
            }
            if errorBanner != nil { errorBanner = nil }

            if let openId = openTranscriptSessionId {
                await loadTranscript(sessionId: openId, preserveError: true)
            }

            if caps.features.trackers {
                if let trackerResp = try? await client.listTrackerItems() {
                    if trackerProvider != trackerResp.provider { trackerProvider = trackerResp.provider }
                    if trackerItems != trackerResp.items { trackerItems = trackerResp.items }
                }
            } else {
                if trackerProvider != caps.trackerProvider { trackerProvider = caps.trackerProvider }
                if !trackerItems.isEmpty { trackerItems = [] }
            }

            syncWatchContext()
        } catch {
            errorBanner = error.localizedDescription
        }
    }

    private func detectCompletions(client: AipaBrokerClient, sessions fetched: [AgentSession]) async {
        for session in fetched {
            let prev = previousStatuses[session.id]
            if prev == "running" && session.status.lowercased() == "idle" {
                var summary = "Tarea finalizada"
                if let tr = try? await client.getTranscript(sessionId: session.id, limit: 4, offset: 0),
                   let lastBot = tr.messages.last(where: { !$0.isUser && !$0.content.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }) {
                    summary = MarkdownSpeech.summarizeForSpeech(lastBot.content, maxChars: 180)
                }
                if openTranscriptSessionId != session.id {
                    completionBanner = "\(session.title): \(summary)"
                    showNotice("Completado: \(session.title)")
                }
                if ttsEnabled {
                    SpeechSynthesizer.shared.speakConcise("\(session.title). \(summary)")
                }
                hapticTrigger += 1
            }
            previousStatuses[session.id] = session.status.lowercased()
        }
    }

    public func loadTranscript(sessionId: String, limit: Int = 25, preserveError: Bool = false) async {
        guard let client = activeClient else { return }
        do {
            let res = try await client.getTranscript(sessionId: sessionId, limit: limit, offset: 0)
            if transcript != res.messages { transcript = res.messages }
            if transcriptTotalCount != res.totalCount { transcriptTotalCount = res.totalCount }
            if transcriptHasMore != res.hasMore { transcriptHasMore = res.hasMore }
            if transcriptLiveRunning != res.isLiveRunning { transcriptLiveRunning = res.isLiveRunning }
            if transcriptCurrentAction != res.currentAction { transcriptCurrentAction = res.currentAction }
        } catch {
            if !preserveError { errorBanner = error.localizedDescription }
        }
    }

    public func loadOlderTranscript(sessionId: String) async {
        guard let client = activeClient else { return }
        do {
            let res = try await client.getTranscript(sessionId: sessionId, limit: 25, offset: transcript.count)
            let existing = Set(transcript.map(\.id))
            let older = res.messages.filter { !existing.contains($0.id) }
            if !older.isEmpty {
                transcript = older + transcript
                transcriptHasMore = res.hasMore
                transcriptTotalCount = res.totalCount
            }
        } catch {
            errorBanner = error.localizedDescription
        }
    }

    public func sendMessage(to sessionId: String, text: String, model: String? = nil) async {
        guard let client = activeClient else { return }
        isBusy = true
        defer { isBusy = false }
        do {
            try await client.sendMessage(sessionId: sessionId, message: text, model: model)
            hapticTrigger += 1
            await loadTranscript(sessionId: sessionId)
            await refreshAll()
        } catch {
            errorBanner = error.localizedDescription
        }
    }

    public func stopSession(_ sessionId: String) async {
        guard let client = activeClient else { return }
        isBusy = true
        defer { isBusy = false }
        do {
            try await client.stopSession(sessionId: sessionId)
            await refreshAll()
        } catch {
            errorBanner = error.localizedDescription
        }
    }

    public func respondToInteraction(
        sessionId: String,
        interaction: PendingInteraction,
        approved: Bool,
        denyReason: String? = nil
    ) async {
        guard let client = activeClient, let profile = activeProfile else { return }
        isBusy = true
        defer { isBusy = false }
        do {
            let proof: ApprovalProof?
            if approved && (capabilities?.features.approvalSigningRequired == true || interaction.challengeNonce != nil) {
                proof = try await signer.signApproval(
                    profileId: profile.id,
                    deviceId: client.deviceId,
                    sessionId: sessionId,
                    interaction: interaction,
                    requireBiometrics: true
                )
            } else {
                proof = nil
            }
            try await client.respondInteraction(
                sessionId: sessionId,
                interactionId: interaction.id,
                approved: approved,
                denyReason: denyReason,
                proof: proof
            )
            hapticTrigger += 1
            showNotice(approved ? "Accion aprobada" : "Accion rechazada")
            await refreshAll()
        } catch {
            errorBanner = error.localizedDescription
        }
    }

    public func dispatchTrackerItem(_ itemId: String, sessionId: String? = nil) async {
        guard let client = activeClient else { return }
        isBusy = true
        defer { isBusy = false }
        do {
            try await client.dispatchTrackerItem(itemId: itemId, sessionId: sessionId ?? selectedSession?.id)
            hapticTrigger += 1
            showNotice("Tarea \(itemId) despachada")
            await refreshAll()
        } catch {
            errorBanner = error.localizedDescription
        }
    }

    public func transitionTrackerItem(_ itemId: String, status: String) async {
        guard let client = activeClient else { return }
        isBusy = true
        defer { isBusy = false }
        do {
            _ = try await client.transitionTrackerItem(itemId: itemId, status: status)
            hapticTrigger += 1
            showNotice("Tarea \(itemId) -> \(status)")
            await refreshAll()
        } catch {
            errorBanner = error.localizedDescription
        }
    }

    public func saveVerifiedProfile(
        _ profile: SavedProfile,
        token: String,
        pairingCode: String?
    ) async throws -> OnboardingPairResponse {
        let client = try AipaBrokerClient(
            rawBaseURL: profile.brokerUrl,
            token: token,
            deviceId: "aipa-iphone-\(profile.id.prefix(8))"
        )
        let pubKey = try? signer.publicKeyBase64(profileId: profile.id)
        let pairResp = try await client.pairOnboarding(
            OnboardingPairRequest(
                deviceId: client.deviceId,
                deviceName: profile.label,
                devicePublicKey: pubKey,
                pairingCode: pairingCode
            )
        )
        try keychain.saveToken(token, for: profile.id)

        if let idx = profiles.firstIndex(where: { $0.id == profile.id }) {
            profiles[idx] = profile
        } else {
            profiles.append(profile)
        }
        activeProfileId = profile.id
        cachedClient = nil
        persistProfiles()
        clearSessionState()
        startLiveSync()
        return pairResp
    }

    public func selectProfile(_ profileId: String) {
        guard profiles.contains(where: { $0.id == profileId }) else { return }
        activeProfileId = profileId
        defaults.set(profileId, forKey: Self.activeProfileKey)
        cachedClient = nil
        clearSessionState()
        startLiveSync()
    }

    public func removeProfile(_ profileId: String) {
        profiles.removeAll { $0.id == profileId }
        keychain.deleteProfileSecrets(for: profileId)
        if activeProfileId == profileId {
            activeProfileId = profiles.first?.id
            cachedClient = nil
            clearSessionState()
        }
        persistProfiles()
        if activeProfile == nil {
            showOnboarding = true
        } else {
            startLiveSync()
        }
    }

    public func setAnchorSession(_ sessionId: String?) {
        guard let idx = profiles.firstIndex(where: { $0.id == activeProfileId }) else { return }
        profiles[idx].anchorSessionId = sessionId
        persistProfiles()
        syncWatchContext()
    }

    public func setTheme(_ next: AipaThemeId) {
        themeId = next
        defaults.set(next.rawValue, forKey: Self.themeKey)
        syncWatchContext()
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

    public func saveQuickPrompts(_ next: [QuickPromptChip]) {
        quickPrompts = next
        if let data = try? JSONEncoder().encode(next) {
            defaults.set(data, forKey: Self.quickPromptsKey)
        }
    }

    public func syncWatchContext() {
        guard let profile = activeProfile else { return }
        let token = keychain.loadToken(for: profile.id) ?? ""
        watchBridge.syncContext([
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

    public func showNotice(_ text: String) {
        statusNotice = text
        Task { [weak self] in
            try? await Task.sleep(nanoseconds: 3_500_000_000)
            if self?.statusNotice == text {
                self?.statusNotice = nil
            }
        }
    }

    private func clearSessionState() {
        previousStatuses.removeAll()
        capabilities = nil
        sessions = []
        workspaces = []
        trackerProvider = "none"
        trackerItems = []
        selectedSessionId = nil
        openTranscriptSessionId = nil
        transcript = []
        errorBanner = nil
    }

    private func persistProfiles() {
        if let data = try? JSONEncoder().encode(profiles) {
            defaults.set(data, forKey: Self.profilesKey)
        }
        defaults.set(activeProfileId, forKey: Self.activeProfileKey)
    }
}

public enum RootTab: String, CaseIterable, Identifiable {
    case home
    case sessions
    case projects
    case modules
    case settings

    public var id: String { rawValue }
}
