import AipaCore
import Foundation
import LocalAuthentication
import Observation

public struct UnattendedSend: Sendable {
    public let sessionId: String
    public let text: String
    let epoch: UUID
}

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

public struct ActiveTaskDispatch: Sendable, Equatable {
    public let itemId: String
    public let sessionId: String
    public let sessionTitle: String
    public let dispatchedAt: Date
}

@Observable
@MainActor
public final class AppStore {
    public var profiles: [SavedProfile] = []
    public var activeProfileId: String?
    public var themeId: AipaThemeId = .bosque
    public var themePreference: AipaThemePreference = .auto
    public var language: AppLanguage = AppLanguage.resolveDefault()
    public var autoWeatherSummary: String?
    public var ttsEnabled: Bool = false
    public var reviewVoiceBeforeSend: Bool = false
    public var pendingUnattendedSend: UnattendedSend?
    /// Text of a message that was not sent, handed back to the visible composer.
    public var returnedDraft: String?
    public var homeShortcutModuleId: String = "media-remote"
    public var quickPrompts: [QuickPromptChip] = QuickPromptChip.defaults

    public var capabilities: CapabilitiesResponse?
    public var sessions: [AgentSession] = []
    public var workspaces: [WorkspaceEntry] = []
    public var trackerProvider: String = "none"
    public var trackerItems: [TrackerItem] = []
    public var activeTaskDispatches: [String: ActiveTaskDispatch] = [:]
    public var unreadNotificationsCount: Int = 0
    public var unreadSessions = UnreadSessionTracker()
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

    @ObservationIgnored let defaults = UserDefaults.standard
    @ObservationIgnored let keychain = KeychainStore()
    @ObservationIgnored private let signer: ApprovalSigner
    @ObservationIgnored private var sseTask: Task<Void, Never>?
    @ObservationIgnored private var pollingTask: Task<Void, Never>?
    @ObservationIgnored var previousStatuses: [String: String] = [:]
    @ObservationIgnored private var cachedClient: (profileId: String, url: String, token: String, client: AipaBrokerClient)?
    @ObservationIgnored var watchBridge = PhoneWatchSessionBridge.shared
    @ObservationIgnored private var lastMetadataRefreshAt: Date?
    public var profileEpoch = UUID()

    static let profilesKey = "aipa_native_profiles_v1"
    static let activeProfileKey = "aipa_native_active_profile_v1"
    static let themeKey = "aipa_native_theme_v1"
    static let themePreferenceKey = "aipa_native_theme_pref_v1"
    static let languageKey = "aipa_native_language_v1"
    static let ttsKey = "aipa_native_tts_v1"
    static let reviewVoiceKey = "aipa_native_review_voice_v1"
    static let homeShortcutKey = "aipa_native_home_shortcut_v1"
    static let unreadSessionsKey = "aipa_native_unread_sessions_v1"
    static let quickPromptsKey = "aipa_native_quick_prompts_v1"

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
        sessions.filter { !$0.isSubagent && !$0.archived && !$0.isAutomation }
            .sorted { lhs, rhs in
                if lhs.id == activeProfile?.anchorSessionId { return true }
                if rhs.id == activeProfile?.anchorSessionId { return false }
                if lhs.pinned != rhs.pinned { return lhs.pinned && !rhs.pinned }
                return lhs.updatedAt > rhs.updatedAt
            }
    }

    /// Returns only the latest run for each automation (grouped by `automationName`).
    public var automationSessions: [(name: String, latest: AgentSession, runCount: Int)] {
        let candidates = sessions.filter { !$0.isSubagent && !$0.archived && $0.isAutomation }
        let grouped = Dictionary(grouping: candidates) {
            ($0.automationName ?? "automation").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        }
        return grouped.compactMap { (_, runs) -> (name: String, latest: AgentSession, runCount: Int)? in
            let sorted = runs.sorted { lhs, rhs in
                if lhs.isWaiting != rhs.isWaiting { return lhs.isWaiting }
                if lhs.isRunning != rhs.isRunning { return lhs.isRunning }
                return lhs.updatedAt > rhs.updatedAt
            }
            guard let latest = sorted.first else { return nil }
            return (name: latest.automationName ?? "automation", latest: latest, runCount: runs.count)
        }
        .sorted { $0.latest.updatedAt > $1.latest.updatedAt }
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
        if let rawLang = defaults.string(forKey: Self.languageKey),
           let parsedLang = AppLanguage(rawValue: rawLang) {
            language = parsedLang
        } else {
            language = AppLanguage.resolveDefault()
        }
        ttsEnabled = defaults.bool(forKey: Self.ttsKey)
        reviewVoiceBeforeSend = defaults.bool(forKey: Self.reviewVoiceKey)
        homeShortcutModuleId = defaults.string(forKey: Self.homeShortcutKey) ?? "media-remote"
        loadProfileUnreadSessions()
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
        if raw.hasPrefix("aipa://transfer") {
            Task {
                do {
                    try await importDeviceTransferURI(raw)
                } catch {
                    errorBanner = error.localizedDescription
                }
            }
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
    public func refreshAll(forceMetadata: Bool = false) async {
        guard let client = activeClient, !isRefreshing else { return }
        let epoch = profileEpoch
        isRefreshing = true
        defer { if profileEpoch == epoch { isRefreshing = false } }

        let shouldFetchMetadata = forceMetadata
            || capabilities == nil
            || lastMetadataRefreshAt.map { Date().timeIntervalSince($0) > 60 } != false

        do {
            async let sessionsReq = client.listSessions()
            async let notifReq = try? client.notificationHistory(limit: 30)

            let fetchedSessions: [AgentSession]
            let notifResp: NotificationHistoryResponse?
            if shouldFetchMetadata {
                async let capsReq = client.capabilities()
                async let wsReq = try? client.listWorkspaces()
                let (caps, s, n, w) = try await (capsReq, sessionsReq, notifReq, wsReq)
                guard profileEpoch == epoch else { return }
                if capabilities != caps { capabilities = caps }
                if let w, workspaces != w { workspaces = w }
                fetchedSessions = s
                notifResp = n
                lastMetadataRefreshAt = Date()
            } else {
                let (s, n) = try await (sessionsReq, notifReq)
                guard profileEpoch == epoch else { return }
                fetchedSessions = s
                notifResp = n
            }

            let visibleIds = Set(fetchedSessions.filter { !$0.isSubagent && !$0.archived }.map(\.id))
            if unreadSessions.prune(keeping: visibleIds) {
                persistUnreadSessions()
            }

            if let notifResp {
                if unreadNotificationsCount != notifResp.unreadCount {
                    unreadNotificationsCount = notifResp.unreadCount
                }
                if notificationHistory != notifResp.items {
                    notificationHistory = notifResp.items
                }
                for entry in notifResp.items where !entry.read && !entry.conversationId.isEmpty && visibleIds.contains(entry.conversationId) {
                    if entry.conversationId == openTranscriptSessionId {
                        markSessionRead(entry.conversationId, forceBrokerSync: true)
                    } else {
                        markSessionUnread(entry.conversationId)
                    }
                }
                if completionBanner == nil,
                   let latestUnread = notifResp.items.first(where: {
                       !$0.read && !$0.conversationId.isEmpty && visibleIds.contains($0.conversationId) && $0.conversationId != openTranscriptSessionId
                   }) {
                    completionBanner = "\(latestUnread.title): \(latestUnread.summary)"
                    completionSessionId = latestUnread.conversationId
                }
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

            if let caps = capabilities {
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
            }

            syncWatchContext()
            syncLiveActivity()
            syncAppIconBadge()
        } catch {
            if profileEpoch == epoch { errorBanner = error.localizedDescription }
        }
    }

    /// Lightweight delta refresh for session state only (skips metadata, trackers, and transcript).
    public func refreshSessionsOnly() async {
        guard let client = activeClient else { return }
        let epoch = profileEpoch
        guard let fetchedSessions = try? await client.listSessions() else { return }
        guard profileEpoch == epoch else { return }
        await detectCompletions(client: client, sessions: fetchedSessions, epoch: epoch)
        guard profileEpoch == epoch else { return }
        if sessions != fetchedSessions {
            sessions = fetchedSessions
        }
        syncLiveActivity()
        syncAppIconBadge()
    }

    /// Lightweight delta refresh for tracker items only.
    public func refreshTrackersOnly() async {
        guard let client = activeClient else { return }
        let epoch = profileEpoch
        guard let trackerResp = try? await client.listTrackerItems() else { return }
        guard profileEpoch == epoch else { return }
        if trackerProvider != trackerResp.provider { trackerProvider = trackerResp.provider }
        if trackerItems != trackerResp.items { trackerItems = trackerResp.items }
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
                    markSessionUnread(session.id)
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
        var targetId = sessionId
        do {
            if sessionId == anchorSession?.id {
                do {
                    let routed = try await client.routeMessage(
                        message: text,
                        anchorSessionId: sessionId,
                        model: model
                    )
                    guard profileEpoch == epoch else { return }
                    targetId = routed.targetSessionId
                    if routed.routed {
                        showNotice("Redirigido a \(routed.targetTitle)")
                    }
                } catch {
                    try await client.sendMessage(sessionId: sessionId, message: text, model: model)
                }
            } else {
                try await client.sendMessage(sessionId: sessionId, message: text, model: model)
            }
            guard profileEpoch == epoch else { return }
            hapticTrigger += 1
            await loadTranscript(sessionId: targetId)
            guard profileEpoch == epoch else { return }
            await refreshSessionsOnly()
        } catch AipaError.httpError(statusCode: 409, _) {
            if profileEpoch == epoch {
                pendingUnattendedSend = UnattendedSend(sessionId: targetId, text: text, epoch: epoch)
            }
        } catch {
            if profileEpoch == epoch { errorBanner = error.localizedDescription }
        }
    }

    /// Resend to a chat that runs tools without asking, after device owner authentication.
    public func confirmUnattendedSend(_ pending: UnattendedSend) async {
        guard let client = activeClient, profileEpoch == pending.epoch else { return }
        do {
            try await LAContext().evaluatePolicy(
                .deviceOwnerAuthentication,
                localizedReason: language.tr("Enviar a un chat sin aprobaciones", "Send to a chat without approvals")
            )
        } catch {
            returnedDraft = pending.text
            return
        }
        guard profileEpoch == pending.epoch else { return }
        isBusy = true
        defer { if profileEpoch == pending.epoch { isBusy = false } }
        do {
            try await client.sendMessage(sessionId: pending.sessionId, message: pending.text, confirmUnattended: true)
            guard profileEpoch == pending.epoch else { return }
            hapticTrigger += 1
            await loadTranscript(sessionId: pending.sessionId)
            guard profileEpoch == pending.epoch else { return }
            await refreshSessionsOnly()
        } catch {
            if profileEpoch == pending.epoch {
                returnedDraft = pending.text
                errorBanner = error.localizedDescription
            }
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
            await refreshSessionsOnly()
        } catch {
            if profileEpoch == epoch { errorBanner = error.localizedDescription }
        }
    }

    public func respondToInteraction(
        sessionId: String,
        interaction: PendingInteraction,
        approved: Bool,
        denyReason: String? = nil,
        responses: [QuestionResponseItem]? = nil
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
                proof: proof,
                responses: responses
            )
            guard profileEpoch == epoch else { return }
            hapticTrigger += 1
            showNotice(approved ? "Accion aprobada" : "Accion rechazada")
            await refreshAll()
        } catch {
            if profileEpoch == epoch { errorBanner = error.localizedDescription }
        }
    }

    public func activeDispatch(for item: TrackerItem) -> ActiveTaskDispatch? {
        guard let dispatch = activeTaskDispatches[item.id] else { return nil }
        if let session = sessions.first(where: { $0.id == dispatch.sessionId }),
           !session.isRunning,
           !session.isWaiting,
           Date().timeIntervalSince(dispatch.dispatchedAt) > 20 {
            return nil
        }
        return dispatch
    }

    func resolveSessionForTaskKey(_ itemKey: String) -> AgentSession? {
        let prefix = itemKey.split(separator: "-").first.map { String($0).lowercased() } ?? ""
        guard prefix.count >= 3 else { return nil }
        return sessions
            .filter { !$0.archived && !$0.isSubagent }
            .filter {
                $0.workspaceName.lowercased().contains(prefix) || $0.title.lowercased().contains(prefix)
            }
            .sorted { lhs, rhs in
                if lhs.pinned != rhs.pinned { return lhs.pinned && !rhs.pinned }
                return lhs.updatedAt > rhs.updatedAt
            }
            .first
    }

    public func dispatchTrackerItemWithNotes(
        _ itemId: String,
        sessionId: String,
        text: String
    ) async {
        guard let client = activeClient else { return }
        let epoch = profileEpoch
        let itemKey = trackerItems.first(where: { $0.id == itemId })?.key ?? itemId
        let targetTitle = sessions.first(where: { $0.id == sessionId })?.title ?? "chat activo"

        activeTaskDispatches[itemId] = ActiveTaskDispatch(
            itemId: itemId,
            sessionId: sessionId,
            sessionTitle: targetTitle,
            dispatchedAt: Date()
        )
        showNotice("Enviando \(itemKey) a \(targetTitle)...")
        isBusy = true
        defer { if profileEpoch == epoch { isBusy = false } }
        do {
            try await client.sendMessage(sessionId: sessionId, message: text)
            guard profileEpoch == epoch else { return }
            hapticTrigger += 1
            _ = try? await client.transitionTrackerItem(itemId: itemId, status: "In Progress")
            showNotice("Trabajando \(itemKey) en \(targetTitle)")
            await refreshTrackersOnly()
            await refreshSessionsOnly()
        } catch {
            if profileEpoch == epoch {
                activeTaskDispatches.removeValue(forKey: itemId)
                errorBanner = error.localizedDescription
            }
        }
    }

    public func dispatchTrackerItem(
        _ itemId: String,
        sessionId: String? = nil,
        action: TrackerDispatchAction? = nil
    ) async {
        guard let client = activeClient else { return }
        let epoch = profileEpoch
        let targetId = sessionId ?? selectedSession?.id ?? anchorSession?.id
        let targetTitle = sessions.first(where: { $0.id == targetId })?.title
            ?? selectedSession?.title
            ?? anchorSession?.title
            ?? "chat activo"
        let itemKey = trackerItems.first(where: { $0.id == itemId })?.key ?? itemId

        if let targetId {
            activeTaskDispatches[itemId] = ActiveTaskDispatch(
                itemId: itemId,
                sessionId: targetId,
                sessionTitle: targetTitle,
                dispatchedAt: Date()
            )
        }
        showNotice("Enviando \(itemKey) a \(targetTitle)...")
        isBusy = true
        defer { if profileEpoch == epoch { isBusy = false } }
        do {
            try await client.dispatchTrackerItem(
                itemId: itemId, sessionId: targetId, action: action
            )
            guard profileEpoch == epoch else { return }
            hapticTrigger += 1
            if action == nil {
                _ = try? await client.transitionTrackerItem(itemId: itemId, status: "In Progress")
            }
            showNotice("Trabajando \(itemKey) en \(targetTitle)")
            await refreshTrackersOnly()
            await refreshSessionsOnly()
        } catch {
            if profileEpoch == epoch {
                activeTaskDispatches.removeValue(forKey: itemId)
                errorBanner = error.localizedDescription
            }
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
            await refreshTrackersOnly()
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

}

public enum RootTab: String, CaseIterable, Identifiable {
    case home
    case sessions
    case projects
    case modules
    case settings

    public var id: String { rawValue }
}
