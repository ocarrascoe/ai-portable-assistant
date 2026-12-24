import SwiftUI
import WatchKit

struct WatchApprovalSheet: View {
    @EnvironmentObject var sessionManager: WatchSessionManager
    let alert: WatchAlertInteraction
    let config: WatchBridgeConfig
    let connectionEpoch: UUID
    let theme: WatchTheme
    @ObservedObject var audioRecorder: WatchAudioRecorder
    let client: WatchBrokerClient
    let onResolved: (_ message: String, _ approved: Bool) -> Void
    let onDismiss: () -> Void

    @State private var busy = false
    @State private var localError: String?

    private var riskColor: Color {
        switch alert.item.riskLevel.lowercased() {
        case "high", "critical": return .red
        case "medium": return .orange
        default: return .green
        }
    }

    private var riskLabel: String {
        switch alert.item.riskLevel.lowercased() {
        case "high", "critical": return "Riesgo alto"
        case "medium": return "Riesgo medio"
        default: return "Riesgo bajo"
        }
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 6) {
                    Circle().fill(riskColor).frame(width: 8, height: 8)
                    Text(riskLabel)
                        .font(.caption2.bold())
                        .foregroundStyle(riskColor)
                    Spacer()
                    Button("Cerrar") { onDismiss() }
                        .font(.caption2)
                        .buttonStyle(.plain)
                        .foregroundStyle(.secondary)
                }

                Text(alert.sessionTitle)
                    .font(.caption2)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)

                Text(alert.item.title)
                    .font(.headline)
                    .lineLimit(2)

                Text(alert.shortSummary)
                    .font(.system(.caption2, design: .monospaced))
                    .foregroundStyle(theme.textPrimary)
                    .padding(6)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(theme.bgCard)
                    .clipShape(RoundedRectangle(cornerRadius: 8))

                if config.safeReadOnlyMode {
                    Label("Desactiva Solo lectura para responder", systemImage: "lock.shield")
                        .font(.caption2)
                        .foregroundStyle(.orange)
                }

                let allowGestureApprove = !alert.requiresPhoneReview && watchAllowsGestureApproval(
                    riskLevel: alert.item.riskLevel,
                    safeReadOnlyMode: config.safeReadOnlyMode,
                    hasCredentials: config.hasCredentials,
                    busy: busy
                )

                HStack(spacing: 6) {
                    Button {
                        Task { await submitDecision(approved: true) }
                    } label: {
                        Text("Aprobar")
                            .font(.caption.bold())
                            .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(.green)
                    .disabled(busy || config.safeReadOnlyMode || !config.hasCredentials || alert.requiresPhoneReview)
                    .watchPrimaryHandGesture(enabled: allowGestureApprove)

                    Button {
                        Task { await submitDecision(approved: false) }
                    } label: {
                        Text("Rechazar")
                            .font(.caption.bold())
                            .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(.red)
                    .disabled(busy || config.safeReadOnlyMode || !config.hasCredentials)
                }

                if !config.safeReadOnlyMode && config.hasCredentials {
                    Text(
                        alert.requiresPhoneReview
                            ? "Cambio extenso/edicion: revisa y aprueba desde iPhone"
                            : (allowGestureApprove ? "Doble toque para aprobar" : "Riesgo alto: confirma manualmente")
                    )
                    .font(.caption2)
                    .foregroundStyle(
                        (alert.requiresPhoneReview || !allowGestureApprove) ? theme.errorColor : theme.textSecondary
                    )
                }

                Button {
                    Task { await handleVoiceApprovalTap() }
                } label: {
                    HStack(spacing: 6) {
                        Image(systemName: audioRecorder.isRecording ? "stop.circle.fill" : "mic.fill")
                        Text(audioRecorder.isRecording ? "Aplicar voz" : "Responder con voz")
                            .font(.caption2.bold())
                    }
                    .frame(maxWidth: .infinity)
                }
                .buttonStyle(.bordered)
                .tint(audioRecorder.isRecording ? theme.errorColor : theme.accentPrimary)
                .disabled(busy || config.safeReadOnlyMode || !config.hasCredentials)

                if busy {
                    ProgressView("Enviando...")
                        .font(.caption2)
                }

                if let err = localError ?? audioRecorder.lastError {
                    Text(err)
                        .font(.caption2)
                        .foregroundStyle(.red)
                }
            }
            .padding(.horizontal, 4)
        }
        .background(WatchAmbientBackdrop(theme: theme))
    }

    private func submitDecision(approved: Bool, denyReason: String? = nil, followUpInstruction: String? = nil) async {
        guard sessionManager.connectionEpoch == connectionEpoch else { return }
        busy = true
        localError = nil
        defer { busy = false }
        do {
            try await client.respondToInteraction(
                config: config,
                sessionId: alert.sessionId,
                interaction: alert.item,
                approved: approved,
                denyReason: denyReason
            )
            guard sessionManager.connectionEpoch == connectionEpoch else { return }
            if let instruction = followUpInstruction, !instruction.isEmpty {
                try? await client.sendMessage(config: config, sessionId: alert.sessionId, message: instruction)
            }
            guard sessionManager.connectionEpoch == connectionEpoch else { return }
            WKInterfaceDevice.current().play(approved ? .success : .failure)
            let label = approved ? "Aprobado: \(alert.item.title)" : "Rechazado: \(alert.item.title)"
            onResolved(label, approved)
        } catch {
            localError = error.localizedDescription
        }
    }

    private func handleVoiceApprovalTap() async {
        guard sessionManager.connectionEpoch == connectionEpoch else { return }
        guard let audioURL = await audioRecorder.toggleRecording() else { return }
        defer { try? FileManager.default.removeItem(at: audioURL) }
        guard sessionManager.connectionEpoch == connectionEpoch else { return }
        busy = true
        localError = nil
        do {
            let transcript = try await client.transcribeAudioFile(config: config, fileURL: audioURL)
            guard sessionManager.connectionEpoch == connectionEpoch else { return }
            guard !transcript.isEmpty else {
                localError = "Audio sin voz clara"
                busy = false
                return
            }
            switch parseWatchVoiceApprovalDecision(transcript) {
            case .approve:
                if alert.requiresPhoneReview {
                    localError = "Cambio extenso: aprueba desde iPhone"
                } else {
                    await submitDecision(approved: true)
                }
            case .reject(let reason):
                await submitDecision(approved: false, denyReason: reason)
            case .customInstruction(let instruction):
                await submitDecision(approved: false, denyReason: instruction, followUpInstruction: instruction)
            }
        } catch {
            localError = error.localizedDescription
            busy = false
        }
    }
}
