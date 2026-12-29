import SwiftUI
import WatchKit

struct WatchConversationsView: View {
    let config: WatchBridgeConfig
    let connectionEpoch: UUID
    let sessions: [WatchAgentSession]
    let selectedTargetId: String
    let client: WatchBrokerClient
    @ObservedObject var audioRecorder: WatchAudioRecorder
    let onPinTarget: (String) -> Void
    let onRefresh: () -> Void

    private var theme: WatchTheme { config.theme }

    var body: some View {
        NavigationStack {
            List {
                if sessions.isEmpty {
                    Text(config.hasCredentials ? "Sin sesiones activas" : "Abre AIPA en iPhone para sincronizar")
                        .font(.caption2)
                        .foregroundStyle(theme.textSecondary)
                        .listRowBackground(theme.bgCard)
                } else {
                    ForEach(sessions) { session in
                        NavigationLink {
                            WatchConversationDetailView(
                                session: session,
                                config: config,
                                connectionEpoch: connectionEpoch,
                                client: client,
                                audioRecorder: audioRecorder,
                                isPinned: session.id == selectedTargetId,
                                onPinTarget: { onPinTarget(session.id) },
                                onAfterSend: onRefresh
                            )
                        } label: {
                            HStack(spacing: 8) {
                                Circle()
                                    .fill(dotColor(for: session))
                                    .frame(width: 8, height: 8)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(session.title)
                                        .font(.caption.bold())
                                        .foregroundStyle(theme.textPrimary)
                                        .lineLimit(1)
                                    Text("\(session.provider) · \(session.workspace)")
                                        .font(.caption2)
                                        .foregroundStyle(theme.textSecondary)
                                        .lineLimit(1)
                                }
                            }
                        }
                        .listRowBackground(theme.bgCard)
                    }
                }
            }
            .scrollContentBackground(.hidden)
            .background(WatchAmbientBackdrop(theme: theme))
            .navigationTitle("Sesiones")
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    WatchRefreshToolbarButton(theme: theme, action: onRefresh)
                }
            }
        }
    }

    private func dotColor(for session: WatchAgentSession) -> Color {
        if session.isWaiting { return theme.waitingColor }
        if session.isRunning { return theme.activeColor }
        if session.isError { return theme.errorColor }
        return theme.speakingColor
    }
}

struct WatchConversationDetailView: View {
    @EnvironmentObject var sessionManager: WatchSessionManager
    let session: WatchAgentSession
    let config: WatchBridgeConfig
    let connectionEpoch: UUID
    let client: WatchBrokerClient
    @ObservedObject var audioRecorder: WatchAudioRecorder
    let isPinned: Bool
    let onPinTarget: () -> Void
    let onAfterSend: () -> Void

    @State private var messages: [WatchTranscriptMessage] = []
    @State private var isLoading = true
    @State private var isSending = false
    @State private var feedback = ""
    @State private var replyText = ""

    private var theme: WatchTheme { config.theme }

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                VStack(alignment: .leading, spacing: 8) {
                    HStack(spacing: 6) {
                        Text(session.workspace)
                            .font(.caption2)
                            .foregroundStyle(theme.textSecondary)
                            .lineLimit(1)
                        Spacer()
                        Button {
                            onPinTarget()
                            WKInterfaceDevice.current().play(.click)
                            feedback = "Fijado en Inicio"
                        } label: {
                            Image(systemName: isPinned ? "pin.fill" : "pin")
                                .font(.caption2)
                                .foregroundStyle(isPinned ? theme.accentPrimary : theme.textSecondary)
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("Fijar como destino de voz")
                    }

                    if isLoading && messages.isEmpty {
                        ProgressView("Cargando sesion...")
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 12)
                    } else if messages.isEmpty {
                        Text("Sin mensajes recientes.")
                            .font(.caption2)
                            .foregroundStyle(theme.textSecondary)
                            .padding(.vertical, 8)
                    } else {
                        ForEach(messages) { msg in
                            HStack {
                                if msg.isUser { Spacer(minLength: 16) }
                                Text(msg.content)
                                    .font(.caption2)
                                    .foregroundStyle(msg.isUser ? theme.badgeTextColor : theme.textPrimary)
                                    .padding(.horizontal, 8)
                                    .padding(.vertical, 6)
                                    .background(
                                        msg.isUser ? theme.accentPrimary : theme.bgCard,
                                        in: RoundedRectangle(cornerRadius: 10, style: .continuous)
                                    )
                                    .lineLimit(6)
                                if !msg.isUser { Spacer(minLength: 16) }
                            }
                            .id(msg.id)
                        }
                    }

                    if session.isRunning && !session.isReadOnly {
                        HStack(spacing: 6) {
                            ProgressView()
                                .scaleEffect(0.75)
                            Text("Trabajando...")
                                .font(.caption2)
                                .foregroundStyle(theme.activeColor)
                                .lineLimit(1)
                            Spacer()
                            Button("Parar") {
                                Task { await stopRun() }
                            }
                            .font(.caption2.bold())
                            .buttonStyle(.bordered)
                            .tint(theme.errorColor)
                        }
                        .padding(.top, 2)
                    }

                    Divider()

                    if session.isReadOnly {
                        Text("Solo lectura")
                            .font(.caption2)
                            .foregroundStyle(theme.textSecondary)
                    } else {
                        HStack(spacing: 6) {
                            Button {
                                Task { await handleVoiceReply() }
                            } label: {
                                Image(systemName: audioRecorder.isRecording ? "paperplane.fill" : "mic.fill")
                                    .font(.caption.bold())
                                    .frame(width: 36, height: 34)
                            }
                            .buttonStyle(.borderedProminent)
                            .tint(audioRecorder.isRecording ? theme.errorColor : theme.accentPrimary)
                            .disabled(config.safeReadOnlyMode || isSending)

                            TextField("Responder...", text: $replyText)
                                .font(.caption2)
                                .onSubmit {
                                    Task { await sendReply() }
                                }
                                .disabled(config.safeReadOnlyMode || isSending)
                        }
                    }

                    if !feedback.isEmpty {
                        Text(feedback)
                            .font(.caption2)
                            .foregroundStyle(theme.textSecondary)
                    }
                }
                .padding(.horizontal, 4)
            }
            .background(WatchAmbientBackdrop(theme: theme))
            .onChange(of: messages.count) { _, _ in
                if let last = messages.last {
                    withAnimation { proxy.scrollTo(last.id, anchor: .bottom) }
                }
            }
        }
        .navigationTitle(session.title)
        .task(id: session.id) {
            await loadTranscript()
        }
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                WatchRefreshToolbarButton(theme: theme, isLoading: isLoading) {
                    Task { await loadTranscript() }
                }
            }
        }
    }

    private func loadTranscript() async {
        guard sessionManager.connectionEpoch == connectionEpoch else { return }
        isLoading = true
        defer { isLoading = false }
        do {
            let payload = try await client.fetchTranscript(config: config, sessionId: session.id, limit: 8)
            guard sessionManager.connectionEpoch == connectionEpoch else { return }
            messages = payload.messages.suffix(8).map { $0 }
        } catch {
            feedback = error.localizedDescription
        }
    }

    private func stopRun() async {
        guard !session.isReadOnly else { return }
        guard sessionManager.connectionEpoch == connectionEpoch else { return }
        do {
            try await client.stopSession(config: config, sessionId: session.id)
            guard sessionManager.connectionEpoch == connectionEpoch else { return }
            WKInterfaceDevice.current().play(.click)
            feedback = "Detenido"
            await loadTranscript()
            guard sessionManager.connectionEpoch == connectionEpoch else { return }
            onAfterSend()
        } catch {
            feedback = error.localizedDescription
        }
    }

    private func sendReply() async {
        guard !session.isReadOnly else { return }
        guard sessionManager.connectionEpoch == connectionEpoch else { return }
        let trimmed = replyText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        isSending = true
        defer { isSending = false }
        do {
            try await client.sendMessage(config: config, sessionId: session.id, message: trimmed)
            guard sessionManager.connectionEpoch == connectionEpoch else { return }
            replyText = ""
            WKInterfaceDevice.current().play(.success)
            feedback = "Enviado"
            await loadTranscript()
            guard sessionManager.connectionEpoch == connectionEpoch else { return }
            onAfterSend()
        } catch {
            feedback = error.localizedDescription
        }
    }

    private func handleVoiceReply() async {
        guard !session.isReadOnly else { return }
        guard sessionManager.connectionEpoch == connectionEpoch else { return }
        guard !config.safeReadOnlyMode else {
            feedback = WatchBrokerError.readOnlyLocked.localizedDescription
            return
        }
        if !audioRecorder.isRecording {
            WKInterfaceDevice.current().play(.start)
            await audioRecorder.startRecording()
            return
        }
        guard let url = audioRecorder.stopRecording() else { return }
        defer { try? FileManager.default.removeItem(at: url) }
        isSending = true
        feedback = "Enviando voz..."
        defer { isSending = false }
        do {
            let text = try await client.transcribeAudioFile(config: config, fileURL: url)
            guard sessionManager.connectionEpoch == connectionEpoch else { return }
            guard !text.isEmpty else {
                feedback = "Audio sin voz clara"
                return
            }
            try await client.sendMessage(config: config, sessionId: session.id, message: text)
            guard sessionManager.connectionEpoch == connectionEpoch else { return }
            WKInterfaceDevice.current().play(.success)
            feedback = "Voz enviada"
            await loadTranscript()
            guard sessionManager.connectionEpoch == connectionEpoch else { return }
            onAfterSend()
        } catch {
            WKInterfaceDevice.current().play(.failure)
            feedback = error.localizedDescription
        }
    }
}
