import AipaCore
import SwiftUI

struct HomeGalaxyView: View {
    @Bindable var store: AppStore
    var recorder: AudioRecorderService
    let onOpenApprovals: () -> Void

    @State private var draftMessage = ""
    @State private var showTranscript = false
    @State private var transcriptTarget: AgentSession?

    private var palette: AipaPalette { store.palette }

    private var orbColor: Color {
        if recorder.isRecording { return palette.listening }
        if !store.pendingApprovals.isEmpty { return palette.waiting }
        if store.hasActiveAgents { return palette.working }
        if store.errorBanner != nil { return palette.error }
        return palette.ringIdle
    }

    private var orbStateLabel: String {
        if recorder.isRecording { return "Escuchando..." }
        if recorder.isTranscribing { return "Transcribiendo..." }
        if !store.pendingApprovals.isEmpty { return "Accion requerida (\(store.pendingApprovals.count))" }
        if store.hasActiveAgents { return "Agentes trabajando" }
        return "Listo"
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 18) {
                    if let pendingCount = store.pendingApprovals.count as Int?, pendingCount > 0 {
                        Button(action: onOpenApprovals) {
                            HStack(spacing: 10) {
                                Image(systemName: "shield.lefthalf.filled")
                                    .foregroundStyle(palette.waiting)
                                Text("\(pendingCount) aprobacion(es) pendiente(s)")
                                    .font(.subheadline.weight(.semibold))
                                    .foregroundStyle(palette.textPrimary)
                                Spacer()
                                Image(systemName: "chevron.right")
                                    .foregroundStyle(palette.textSecondary)
                            }
                            .aipaCard(palette: palette)
                        }
                        .buttonStyle(.plain)
                    }

                    if let completion = store.completionBanner {
                        HStack(alignment: .top, spacing: 10) {
                            Image(systemName: "checkmark.seal.fill")
                                .foregroundStyle(palette.speaking)
                            Text(completion)
                                .font(.footnote)
                                .foregroundStyle(palette.textPrimary)
                                .lineLimit(3)
                            Spacer()
                            Button {
                                store.completionBanner = nil
                            } label: {
                                Image(systemName: "xmark")
                                    .font(.caption.bold())
                                    .foregroundStyle(palette.textSecondary)
                            }
                            .accessibilityLabel("Descartar resumen")
                        }
                        .aipaCard(palette: palette)
                    }

                    galaxyOrbCard

                    if let anchor = store.anchorSession {
                        Button {
                            transcriptTarget = anchor
                            showTranscript = true
                        } label: {
                            HStack(spacing: 12) {
                                VStack(alignment: .leading, spacing: 3) {
                                    HStack(spacing: 6) {
                                        Image(systemName: "anchor.circle.fill")
                                            .foregroundStyle(palette.accentPrimary)
                                        Text(anchor.title)
                                            .font(.subheadline.weight(.semibold))
                                            .foregroundStyle(palette.textPrimary)
                                            .lineLimit(1)
                                    }
                                    Text(anchor.preview ?? anchor.workspaceName)
                                        .font(.caption)
                                        .foregroundStyle(palette.textSecondary)
                                        .lineLimit(1)
                                }
                                Spacer()
                                SessionStatusBadge(
                                    status: anchor.status,
                                    hasPending: !anchor.pendingInteractions.isEmpty,
                                    palette: palette
                                )
                            }
                            .aipaCard(palette: palette)
                        }
                        .buttonStyle(.plain)
                    }

                    quickComposer
                }
                .padding(16)
            }
            .refreshable {
                await store.refreshAll()
            }
            .background(palette.background)
            .navigationTitle(store.assistantName)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button {
                        Task { await store.refreshAll() }
                    } label: {
                        Image(systemName: "arrow.clockwise")
                    }
                    .accessibilityLabel("Actualizar estado")
                }
            }
            .navigationDestination(isPresented: $showTranscript) {
                if let target = transcriptTarget {
                    TranscriptView(store: store, recorder: recorder, session: target)
                }
            }
        }
    }

    private var galaxyOrbCard: some View {
        let shouldAnimate = store.isSceneActive && (store.hasActiveAgents || recorder.isRecording)
        return VStack(spacing: 14) {
            TimelineView(.animation(minimumInterval: 1.0 / 30.0, paused: !shouldAnimate)) { timeline in
                let t = timeline.date.timeIntervalSinceReferenceDate
                Canvas { context, size in
                    let center = CGPoint(x: size.width / 2, y: size.height / 2)
                    let baseRadius = min(size.width, size.height) * 0.24
                    let pulse = shouldAnimate ? sin(t * 2.4) * 6 : 0

                    // Orbit rings
                    for ring in [1.45, 1.85] {
                        let r = baseRadius * ring
                        let rect = CGRect(x: center.x - r, y: center.y - r, width: r * 2, height: r * 2)
                        context.stroke(
                            Path(ellipseIn: rect),
                            with: .color(palette.border.opacity(0.65)),
                            lineWidth: 1
                        )
                    }

                    // Active session satellites
                    let sats = Array(store.primarySessions.prefix(6))
                    for (index, sat) in sats.enumerated() {
                        let orbitR = baseRadius * (index % 2 == 0 ? 1.45 : 1.85)
                        let speed = shouldAnimate ? 0.35 : 0.0
                        let angle = (Double(index) / max(Double(sats.count), 1)) * 2 * .pi + t * speed
                        let pt = CGPoint(x: center.x + cos(angle) * orbitR, y: center.y + sin(angle) * orbitR)
                        let dotColor = sat.isWaiting ? palette.waiting : (sat.isRunning ? palette.working : palette.speaking)
                        let dotRect = CGRect(x: pt.x - 6, y: pt.y - 6, width: 12, height: 12)
                        context.fill(Path(ellipseIn: dotRect), with: .color(dotColor))
                    }

                    // Glow halo
                    let glowR = baseRadius + 16 + pulse
                    let glowRect = CGRect(x: center.x - glowR, y: center.y - glowR, width: glowR * 2, height: glowR * 2)
                    context.fill(Path(ellipseIn: glowRect), with: .color(orbColor.opacity(0.20)))

                    // Core planet
                    let coreR = baseRadius + pulse * 0.35
                    let coreRect = CGRect(x: center.x - coreR, y: center.y - coreR, width: coreR * 2, height: coreR * 2)
                    context.fill(
                        Path(ellipseIn: coreRect),
                        with: .radialGradient(
                            Gradient(colors: [orbColor.opacity(0.95), orbColor.opacity(0.45)]),
                            center: center,
                            startRadius: 4,
                            endRadius: coreR
                        )
                    )
                    context.stroke(Path(ellipseIn: coreRect), with: .color(orbColor), lineWidth: 2)
                }
                .frame(height: 230)
            }
            .overlay {
                Button {
                    Task { await toggleVoiceCapture() }
                } label: {
                    Image(systemName: recorder.isRecording ? "stop.fill" : "mic.fill")
                        .font(.system(size: 28, weight: .semibold))
                        .foregroundStyle(.white)
                        .frame(width: 84, height: 84)
                }
                .accessibilityLabel(recorder.isRecording ? "Detener y enviar nota de voz" : "Grabar nota de voz")
            }

            Text(orbStateLabel)
                .font(.headline)
                .foregroundStyle(palette.textPrimary)

            if let activeProfile = store.activeProfile {
                Text("\(activeProfile.profile.displayLabel) · \(activeProfile.agentProvider.capitalized)")
                    .font(.caption)
                    .foregroundStyle(palette.textSecondary)
            }
        }
        .frame(maxWidth: .infinity)
        .aipaCard(palette: palette)
    }

    private var quickComposer: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Mensaje rapido al ancla")
                .font(.caption.weight(.semibold))
                .foregroundStyle(palette.textSecondary)
            HStack(spacing: 8) {
                TextField("Escribe una instruccion...", text: $draftMessage, axis: .vertical)
                    .lineLimit(1...4)
                    .padding(12)
                    .background(palette.elevated, in: .rect(cornerRadius: 12))
                    .foregroundStyle(palette.textPrimary)

                Button {
                    Task { await sendQuickMessage() }
                } label: {
                    Image(systemName: "arrow.up.circle.fill")
                        .font(.system(size: 32))
                        .foregroundStyle(draftMessage.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? palette.textSecondary : palette.accentPrimary)
                }
                .frame(width: 44, height: 44)
                .disabled(draftMessage.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || store.anchorSession == nil || store.isBusy)
                .accessibilityLabel("Enviar mensaje rapido")
            }
        }
        .aipaCard(palette: palette)
    }

    private func sendQuickMessage() async {
        guard let anchor = store.anchorSession else { return }
        let text = draftMessage.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        draftMessage = ""
        await store.sendMessage(to: anchor.id, text: text)
    }

    private func toggleVoiceCapture() async {
        guard let client = store.activeClient, let anchor = store.anchorSession else { return }
        let epoch = store.profileEpoch
        if recorder.isRecording {
            guard let url = recorder.stopRecordingURL() else { return }
            defer { try? FileManager.default.removeItem(at: url) }
            recorder.isTranscribing = true
            defer { recorder.isTranscribing = false }
            do {
                let res = try await client.transcribeAudio(fileURL: url)
                guard store.profileEpoch == epoch else { return }
                let text = res.text.trimmingCharacters(in: .whitespacesAndNewlines)
                guard !text.isEmpty else { return }
                if store.reviewVoiceBeforeSend {
                    draftMessage = text
                } else {
                    await store.sendMessage(to: anchor.id, text: text)
                }
            } catch {
                if store.profileEpoch == epoch { store.errorBanner = error.localizedDescription }
            }
        } else {
            _ = await recorder.startRecording()
        }
    }
}
