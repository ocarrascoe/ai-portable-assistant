import SwiftUI
import WatchKit

enum WatchHomeTab: Hashable {
    case voice
    case sessions
    case trackers
}

struct WatchContentView: View {
    @EnvironmentObject var sessionManager: WatchSessionManager
    @StateObject private var audioRecorder = WatchAudioRecorder()
    @StateObject private var speechCoordinator = WatchSpeechCoordinator()

    @State private var selectedTab: WatchHomeTab = .voice
    @State private var capabilities: WatchCapabilitiesResponse?
    @State private var sessions: [WatchAgentSession] = []
    @State private var pendingAlerts: [WatchAlertInteraction] = []
    @State private var activeApproval: WatchAlertInteraction?
    @State private var dismissedAlertIds: Set<String> = []
    @State private var trackerProvider = "none"
    @State private var trackerItems: [WatchTrackerItem] = []
    @State private var isLoading = false
    @State private var isSendingVoice = false
    @State private var statusBanner = ""
    @State private var selectedTargetId = ""
    @State private var activeSessionDetail: WatchAgentSession?
    @State private var followUpTask: Task<Void, Never>?

    private let client = WatchBrokerClient()

    private var activeTargetSession: WatchAgentSession? {
        if !selectedTargetId.isEmpty, let match = sessions.first(where: { $0.id == selectedTargetId }) {
            return match
        }
        if !sessionManager.config.activeSessionId.isEmpty,
           let synced = sessions.first(where: { $0.id == sessionManager.config.activeSessionId }) {
            return synced
        }
        return sessions.first
    }

    var body: some View {
        TabView(selection: $selectedTab) {
            WatchVoiceHomeView(
                config: sessionManager.config,
                sessions: sessions,
                activeSession: activeTargetSession,
                pendingAlerts: pendingAlerts,
                isLoading: isLoading,
                isSendingVoice: isSendingVoice,
                statusBanner: statusBanner,
                audioRecorder: audioRecorder,
                onSelectTarget: { id in
                    selectedTargetId = id
                    statusBanner = ""
                },
                onToggleVoice: { Task { await handleWatchAudioTap() } },
                onSendText: { text in Task { await sendDictatedText(text) } },
                onOpenAlert: { alert in activeApproval = alert },
                onOpenChat: { session in activeSessionDetail = session },
                onRefresh: { Task { await refreshAll() } }
            )
            .tag(WatchHomeTab.voice)

            WatchConversationsView(
                config: sessionManager.config,
                connectionEpoch: sessionManager.connectionEpoch,
                sessions: sessions,
                selectedTargetId: activeTargetSession?.id ?? "",
                client: client,
                audioRecorder: audioRecorder,
                onPinTarget: { id in
                    selectedTargetId = id
                    selectedTab = .voice
                },
                onRefresh: { Task { await refreshAll() } }
            )
            .tag(WatchHomeTab.sessions)

            WatchProjectsView(
                connectionEpoch: sessionManager.connectionEpoch,
                client: client,
                capabilities: capabilities,
                trackerProvider: trackerProvider,
                items: trackerItems,
                activeSessionId: activeTargetSession?.id,
                activeSessionReadOnly: activeTargetSession?.isReadOnly == true,
                isLoading: isLoading,
                onRefresh: { Task { await refreshAll() } },
                onDispatched: { msg in
                    statusBanner = msg
                    Task { await refreshAll() }
                }
            )
            .tag(WatchHomeTab.trackers)
        }
        .preferredColorScheme(.dark)
        .onDisappear {
            followUpTask?.cancel()
            followUpTask = nil
            speechCoordinator.stopSpeaking()
            if let url = audioRecorder.stopRecording() {
                try? FileManager.default.removeItem(at: url)
            }
        }
        .task { await refreshAll() }
        .onChange(of: sessionManager.config) { _, _ in
            Task { await refreshAll() }
        }
        .onChange(of: sessionManager.lastSyncNote) { _, note in
            if !note.isEmpty { statusBanner = note }
        }
        .onOpenURL { url in
            guard url.scheme == "aipawatch", url.host == "dictate" else { return }
            triggerImmediateDictation()
        }
        .onReceive(WatchLaunchTrigger.shared.$pendingDictationToken) { token in
            guard token != nil else { return }
            WatchLaunchTrigger.shared.consumeDictation()
            triggerImmediateDictation()
        }
        .sheet(item: $activeSessionDetail) { session in
            NavigationStack {
                WatchConversationDetailView(
                    session: session,
                    config: sessionManager.config,
                    connectionEpoch: sessionManager.connectionEpoch,
                    client: client,
                    audioRecorder: audioRecorder,
                    isPinned: session.id == activeTargetSession?.id,
                    onPinTarget: { selectedTargetId = session.id },
                    onAfterSend: { Task { await refreshAll() } }
                )
            }
        }
        .sheet(item: $activeApproval) { alert in
            WatchApprovalSheet(
                alert: alert,
                config: sessionManager.config,
                connectionEpoch: sessionManager.connectionEpoch,
                theme: sessionManager.config.theme,
                audioRecorder: audioRecorder,
                client: client,
                onResolved: { msg, _ in
                    dismissedAlertIds.insert(alert.id)
                    pendingAlerts.removeAll { $0.id == alert.id }
                    activeApproval = nil
                    statusBanner = msg
                    Task { await refreshAll() }
                },
                onDismiss: {
                    dismissedAlertIds.insert(alert.id)
                    activeApproval = nil
                }
            )
        }
    }

    private func refreshAll() async {
        let epoch = sessionManager.connectionEpoch
        let config = sessionManager.config
        guard config.hasCredentials else {
            sessionManager.requestSyncFromPhone()
            if !sessionManager.lastSyncNote.isEmpty {
                statusBanner = sessionManager.lastSyncNote
            }
            return
        }
        isLoading = true
        defer { isLoading = false }
        do {
            async let capsTask = client.fetchCapabilities(config: config)
            async let sessionsTask = client.fetchSessions(config: config)

            let fetchedCaps = try? await capsTask
            guard sessionManager.connectionEpoch == epoch else { return }
            capabilities = fetchedCaps
            let fetchedSessions = try await sessionsTask
            guard sessionManager.connectionEpoch == epoch else { return }
            sessions = fetchedSessions

            if fetchedCaps?.features.trackers == true {
                if let trackerResp = try? await client.fetchTrackerItems(config: config) {
                    guard sessionManager.connectionEpoch == epoch else { return }
                    trackerProvider = trackerResp.provider
                    trackerItems = trackerResp.items
                }
            } else {
                trackerProvider = fetchedCaps?.trackerProvider ?? "none"
                trackerItems = []
            }

            let alerts = client.collectPendingAlerts(from: fetchedSessions)
            pendingAlerts = alerts
            if activeApproval == nil, let firstNew = alerts.first(where: { !dismissedAlertIds.contains($0.id) }) {
                WKInterfaceDevice.current().play(.notification)
                activeApproval = firstNew
            }
            if statusBanner.hasPrefix("HTTP") { statusBanner = "" }
        } catch {
            if sessionManager.connectionEpoch == epoch { statusBanner = error.localizedDescription }
        }
    }

    private func sendDictatedText(_ text: String) async {
        guard activeTargetSession?.isReadOnly != true else {
            statusBanner = "Esta sesion es de solo lectura"
            return
        }
        let epoch = sessionManager.connectionEpoch
        let config = sessionManager.config
        guard let sessionId = activeTargetSession?.id ?? fallbackSessionId else {
            statusBanner = "Selecciona una sesion primero"
            return
        }
        isSendingVoice = true
        defer { isSendingVoice = false }
        do {
            try await client.sendMessage(config: config, sessionId: sessionId, message: text)
            guard sessionManager.connectionEpoch == epoch else { return }
            WKInterfaceDevice.current().play(.success)
            statusBanner = "Enviado a \(activeTargetSession?.title ?? "AIPA")"
            await refreshAll()
            guard sessionManager.connectionEpoch == epoch else { return }
            trackActiveRunUntilSettled(sessionId: sessionId)
        } catch {
            WKInterfaceDevice.current().play(.failure)
            statusBanner = error.localizedDescription
        }
    }

    private func handleWatchAudioTap() async {
        guard activeTargetSession?.isReadOnly != true else {
            statusBanner = "Esta sesion es de solo lectura"
            return
        }
        let epoch = sessionManager.connectionEpoch
        let config = sessionManager.config
        guard sessionManager.config.hasCredentials else {
            WKInterfaceDevice.current().play(.click)
            sessionManager.requestSyncFromPhone()
            statusBanner = sessionManager.lastSyncNote.isEmpty
                ? "Sincronizando con iPhone..."
                : sessionManager.lastSyncNote
            return
        }
        guard !sessionManager.config.safeReadOnlyMode else {
            statusBanner = WatchBrokerError.readOnlyLocked.localizedDescription
            return
        }
        if !audioRecorder.isRecording {
            speechCoordinator.stopSpeaking()
            WKInterfaceDevice.current().play(.start)
            await audioRecorder.startRecording()
            if sessionManager.connectionEpoch != epoch, let url = audioRecorder.stopRecording() {
                try? FileManager.default.removeItem(at: url)
            }
            return
        }
        guard let url = audioRecorder.stopRecording() else { return }
        defer { try? FileManager.default.removeItem(at: url) }
        guard let sessionId = activeTargetSession?.id ?? fallbackSessionId else {
            statusBanner = "Selecciona una sesion primero"
            return
        }
        isSendingVoice = true
        statusBanner = "Transcribiendo..."
        defer { isSendingVoice = false }
        do {
            let text = try await client.transcribeAudioFile(config: config, fileURL: url)
            guard sessionManager.connectionEpoch == epoch else { return }
            guard !text.isEmpty else {
                statusBanner = "Audio sin voz clara"
                return
            }
            try await client.sendMessage(config: config, sessionId: sessionId, message: text)
            guard sessionManager.connectionEpoch == epoch else { return }
            WKInterfaceDevice.current().play(.success)
            statusBanner = "Enviado: \(String(text.prefix(40)))"
            await refreshAll()
            guard sessionManager.connectionEpoch == epoch else { return }
            trackActiveRunUntilSettled(sessionId: sessionId)
        } catch {
            WKInterfaceDevice.current().play(.failure)
            statusBanner = error.localizedDescription
        }
    }

    private func triggerImmediateDictation() {
        selectedTab = .voice
        activeApproval = nil
        activeSessionDetail = nil
        guard sessionManager.config.hasCredentials else {
            WKInterfaceDevice.current().play(.click)
            sessionManager.requestSyncFromPhone()
            statusBanner = WatchBrokerError.missingCredentials.localizedDescription
            return
        }
        guard !sessionManager.config.safeReadOnlyMode else {
            WKInterfaceDevice.current().play(.failure)
            statusBanner = WatchBrokerError.readOnlyLocked.localizedDescription
            return
        }
        guard !audioRecorder.isRecording else { return }
        speechCoordinator.stopSpeaking()
        WKInterfaceDevice.current().play(.start)
        let epoch = sessionManager.connectionEpoch
        Task {
            await audioRecorder.startRecording()
            if sessionManager.connectionEpoch != epoch, let url = audioRecorder.stopRecording() {
                try? FileManager.default.removeItem(at: url)
            }
        }
    }

    private func trackActiveRunUntilSettled(sessionId: String) {
        followUpTask?.cancel()
        let epoch = sessionManager.connectionEpoch
        let config = sessionManager.config
        followUpTask = Task {
            let initialLastAssistant = try? await client
                .fetchTranscript(config: config, sessionId: sessionId, limit: 4)
                .messages
                .last(where: { !$0.isUser })?.content
            var sawRunning = false

            for _ in 0..<30 {
                try? await Task.sleep(for: .seconds(3))
                if Task.isCancelled || sessionManager.connectionEpoch != epoch { return }
                guard let fetched = try? await client.fetchSessions(config: config) else { continue }
                guard sessionManager.connectionEpoch == epoch else { return }
                sessions = fetched

                guard let target = fetched.first(where: { $0.id == sessionId }) else { continue }
                if target.isWaiting {
                    let alerts = client.collectPendingAlerts(from: fetched)
                    pendingAlerts = alerts
                    if activeApproval == nil, let first = alerts.first(where: { !dismissedAlertIds.contains($0.id) }) {
                        WKInterfaceDevice.current().play(.notification)
                        activeApproval = first
                        if sessionManager.config.autoSpeakReplies {
                            speechCoordinator.speak("Permiso pendiente en \(target.title)")
                        }
                    }
                    return
                }
                if target.isRunning {
                    sawRunning = true
                    continue
                }
                let payload = try? await client.fetchTranscript(
                    config: config,
                    sessionId: sessionId,
                    limit: 4
                )
                guard sessionManager.connectionEpoch == epoch else { return }
                let latestReply = payload?.messages.last(where: { !$0.isUser })?.content ?? ""
                let hasNewReply = !latestReply.isEmpty && latestReply != initialLastAssistant
                if sawRunning || hasNewReply {
                    WKInterfaceDevice.current().play(.notification)
                    if !latestReply.isEmpty {
                        statusBanner = watchSanitizeSpeechText(latestReply, maxChars: 96)
                        if sessionManager.config.autoSpeakReplies {
                            speechCoordinator.speak(latestReply)
                        }
                    }
                    return
                }
            }
        }
    }

    private var fallbackSessionId: String? {
        sessionManager.config.activeSessionId.isEmpty ? nil : sessionManager.config.activeSessionId
    }
}
