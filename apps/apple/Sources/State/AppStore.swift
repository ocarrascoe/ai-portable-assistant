import AipaCore
import Foundation
import Observation

private enum ProfileSeparationError: LocalizedError {
    case invalidURL
    case unavailableCredential
    case duplicateConnection
    case changedIdentity

    var errorDescription: String? {
        switch self {
        case .invalidURL: "No se pudo comparar la URL del broker."
        case .unavailableCredential: "No se pudo verificar una credencial guardada en el llavero."
        case .duplicateConnection: "Cada perfil necesita una URL de broker y credenciales independientes."
        case .changedIdentity: "Esta conexion ha cambiado. Crea un perfil nuevo en vez de reutilizar su historial."
        }
    }
}

@Observable
@MainActor
public final class AppStore {
    public var profiles: [SavedProfile] = []
    public var activeProfileId: String?
    public var themeId: AipaThemeId = .bosque
    public var themePreference: AipaThemePreference = .auto
    public var autoWeatherSummary: String?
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
    public var completionSessionId: String?
    public var showOnboarding: Bool = false
    public var pendingPairingURI: String?

    public var selectedTab: RootTab = .home
    public var hapticTrigger: Int = 0
    public var pendingVoiceTrigger: Bool = false

    @ObservationIgnored private let defaults = UserDefaults.standard
    @ObservationIgnored private let keychain = KeychainStore()
    @ObservationIgnored private let signer: ApprovalSigner
    @ObservationIgnored private var sseTask: Task<Void, Never>?
    @ObservationIgnored private var pollingTask: Task<Void, Never>?
    @ObservationIgnored private var previousStatuses: [String: String] = [:]
    @ObservationIgnored private var cachedClient: (profileId: String, url: String, token: String, client: AipaBrokerClient)?
    @ObservationIgnored private var watchBridge = PhoneWatchSessionBridge.shared
    public private(set) var profileEpoch = UUID()

    private static let profilesKey = "aipa_native_profiles_v1"
    private static let activeProfileKey = "aipa_native_active_profile_v1"
    private static let themeKey = "aipa_native_theme_v1"
    private static let themePreferenceKey = "aipa_native_theme_pref_v1"
    private static let ttsKey = "aipa_native_tts_v1"
    private static let reviewVoiceKey = "aipa_native_review_voice_v1"
    private static let quickPromptsKey = "aipa_native_quick_prompts_v1"

    public init() {
        self.signer = ApprovalSigner(storage: keychain)
        hydrate()
    }

    public var palette: AipaPalette { AipaPalette.resolve(themeId) }

    public var activeProfile: SavedProfile? {
        profiles.first(where: { $0.id == activeProfileId })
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
        if let rawPref = defaults.string(forKey: Self.themePreferenceKey),
           let parsedPref = AipaThemePreference(rawValue: rawPref) {
            themePreference = parsedPref
        } else {
            themePreference = .auto
        }
        ttsEnabled = defaults.bool(forKey: Self.ttsKey)
        reviewVoiceBeforeSend = defaults.bool(forKey: Self.reviewVoiceKey)
        loadProfileQuickPrompts()
        if activeProfile == nil {
            showOnboarding = true
        }
        syncWatchContext()
    }

    public func startLiveSync() {
        stopLiveSync()
        if themePreference == .auto {
            Task { await refreshAutoTheme(force: false) }
        }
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
        if raw.hasPrefix("aipa://home") {
            selectedTab = .home
            let action = URLComponents(url: url, resolvingAgainstBaseURL: false)?
                .queryItems?.first(where: { $0.name == "action" })?.value
            if action == "voice" {
                pendingVoiceTrigger = true
            }
            return
        }
        if raw.hasPrefix("aipa://session/") {
            let linkProfile = URLComponents(url: url, resolvingAgainstBaseURL: false)?
                .queryItems?.first(where: { $0.name == "profileId" })?.value
            guard let activeProfileId, linkProfile == activeProfileId else {
                showNotice("El enlace no identifica el perfil activo. Abre el chat manualmente.")
                return
            }
            let sid = raw.dropFirst("aipa://session/".count)
                .split(whereSeparator: { $0 == "?" || $0 == "#" })
                .first
                .map(String.init)?
                .removingPercentEncoding ?? ""
            if !sid.isEmpty {
                selectedSessionId = sid
                openTranscriptSessionId = sid
                selectedTab = .sessions
                let epoch = profileEpoch
                Task {
                    guard profileEpoch == epoch else { return }
                    await loadTranscript(sessionId: sid)
                }
            }
        }
    }

    /// Fetches core broker state in parallel via `async let` and assigns only changed values.
    public func refreshAll() async {
        guard let client = activeClient else { return }
        let epoch = profileEpoch
        isRefreshing = true
        defer { if profileEpoch == epoch { isRefreshing = false } }

        do {
            async let capsReq = client.capabilities()
            async let sessionsReq = client.listSessions()
            async let notifReq = try? client.notificationHistory(limit: 30)
            async let wsReq = try? client.listWorkspaces()

            let (caps, fetchedSessions, notifResp, fetchedWorkspaces) = try await (capsReq, sessionsReq, notifReq, wsReq)
            guard profileEpoch == epoch else { return }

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

            await detectCompletions(client: client, sessions: fetchedSessions, epoch: epoch)
            guard profileEpoch == epoch else { return }

            if sessions != fetchedSessions {
                sessions = fetchedSessions
            }
            if errorBanner != nil { errorBanner = nil }

            if let openId = openTranscriptSessionId {
                await loadTranscript(sessionId: openId, preserveError: true)
            }
            guard profileEpoch == epoch else { return }

            if caps.features.trackers {
                if let trackerResp = try? await client.listTrackerItems() {
                    guard profileEpoch == epoch else { return }
                    if trackerProvider != trackerResp.provider { trackerProvider = trackerResp.provider }
                    if trackerItems != trackerResp.items { trackerItems = trackerResp.items }
                }
            } else {
                if trackerProvider != caps.trackerProvider { trackerProvider = caps.trackerProvider }
                if !trackerItems.isEmpty { trackerItems = [] }
            }

            syncWatchContext()
            syncLiveActivity()
        } catch {
            if profileEpoch == epoch { errorBanner = error.localizedDescription }
        }
    }

    private func detectCompletions(client: AipaBrokerClient, sessions fetched: [AgentSession], epoch: UUID) async {
        for session in fetched {
            guard profileEpoch == epoch else { return }
            let prev = previousStatuses[session.id]
            if prev == "running" && session.status.lowercased() == "idle" {
                var summary = "Tarea finalizada"
                if let tr = try? await client.getTranscript(sessionId: session.id, limit: 4, offset: 0),
                   let lastBot = tr.messages.last(where: { !$0.isUser && !$0.content.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }) {
                    summary = MarkdownSpeech.summarizeForSpeech(lastBot.content, maxChars: 180)
                }
                guard profileEpoch == epoch else { return }
                if openTranscriptSessionId != session.id {
                    completionBanner = "\(session.title): \(summary)"
                    completionSessionId = session.id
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
        let epoch = profileEpoch
        do {
            let res = try await client.getTranscript(sessionId: sessionId, limit: limit, offset: 0)
            guard profileEpoch == epoch else { return }
            if transcript != res.messages { transcript = res.messages }
            if transcriptTotalCount != res.totalCount { transcriptTotalCount = res.totalCount }
            if transcriptHasMore != res.hasMore { transcriptHasMore = res.hasMore }
            if transcriptLiveRunning != res.isLiveRunning { transcriptLiveRunning = res.isLiveRunning }
            if transcriptCurrentAction != res.currentAction { transcriptCurrentAction = res.currentAction }
        } catch {
            if profileEpoch == epoch && !preserveError { errorBanner = error.localizedDescription }
        }
    }

    public func loadOlderTranscript(sessionId: String) async {
        guard let client = activeClient else { return }
        let epoch = profileEpoch
        do {
            let res = try await client.getTranscript(sessionId: sessionId, limit: 25, offset: transcript.count)
            guard profileEpoch == epoch else { return }
            let existing = Set(transcript.map(\.id))
            let older = res.messages.filter { !existing.contains($0.id) }
            if !older.isEmpty {
                transcript = older + transcript
                transcriptHasMore = res.hasMore
                transcriptTotalCount = res.totalCount
            }
        } catch {
            if profileEpoch == epoch { errorBanner = error.localizedDescription }
        }
    }

    public func sendMessage(to sessionId: String, text: String, model: String? = nil) async {
        guard let client = activeClient else { return }
        let epoch = profileEpoch
        isBusy = true
        defer { if profileEpoch == epoch { isBusy = false } }
        do {
            try await client.sendMessage(sessionId: sessionId, message: text, model: model)
            guard profileEpoch == epoch else { return }
            hapticTrigger += 1
            await loadTranscript(sessionId: sessionId)
            guard profileEpoch == epoch else { return }
            await refreshAll()
        } catch {
            if profileEpoch == epoch { errorBanner = error.localizedDescription }
        }
    }

    public func stopSession(_ sessionId: String) async {
        guard let client = activeClient else { return }
        let epoch = profileEpoch
        isBusy = true
        defer { if profileEpoch == epoch { isBusy = false } }
        do {
            try await client.stopSession(sessionId: sessionId)
            guard profileEpoch == epoch else { return }
            await refreshAll()
        } catch {
            if profileEpoch == epoch { errorBanner = error.localizedDescription }
        }
    }

    public func respondToInteraction(
        sessionId: String,
        interaction: PendingInteraction,
        approved: Bool,
        denyReason: String? = nil
    ) async {
        guard let client = activeClient, let profile = activeProfile else { return }
        let epoch = profileEpoch
        isBusy = true
        defer { if profileEpoch == epoch { isBusy = false } }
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
            guard profileEpoch == epoch else { return }
            try await client.respondInteraction(
                sessionId: sessionId,
                interactionId: interaction.id,
                approved: approved,
                denyReason: denyReason,
                proof: proof
            )
            guard profileEpoch == epoch else { return }
            hapticTrigger += 1
            showNotice(approved ? "Accion aprobada" : "Accion rechazada")
            await refreshAll()
        } catch {
            if profileEpoch == epoch { errorBanner = error.localizedDescription }
        }
    }

    public func dispatchTrackerItem(
        _ itemId: String,
        sessionId: String? = nil,
        action: TrackerDispatchAction? = nil
    ) async {
        guard let client = activeClient else { return }
        let epoch = profileEpoch
        isBusy = true
        defer { if profileEpoch == epoch { isBusy = false } }
        do {
            try await client.dispatchTrackerItem(
                itemId: itemId, sessionId: sessionId ?? selectedSession?.id, action: action
            )
            guard profileEpoch == epoch else { return }
            hapticTrigger += 1
            showNotice("Tarea \(itemId) despachada")
            await refreshAll()
        } catch {
            if profileEpoch == epoch { errorBanner = error.localizedDescription }
        }
    }

    public func transitionTrackerItem(_ itemId: String, status: String) async {
        guard let client = activeClient else { return }
        let epoch = profileEpoch
        isBusy = true
        defer { if profileEpoch == epoch { isBusy = false } }
        do {
            _ = try await client.transitionTrackerItem(itemId: itemId, status: status)
            guard profileEpoch == epoch else { return }
            hapticTrigger += 1
            showNotice("Tarea \(itemId) -> \(status)")
            await refreshAll()
        } catch {
            if profileEpoch == epoch { errorBanner = error.localizedDescription }
        }
    }

    public func saveVerifiedProfile(
        _ profile: SavedProfile,
        token: String,
        pairingCode: String?
    ) async throws -> OnboardingPairResponse {
        let epoch = profileEpoch
        try validateProfileSeparation(profile, token: token)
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
        guard profileEpoch == epoch else { throw CancellationError() }
        try validateProfileSeparation(profile, token: token)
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
        syncWatchContext()
        startLiveSync()
        return pairResp
    }

    private func validateProfileSeparation(_ candidate: SavedProfile, token: String) throws {
        func normalizedURL(_ raw: String) throws -> String {
            guard var components = URLComponents(string: raw.trimmingCharacters(in: .whitespacesAndNewlines)),
                  let scheme = components.scheme?.lowercased(),
                  let host = components.host?.lowercased() else {
                throw ProfileSeparationError.invalidURL
            }
            components.scheme = scheme
            components.host = host
            if (scheme == "https" && components.port == 443) || (scheme == "http" && components.port == 80) {
                components.port = nil
            }
            guard let url = components.url else { throw ProfileSeparationError.invalidURL }
            return url.absoluteString.replacingOccurrences(of: "/+$", with: "", options: .regularExpression)
        }
        let candidateURL = try normalizedURL(candidate.brokerUrl)
        for existing in profiles {
            guard let existingToken = keychain.loadToken(for: existing.id) else {
                throw ProfileSeparationError.unavailableCredential
            }
            let sameURL = try normalizedURL(existing.brokerUrl) == candidateURL
            let sameToken = existingToken == token
            if existing.id == candidate.id {
                guard sameURL, sameToken, existing.profile == candidate.profile else {
                    throw ProfileSeparationError.changedIdentity
                }
            } else if sameURL || sameToken {
                throw ProfileSeparationError.duplicateConnection
            }
        }
    }

    public func selectProfile(_ profileId: String) {
        guard profiles.contains(where: { $0.id == profileId }) else { return }
        activeProfileId = profileId
        defaults.set(profileId, forKey: Self.activeProfileKey)
        cachedClient = nil
        clearSessionState()
        syncWatchContext()
        startLiveSync()
    }

    public func removeProfile(_ profileId: String) {
        profiles.removeAll { $0.id == profileId }
        keychain.deleteProfileSecrets(for: profileId)
        if activeProfileId == profileId {
            activeProfileId = profiles.first?.id
            cachedClient = nil
            clearSessionState()
            syncWatchContext()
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
        guard let profile = activeProfile else { return }
        quickPrompts = next
        if let data = try? JSONEncoder().encode(next) {
            defaults.set(data, forKey: "\(Self.quickPromptsKey).\(profile.id)")
        }
    }

    private func loadProfileQuickPrompts() {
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

    private func clearSessionState() {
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
        loadProfileQuickPrompts()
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
