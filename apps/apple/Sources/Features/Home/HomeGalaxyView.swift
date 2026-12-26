import AipaCore
import SwiftUI

struct HomeGalaxyView: View {
    @Bindable var store: AppStore
    var recorder: AudioRecorderService
    let onOpenApprovals: () -> Void

    @State private var draftMessage = ""
    @FocusState private var isDraftFocused: Bool
    @State private var showTranscript = false
    @State private var transcriptTarget: AgentSession?
    @State private var completionExpanded = false
    @State private var showQuickModule: NativeExtensionModule?

    private var palette: AipaPalette { store.palette }

    private var remoteShortcutModule: NativeExtensionModule? {
        guard store.activeProfile?.profile.isEnterpriseSafe != true, store.activeClient != nil else {
            return nil
        }
        return ExtensionRegistry.modules.first { $0.id == "media-remote" }
    }

    private var orderedSatellites: [AgentSession] {
        let candidates = store.primarySessions.filter { $0.id != store.anchorSession?.id }
        let sorted = candidates.sorted { lhs, rhs in
            if lhs.isWaiting != rhs.isWaiting { return lhs.isWaiting }
            if lhs.isRunning != rhs.isRunning { return lhs.isRunning }
            return lhs.updatedAt > rhs.updatedAt
        }
        return Array(sorted.prefix(6))
    }

    private var activeOrRecentSessions: [AgentSession] {
        let anchorId = store.anchorSession?.id
        let others = store.primarySessions.filter { $0.id != anchorId }
        let sorted = others.sorted { lhs, rhs in
            if lhs.isWaiting != rhs.isWaiting { return lhs.isWaiting }
            if lhs.isRunning != rhs.isRunning { return lhs.isRunning }
            return lhs.updatedAt > rhs.updatedAt
        }
        let runningOrWaiting = sorted.filter { $0.isRunning || $0.isWaiting }
        if !runningOrWaiting.isEmpty {
            return Array(runningOrWaiting.prefix(5))
        }
        return Array(sorted.prefix(3))
    }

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
            ZStack {
                ambientBackdrop
                    .ignoresSafeArea()

                ScrollView {
                    VStack(spacing: 16) {
                        if !store.pendingApprovals.isEmpty {
                            approvalPill(count: store.pendingApprovals.count)
                                .padding(.horizontal, 16)
                        }

                        if let completion = store.completionBanner {
                            completionPill(text: completion)
                                .padding(.horizontal, 16)
                        }

                        galaxyOrbStage

                        if let anchor = store.anchorSession {
                            anchorBar(anchor)
                                .padding(.horizontal, 20)
                        }

                        if !activeOrRecentSessions.isEmpty {
                            activeConversationsSection
                                .padding(.horizontal, 20)
                        }
                    }
                    .padding(.top, 8)
                    .padding(.bottom, 24)
                }
                .scrollIndicators(.hidden)
                .refreshable {
                    await store.refreshAll()
                }
            }
            .safeAreaInset(edge: .bottom) {
                floatingComposer
                    .padding(.horizontal, 16)
                    .padding(.top, 8)
                    .padding(.bottom, 10)
            }
            .navigationTitle(store.assistantName)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    profileSwitcherMenu
                }
                if let remote = remoteShortcutModule {
                    ToolbarItem(placement: .topBarTrailing) {
                        Button {
                            showQuickModule = remote
                        } label: {
                            Image(systemName: "appletvremote.gen4")
                                .foregroundStyle(palette.textSecondary)
                        }
                        .accessibilityLabel(remote.title)
                    }
                    if #available(iOS 26.0, *) {
                        ToolbarSpacer(.fixed, placement: .topBarTrailing)
                    }
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button {
                        Task { await store.refreshAll() }
                    } label: {
                        Image(systemName: "arrow.clockwise")
                            .foregroundStyle(palette.textSecondary)
                    }
                    .accessibilityLabel("Actualizar estado")
                }
            }
            .sheet(item: $showQuickModule) { module in
                if let client = store.activeClient {
                    NavigationStack {
                        module.destination(client, palette)
                            .navigationTitle(module.title)
                            .navigationBarTitleDisplayMode(.inline)
                            .toolbar {
                                ToolbarItem(placement: .topBarTrailing) {
                                    Button("Cerrar") {
                                        showQuickModule = nil
                                    }
                                }
                            }
                    }
                }
            }
            .navigationDestination(isPresented: $showTranscript) {
                if let target = transcriptTarget {
                    TranscriptView(store: store, recorder: recorder, session: target)
                }
            }
            .onChange(of: store.pendingVoiceTrigger) { _, triggered in
                guard triggered else { return }
                store.pendingVoiceTrigger = false
                if !recorder.isRecording {
                    Task { _ = await recorder.startRecording() }
                }
            }
        }
    }

    private var profileSwitcherMenu: some View {
        Menu {
            if !store.profiles.isEmpty {
                Section("Perfiles") {
                    ForEach(store.profiles) { profile in
                        Button {
                            if profile.id != store.activeProfile?.id {
                                store.selectProfile(profile.id)
                            }
                        } label: {
                            if profile.id == store.activeProfile?.id {
                                Label(
                                    "\(profile.assistantName) (\(profile.profile.shortLabel))",
                                    systemImage: "checkmark"
                                )
                            } else {
                                Text("\(profile.assistantName) (\(profile.profile.shortLabel))")
                            }
                        }
                    }
                }
                Divider()
            }
            Button {
                store.showOnboarding = true
            } label: {
                Label("Anadir perfil", systemImage: "plus.circle")
            }
            Button {
                store.selectedTab = .settings
            } label: {
                Label("Gestionar perfiles", systemImage: "gearshape")
            }
        } label: {
            Image(
                systemName: store.activeProfile?.profile.isEnterpriseSafe == true
                    ? "building.2"
                    : "person.circle"
            )
            .foregroundStyle(
                store.activeProfile?.profile.isEnterpriseSafe == true
                    ? palette.accentPrimary
                    : palette.textSecondary
            )
        }
        .accessibilityLabel("Cambiar perfil")
    }

    private var ambientBackdrop: some View {
        GeometryReader { proxy in
            ZStack {
                Image(store.themeId.wallpaperAssetName)
                    .resizable()
                    .scaledToFill()
                    .frame(width: proxy.size.width, height: proxy.size.height)
                    .clipped()

                LinearGradient(
                    colors: [
                        palette.background.opacity(0.62),
                        palette.background.opacity(0.32),
                        palette.background.opacity(0.76),
                    ],
                    startPoint: .top,
                    endPoint: .bottom
                )

                RadialGradient(
                    colors: [
                        orbColor.opacity(0.24),
                        orbColor.opacity(0.06),
                        .clear,
                    ],
                    center: UnitPoint(x: 0.5, y: 0.36),
                    startRadius: 24,
                    endRadius: max(proxy.size.width, proxy.size.height) * 0.45
                )
                .animation(.easeInOut(duration: 0.5), value: orbColor)
            }
        }
        .ignoresSafeArea()
    }

    private func approvalPill(count: Int) -> some View {
        Button(action: onOpenApprovals) {
            HStack(spacing: 10) {
                Image(systemName: "shield.lefthalf.filled")
                    .foregroundStyle(palette.waiting)
                Text("\(count) aprobacion(es) pendiente(s)")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(palette.textPrimary)
                Spacer()
                Image(systemName: "chevron.right")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(palette.textSecondary)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 12)
            .background(palette.waiting.opacity(0.14), in: Capsule())
        }
        .buttonStyle(.plain)
    }

    private func completionPill(text: String) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .top, spacing: 10) {
                Button {
                    withAnimation(.easeInOut(duration: 0.2)) {
                        completionExpanded.toggle()
                    }
                } label: {
                    HStack(alignment: .top, spacing: 10) {
                        Image(systemName: "checkmark.seal.fill")
                            .foregroundStyle(palette.speaking)
                        Text(text)
                            .font(.subheadline)
                            .foregroundStyle(palette.textPrimary)
                            .multilineTextAlignment(.leading)
                            .lineLimit(completionExpanded ? nil : 2)
                            .frame(maxWidth: .infinity, alignment: .leading)
                        Image(systemName: completionExpanded ? "chevron.up" : "chevron.down")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(palette.textSecondary)
                    }
                }
                .buttonStyle(.plain)

                Button {
                    store.completionBanner = nil
                    store.completionSessionId = nil
                    completionExpanded = false
                } label: {
                    Image(systemName: "xmark")
                        .font(.caption.bold())
                        .foregroundStyle(palette.textSecondary)
                        .frame(width: 28, height: 28)
                }
                .accessibilityLabel("Descartar resumen")
            }

            if completionExpanded, let sid = store.completionSessionId,
               let target = store.sessions.first(where: { $0.id == sid }) {
                Button {
                    transcriptTarget = target
                    showTranscript = true
                    store.completionBanner = nil
                    store.completionSessionId = nil
                    completionExpanded = false
                } label: {
                    Label("Abrir conversacion", systemImage: "arrow.right.circle.fill")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.black)
                        .padding(.horizontal, 12)
                        .padding(.vertical, 7)
                        .background(palette.speaking, in: Capsule())
                }
                .buttonStyle(.plain)
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
        .background(palette.card.opacity(0.84), in: .rect(cornerRadius: 20))
    }

    private var galaxyOrbStage: some View {
        let shouldAnimate = store.isSceneActive && (store.hasActiveAgents || recorder.isRecording)
        return VStack(spacing: 12) {
            TimelineView(.animation(minimumInterval: 1.0 / 30.0, paused: !shouldAnimate)) { timeline in
                let t = timeline.date.timeIntervalSinceReferenceDate
                Canvas { context, size in
                    let center = CGPoint(x: size.width / 2, y: size.height / 2)
                    let baseRadius = min(size.width, size.height) * 0.21
                    let pulse = shouldAnimate ? sin(t * 2.2) * 7 : 0

                    // Soft atmospheric orbit rings (no boxed container)
                    for (idx, ring) in [1.42, 1.86, 2.28].enumerated() {
                        let r = baseRadius * ring
                        let rect = CGRect(x: center.x - r, y: center.y - r, width: r * 2, height: r * 2)
                        let opacity = [0.28, 0.16, 0.08][idx]
                        context.stroke(
                            Path(ellipseIn: rect),
                            with: .color(orbColor.opacity(opacity)),
                            lineWidth: 1
                        )
                    }

                    // Active session satellites with glowing amber/orange halos for working agents
                    let sats = orderedSatellites
                    for (index, sat) in sats.enumerated() {
                        let isActive = sat.isRunning || sat.isWaiting
                        let orbitR = baseRadius * (isActive ? 1.42 : (index % 2 == 0 ? 1.86 : 2.12))
                        let speed = shouldAnimate ? (isActive ? 0.36 : 0.14) : 0.0
                        let angle = (Double(index) / max(Double(sats.count), 1)) * 2 * .pi + t * speed - (.pi / 3)
                        let pt = CGPoint(x: center.x + cos(angle) * orbitR, y: center.y + sin(angle) * orbitR)
                        let dotColor = sat.isWaiting ? palette.waiting : (sat.isRunning ? palette.working : palette.speaking)

                        let haloPulse = isActive && shouldAnimate ? sin(t * 4.0 + Double(index)) * 3.5 : 0
                        let haloSize: CGFloat = (isActive ? 30 : 20) + CGFloat(haloPulse)
                        let haloRect = CGRect(x: pt.x - haloSize / 2, y: pt.y - haloSize / 2, width: haloSize, height: haloSize)
                        context.fill(Path(ellipseIn: haloRect), with: .color(dotColor.opacity(isActive ? 0.34 : 0.18)))

                        let dotRadius: CGFloat = isActive ? 7.0 : 4.5
                        let dotRect = CGRect(x: pt.x - dotRadius, y: pt.y - dotRadius, width: dotRadius * 2, height: dotRadius * 2)
                        context.fill(Path(ellipseIn: dotRect), with: .color(dotColor))

                        if isActive {
                            let coreHighlight = CGRect(x: pt.x - 2.5, y: pt.y - 2.5, width: 5, height: 5)
                            context.fill(Path(ellipseIn: coreHighlight), with: .color(.white.opacity(0.65)))
                        }
                    }

                    // Wide ambient aura
                    let auraR = baseRadius + 46 + pulse
                    let auraRect = CGRect(x: center.x - auraR, y: center.y - auraR, width: auraR * 2, height: auraR * 2)
                    context.fill(
                        Path(ellipseIn: auraRect),
                        with: .radialGradient(
                            Gradient(colors: [orbColor.opacity(0.32), orbColor.opacity(0.08), .clear]),
                            center: center,
                            startRadius: baseRadius * 0.5,
                            endRadius: auraR
                        )
                    )

                    // Core glowing orb
                    let coreR = baseRadius + pulse * 0.35
                    let coreRect = CGRect(x: center.x - coreR, y: center.y - coreR, width: coreR * 2, height: coreR * 2)
                    context.fill(
                        Path(ellipseIn: coreRect),
                        with: .radialGradient(
                            Gradient(colors: [orbColor.opacity(0.95), orbColor.opacity(0.55), orbColor.opacity(0.22)]),
                            center: CGPoint(x: center.x - coreR * 0.18, y: center.y - coreR * 0.22),
                            startRadius: 2,
                            endRadius: coreR * 1.15
                        )
                    )
                    context.stroke(Path(ellipseIn: coreRect), with: .color(orbColor.opacity(0.75)), lineWidth: 1.5)
                }
                .frame(maxWidth: .infinity)
                .frame(height: activeOrRecentSessions.isEmpty ? 300 : 244)
            }
            .overlay {
                Button {
                    Task { await toggleVoiceCapture() }
                } label: {
                    Image(systemName: recorder.isRecording ? "stop.fill" : "mic.fill")
                        .font(.system(size: 30, weight: .semibold))
                        .foregroundStyle(.white)
                        .frame(width: 96, height: 96)
                }
                .accessibilityLabel(recorder.isRecording ? "Detener y enviar nota de voz" : "Grabar nota de voz")
            }

            VStack(spacing: 10) {
                HStack(spacing: 8) {
                    Text(orbStateLabel)
                        .font(.title3.weight(.semibold))
                        .foregroundStyle(palette.textPrimary)
                    if recorder.isRecording, let startedAt = recorder.recordingStartedAt {
                        Text(startedAt, style: .timer)
                            .font(.subheadline.monospacedDigit().weight(.semibold))
                            .foregroundStyle(palette.listening)
                    }
                }

                if recorder.isRecording {
                    recordingControlsRow
                        .transition(.move(edge: .top).combined(with: .opacity))
                } else if recorder.isTranscribing {
                    HStack(spacing: 8) {
                        ProgressView()
                            .tint(palette.accentPrimary)
                        Text(recorder.transcriptionProgress ?? "Procesando audio...")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(palette.textSecondary)
                    }
                    .padding(.horizontal, 14)
                    .padding(.vertical, 8)
                    .background(palette.card.opacity(0.65), in: Capsule())
                } else if let savedURL = recorder.lastSavedRecordingURL {
                    Button {
                        Task { await retrySavedVoice(url: savedURL) }
                    } label: {
                        Label("Reintentar audio guardado", systemImage: "arrow.clockwise.circle.fill")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(.black)
                            .padding(.horizontal, 14)
                            .padding(.vertical, 8)
                            .background(palette.accentWarm, in: Capsule())
                    }
                    .buttonStyle(.plain)
                } else if let activeProfile = store.activeProfile {
                    HStack(spacing: 8) {
                        Text("\(activeProfile.profile.displayLabel) · \(activeProfile.agentProvider.capitalized)")
                            .font(.caption)
                            .foregroundStyle(palette.textSecondary)
                        if store.hasActiveAgents {
                            let running = store.sessions.filter(\.isRunning).count
                            if running > 0 {
                                Text("\(running) activo(s)")
                                    .font(.caption2.weight(.semibold))
                                    .foregroundStyle(palette.working)
                                    .padding(.horizontal, 7)
                                    .padding(.vertical, 2)
                                    .background(palette.working.opacity(0.14), in: Capsule())
                            }
                        }
                    }
                }
            }
            .animation(.easeInOut(duration: 0.2), value: recorder.isRecording)
        }
        .frame(maxWidth: .infinity)
    }

    private var recordingControlsRow: some View {
        HStack(spacing: 10) {
            Button {
                recorder.cancelRecording()
            } label: {
                Label("Cancelar", systemImage: "xmark")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(palette.error)
                    .padding(.horizontal, 14)
                    .frame(minHeight: 40)
                    .background(palette.error.opacity(0.14), in: Capsule())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Cancelar grabacion de voz")

            Button {
                Task { await finishVoiceCapture(sendImmediately: false) }
            } label: {
                Label("Revisar", systemImage: "doc.text")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(palette.textPrimary)
                    .padding(.horizontal, 14)
                    .frame(minHeight: 40)
                    .background(palette.card.opacity(0.75), in: Capsule())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Transcribir para revisar antes de enviar")

            Button {
                Task { await finishVoiceCapture(sendImmediately: true) }
            } label: {
                Label("Enviar", systemImage: "arrow.up")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(.black)
                    .padding(.horizontal, 16)
                    .frame(minHeight: 40)
                    .background(palette.accentPrimary, in: Capsule())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Detener y enviar nota de voz")
        }
    }

    private func anchorBar(_ anchor: AgentSession) -> some View {
        Button {
            transcriptTarget = anchor
            showTranscript = true
        } label: {
            HStack(spacing: 12) {
                Image(systemName: "anchor.circle.fill")
                    .font(.title3)
                    .foregroundStyle(palette.accentPrimary)
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 6) {
                        Text(anchor.title)
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(palette.textPrimary)
                            .lineLimit(1)
                        Text("Ancla")
                            .font(.caption2.weight(.semibold))
                            .foregroundStyle(palette.accentPrimary)
                            .padding(.horizontal, 6)
                            .padding(.vertical, 1)
                            .background(palette.accentPrimary.opacity(0.14), in: Capsule())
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
            .padding(.horizontal, 16)
            .padding(.vertical, 12)
            .background(palette.card.opacity(0.68), in: .rect(cornerRadius: 20))
        }
        .buttonStyle(.plain)
    }

    private var activeConversationsSection: some View {
        let items = activeOrRecentSessions
        let runningCount = items.filter { $0.isRunning || $0.isWaiting }.count
        return VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 6) {
                Circle()
                    .fill(runningCount > 0 ? palette.working : palette.speaking)
                    .frame(width: 7, height: 7)
                Text(runningCount > 0 ? "En ejecucion (\(runningCount))" : "Recientes")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(palette.textSecondary)
                Spacer()
                Button("Ver todas") {
                    store.selectedTab = .sessions
                }
                .font(.caption.weight(.medium))
                .foregroundStyle(palette.accentPrimary)
            }
            .padding(.horizontal, 6)

            VStack(spacing: 8) {
                ForEach(items) { session in
                    compactSessionRow(session)
                }
            }
        }
    }

    private func compactSessionRow(_ session: AgentSession) -> some View {
        let dotColor = session.isWaiting ? palette.waiting : (session.isRunning ? palette.working : palette.speaking)
        return Button {
            transcriptTarget = session
            showTranscript = true
        } label: {
            HStack(spacing: 10) {
                Circle()
                    .fill(dotColor)
                    .frame(width: 9, height: 9)
                    .shadow(color: (session.isRunning || session.isWaiting) ? dotColor.opacity(0.65) : .clear, radius: 4)

                VStack(alignment: .leading, spacing: 2) {
                    Text(session.title)
                        .font(.subheadline.weight(.medium))
                        .foregroundStyle(palette.textPrimary)
                        .lineLimit(1)
                    Text(
                        session.isWaiting
                            ? "Esperando aprobacion"
                            : (session.isRunning ? "Trabajando · \(session.workspaceName)" : (session.preview ?? session.workspaceName))
                    )
                    .font(.caption2)
                    .foregroundStyle(session.isRunning ? palette.working : (session.isWaiting ? palette.waiting : palette.textSecondary))
                    .lineLimit(1)
                }

                Spacer()

                SessionStatusBadge(
                    status: session.status,
                    hasPending: !session.pendingInteractions.isEmpty,
                    palette: palette
                )
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 10)
            .background(palette.card.opacity(0.56), in: .rect(cornerRadius: 16))
        }
        .buttonStyle(.plain)
    }

    private var floatingComposer: some View {
        HStack(spacing: 8) {
            TextField("Mensaje al ancla...", text: $draftMessage, axis: .vertical)
                .lineLimit(1...4)
                .focused($isDraftFocused)
                .padding(.leading, 8)
                .padding(.vertical, 6)
                .foregroundStyle(palette.textPrimary)

            Button {
                Task { await sendQuickMessage() }
            } label: {
                Image(systemName: "arrow.up.circle.fill")
                    .font(.system(size: 32))
                    .foregroundStyle(
                        draftMessage.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                            ? palette.textSecondary.opacity(0.6)
                            : palette.accentPrimary
                    )
            }
            .frame(width: 44, height: 44)
            .disabled(draftMessage.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || store.anchorSession == nil || store.isBusy)
            .accessibilityLabel("Enviar mensaje rapido")
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 6)
        .background(.ultraThinMaterial, in: .rect(cornerRadius: 26))
        .background(palette.card.opacity(0.45), in: .rect(cornerRadius: 26))
    }

    private func sendQuickMessage() async {
        guard let anchor = store.anchorSession else { return }
        let text = draftMessage.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        draftMessage = ""
        isDraftFocused = false
        await store.sendMessage(to: anchor.id, text: text)
    }

    private func toggleVoiceCapture() async {
        if recorder.isRecording {
            await finishVoiceCapture(sendImmediately: !store.reviewVoiceBeforeSend)
        } else {
            _ = await recorder.startRecording()
        }
    }

    private func finishVoiceCapture(sendImmediately: Bool) async {
        guard let url = recorder.stopRecordingURL() else { return }
        await transcribeSavedVoice(url: url, sendImmediately: sendImmediately)
    }

    private func retrySavedVoice(url: URL) async {
        await transcribeSavedVoice(url: url, sendImmediately: !store.reviewVoiceBeforeSend)
    }

    private func transcribeSavedVoice(url: URL, sendImmediately: Bool) async {
        guard let client = store.activeClient, let anchor = store.anchorSession else { return }
        let epoch = store.profileEpoch
        recorder.setTranscribing(true, progress: "Preparando audio...")
        defer { recorder.setTranscribing(false) }
        do {
            let text = try await AudioTranscriptionHelper.transcribeLongAudio(
                fileURL: url,
                client: client,
                onProgress: { status in
                    recorder.setTranscribing(true, progress: status)
                }
            )
            guard store.profileEpoch == epoch else { return }
            recorder.deleteSavedRecording(url)
            guard !text.isEmpty else { return }
            if sendImmediately {
                await store.sendMessage(to: anchor.id, text: text)
            } else {
                draftMessage = draftMessage.isEmpty ? text : "\(draftMessage) \(text)"
            }
        } catch {
            if store.profileEpoch == epoch {
                store.errorBanner = "Audio guardado para reintentar: \(error.localizedDescription)"
            }
        }
    }
}
