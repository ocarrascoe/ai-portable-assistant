import SwiftUI
import WatchKit

struct WatchVoiceHomeView: View {
    let config: WatchBridgeConfig
    let sessions: [WatchAgentSession]
    let activeSession: WatchAgentSession?
    let pendingAlerts: [WatchAlertInteraction]
    let isLoading: Bool
    let isSendingVoice: Bool
    let statusBanner: String
    @ObservedObject var audioRecorder: WatchAudioRecorder
    let onSelectTarget: (String) -> Void
    let onToggleVoice: () -> Void
    let onSendText: (String) -> Void
    let onOpenAlert: (WatchAlertInteraction) -> Void
    let onOpenChat: (WatchAgentSession) -> Void
    let onRefresh: () -> Void

    @State private var dictationText = ""
    @State private var recordingSeconds = 0
    @State private var showTargetPicker = false

    private var theme: WatchTheme { config.theme }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 10) {
                    if let firstAlert = pendingAlerts.first {
                        Button {
                            onOpenAlert(firstAlert)
                        } label: {
                            HStack(spacing: 6) {
                                Image(systemName: "exclamationmark.triangle.fill")
                                    .foregroundStyle(theme.accentWarm)
                                Text("Permiso pendiente (\(pendingAlerts.count))")
                                    .font(.caption2.bold())
                                    .foregroundStyle(theme.textPrimary)
                                    .lineLimit(1)
                            }
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 6)
                            .padding(.horizontal, 8)
                            .background(theme.accentWarm.opacity(0.20), in: Capsule())
                            .overlay(Capsule().stroke(theme.accentWarm.opacity(0.38), lineWidth: 1))
                        }
                        .buttonStyle(.plain)
                    }

                    Button {
                        showTargetPicker = true
                    } label: {
                        HStack(spacing: 6) {
                            Circle()
                                .fill(statusColor)
                                .frame(width: 7, height: 7)
                            Text(activeSession?.title ?? config.activeSessionTitle)
                                .font(.caption.bold())
                                .foregroundStyle(theme.textPrimary)
                                .lineLimit(1)
                            Image(systemName: "chevron.down")
                                .font(.system(size: 9, weight: .semibold))
                                .foregroundStyle(theme.textSecondary)
                        }
                        .padding(.horizontal, 10)
                        .padding(.vertical, 5)
                        .background(theme.bgPill, in: Capsule())
                        .overlay(Capsule().stroke(theme.borderSubtle, lineWidth: 1))
                    }
                    .buttonStyle(.plain)
                    .disabled(sessions.isEmpty)

                    if !config.hasCredentials {
                        Text("Abre AIPA en tu iPhone para sincronizar.")
                            .font(.caption2)
                            .foregroundStyle(theme.textSecondary)
                            .multilineTextAlignment(.center)
                            .padding(.vertical, 6)
                    }

                    Button(action: onToggleVoice) {
                        VStack(spacing: 4) {
                            WatchAipaOrbView(state: currentOrbState, size: 74, theme: theme)
                            Text(micLabel)
                                .font(.caption2.bold())
                                .foregroundStyle(
                                    currentOrbState == .listening
                                        ? theme.listeningColor
                                        : theme.textPrimary
                                )
                        }
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 2)
                    }
                    .buttonStyle(.plain)
                    .disabled(isSendingVoice || activeSession?.isReadOnly == true)
                    .watchPrimaryHandGesture(enabled: !isSendingVoice && activeSession?.isReadOnly != true)
                    .accessibilityLabel(micLabel)

                    if !statusBanner.isEmpty {
                        Text(statusBanner)
                            .font(.caption2)
                            .foregroundStyle(theme.textSecondary)
                            .multilineTextAlignment(.center)
                            .lineLimit(2)
                    } else if let s = activeSession {
                        Text(s.isReadOnly ? "Solo lectura" : "\(s.provider) · \(s.status)")
                            .font(.caption2)
                            .foregroundStyle(theme.textSecondary)
                            .multilineTextAlignment(.center)
                            .lineLimit(1)
                    }

                    if let err = audioRecorder.lastError {
                        Text(err)
                            .font(.caption2)
                            .foregroundStyle(.red)
                            .multilineTextAlignment(.center)
                    }

                    HStack(spacing: 6) {
                        TextField("Dictar...", text: $dictationText)
                            .font(.caption2)
                            .onSubmit {
                                let trimmed = dictationText.trimmingCharacters(in: .whitespacesAndNewlines)
                                guard !trimmed.isEmpty else { return }
                                dictationText = ""
                                onSendText(trimmed)
                            }
                            .disabled(!canSend)

                        if let session = activeSession {
                            Button {
                                onOpenChat(session)
                            } label: {
                                Image(systemName: "bubble.left.and.bubble.right")
                                    .font(.caption)
                            }
                            .buttonStyle(.bordered)
                            .accessibilityLabel("Abrir sesion")
                        }
                    }
                }
                .padding(.horizontal, 6)
            }
            .scrollContentBackground(.hidden)
            .background(WatchAmbientBackdrop(theme: theme))
            .navigationTitle("AIPA")
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    WatchRefreshToolbarButton(theme: theme, isLoading: isLoading, action: onRefresh)
                }
            }
            .sheet(isPresented: $showTargetPicker) {
                NavigationStack {
                    List(sessions) { session in
                        Button {
                            onSelectTarget(session.id)
                            showTargetPicker = false
                        } label: {
                            HStack(spacing: 8) {
                                Circle()
                                    .fill(dotColor(for: session))
                                    .frame(width: 8, height: 8)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(session.title)
                                        .font(.caption.bold())
                                        .lineLimit(1)
                                    Text(session.workspace)
                                        .font(.caption2)
                                        .foregroundStyle(.secondary)
                                }
                                Spacer()
                                if session.id == activeSession?.id {
                                    Image(systemName: "checkmark")
                                        .foregroundStyle(theme.accentPrimary)
                                        .font(.caption2)
                                }
                            }
                        }
                        .listRowBackground(theme.bgCard)
                    }
                    .scrollContentBackground(.hidden)
                    .background(WatchAmbientBackdrop(theme: theme))
                    .navigationTitle("Destino")
                }
            }
            .task(id: audioRecorder.isRecording) {
                recordingSeconds = 0
                while audioRecorder.isRecording {
                    try? await Task.sleep(for: .seconds(1))
                    if audioRecorder.isRecording {
                        recordingSeconds += 1
                    }
                }
            }
        }
    }

    private var canSend: Bool {
        config.hasCredentials && !config.safeReadOnlyMode && !isSendingVoice && activeSession?.isReadOnly != true
    }

    private var currentOrbState: WatchOrbState {
        if audioRecorder.isRecording { return .listening }
        if isSendingVoice { return .thinking }
        if !config.hasCredentials { return .offline }
        if !pendingAlerts.isEmpty || activeSession?.isWaiting == true { return .waiting }
        if activeSession?.isRunning == true { return .working }
        return .idle
    }

    private var micLabel: String {
        if !config.hasCredentials { return "Toca para sincronizar" }
        if isSendingVoice { return "Enviando..." }
        if audioRecorder.isRecording {
            return String(format: "Toca de nuevo para enviar · %d:%02d", recordingSeconds / 60, recordingSeconds % 60)
        }
        return config.safeReadOnlyMode ? "Solo lectura" : "Toca a AIPA para hablar"
    }

    private var statusColor: Color {
        guard let session = activeSession else {
            return config.hasCredentials ? theme.speakingColor : theme.accentWarm
        }
        return dotColor(for: session)
    }

    private func dotColor(for session: WatchAgentSession) -> Color {
        if session.isWaiting { return theme.waitingColor }
        if session.isRunning { return theme.activeColor }
        if session.isError { return theme.errorColor }
        return theme.speakingColor
    }
}
