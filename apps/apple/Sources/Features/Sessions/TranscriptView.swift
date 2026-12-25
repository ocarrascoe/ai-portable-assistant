import AipaCore
import AVFoundation
import PhotosUI
import SwiftUI
import UniformTypeIdentifiers
#if canImport(UIKit)
import UIKit
#endif

struct PendingAttachment: Identifiable, Sendable {
    let id = UUID()
    let filename: String
    let mimeType: String
    let data: Data
    let iconName: String
}

private struct PickedVideoFile: Transferable, Sendable {
    let url: URL

    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(contentType: .movie) { movie in
            SentTransferredFile(movie.url)
        } importing: { received in
            let ext = received.file.pathExtension.isEmpty ? "mp4" : received.file.pathExtension
            let dest = FileManager.default.temporaryDirectory
                .appendingPathComponent("aipa-picked-\(UUID().uuidString).\(ext)")
            if FileManager.default.fileExists(atPath: dest.path) {
                try FileManager.default.removeItem(at: dest)
            }
            try FileManager.default.copyItem(at: received.file, to: dest)
            return Self(url: dest)
        }
    }
}

struct TranscriptView: View {
    @Bindable var store: AppStore
    var recorder: AudioRecorderService
    let session: AgentSession

    @State private var draft = ""
    @FocusState private var isComposerFocused: Bool
    @State private var selectedModel: String = ""
    @State private var pendingAttachments: [PendingAttachment] = []
    @State private var selectedPhotoItems: [PhotosPickerItem] = []
    @State private var showPhotoPicker = false
    @State private var showAttachSheet = false
    @State private var showCamera = false
    @State private var showFileImporter = false
    @State private var showQuickPromptEditor = false
    @State private var isUploading = false
    @State private var isImportingMedia = false
    @State private var uploadStatusText: String?
    @State private var displayedEpoch: UUID?
    @State private var showJumpToBottom = false

    private var palette: AipaPalette { store.palette }

    private var liveSession: AgentSession {
        store.sessions.first(where: { $0.id == session.id }) ?? session
    }

    var body: some View {
        VStack(spacing: 0) {
            if !liveSession.pendingInteractions.isEmpty {
                ScrollView(.horizontal) {
                    HStack(spacing: 10) {
                        ForEach(liveSession.pendingInteractions) { interaction in
                            VStack(alignment: .leading, spacing: 6) {
                                Text(interaction.title)
                                    .font(.caption.bold())
                                    .foregroundStyle(palette.waiting)
                                    .lineLimit(1)
                                HStack(spacing: 8) {
                                    Button("Rechazar") {
                                        Task { await store.respondToInteraction(sessionId: session.id, interaction: interaction, approved: false) }
                                    }
                                    .buttonStyle(.bordered)
                                    .controlSize(.small)
                                    Button("Aprobar") {
                                        Task { await store.respondToInteraction(sessionId: session.id, interaction: interaction, approved: true) }
                                    }
                                    .buttonStyle(.borderedProminent)
                                    .tint(palette.accentPrimary)
                                    .foregroundStyle(.black)
                                    .controlSize(.small)
                                }
                            }
                            .padding(10)
                            .background(palette.card, in: .rect(cornerRadius: 12))
                            .overlay(RoundedRectangle(cornerRadius: 12).stroke(palette.waiting.opacity(0.6), lineWidth: 1))
                        }
                    }
                    .padding(.horizontal, 12)
                    .padding(.vertical, 8)
                }
                .scrollIndicators(.hidden)
                .background(palette.background)
            }

            ScrollViewReader { proxy in
                ScrollView {
                    VStack(alignment: .leading, spacing: 10) {
                        if store.transcriptHasMore {
                            Button("Cargar mensajes anteriores") {
                                Task { await store.loadOlderTranscript(sessionId: session.id) }
                            }
                            .font(.caption.weight(.semibold))
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 8)
                        }

                        ForEach(store.transcript) { msg in
                            TranscriptBubble(message: msg, palette: palette)
                                .id(msg.id)
                        }

                        if store.transcriptLiveRunning || liveSession.isRunning {
                            TypingWorkingBubble(
                                actionText: store.transcriptCurrentAction ?? "Trabajando...",
                                palette: palette
                            ) {
                                Task { await store.stopSession(session.id) }
                            }
                            .id("transcript-working")
                        }

                        Color.clear
                            .frame(height: 4)
                            .id("transcript-bottom")
                    }
                    .padding(12)
                }
                .defaultScrollAnchor(.bottom)
                .modifier(ScrollBottomObserver(hasMessages: store.transcript.count > 3, showButton: $showJumpToBottom))
                .overlay(alignment: .bottomTrailing) {
                    if showJumpToBottom && !store.transcript.isEmpty {
                        Button {
                            withAnimation(.easeOut(duration: 0.25)) {
                                proxy.scrollTo("transcript-bottom", anchor: .bottom)
                            }
                        } label: {
                            Image(systemName: "arrow.down.circle.fill")
                                .font(.system(size: 34))
                                .foregroundStyle(palette.accentPrimary)
                                .background(palette.background.opacity(0.92), in: Circle())
                                .shadow(color: .black.opacity(0.35), radius: 6, y: 2)
                                .frame(width: 44, height: 44)
                        }
                        .padding(.trailing, 12)
                        .padding(.bottom, 10)
                        .accessibilityLabel("Ir al final de la conversacion")
                        .transition(.scale.combined(with: .opacity))
                    }
                }
                .onChange(of: store.transcript.last?.id) { _, lastId in
                    guard lastId != nil else { return }
                    DispatchQueue.main.async {
                        withAnimation(.easeOut(duration: 0.2)) {
                            proxy.scrollTo("transcript-bottom", anchor: .bottom)
                        }
                    }
                }
                .onAppear {
                    DispatchQueue.main.async {
                        proxy.scrollTo("transcript-bottom", anchor: .bottom)
                    }
                }
            }
            .background(palette.background)

            composerArea
        }
        .navigationTitle(liveSession.title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Menu {
                    Picker("Modelo", selection: $selectedModel) {
                        Text("Por defecto").tag("")
                        ForEach(AvailableModels.catalog, id: \.id) { entry in
                            Text(entry.label).tag(entry.id)
                        }
                    }
                    Divider()
                    Button {
                        showQuickPromptEditor = true
                    } label: {
                        Label("Editar accesos rapidos", systemImage: "bolt.fill")
                    }
                    Button {
                        if let lastBot = store.transcript.last(where: { !$0.isUser }) {
                            SpeechSynthesizer.shared.speakConcise(lastBot.content)
                        }
                    } label: {
                        Label("Leer ultima respuesta", systemImage: "speaker.wave.2.fill")
                    }
                } label: {
                    Image(systemName: "slider.horizontal.3")
                }
            }
        }
        .onChange(of: selectedModel) { _, newModel in
            guard !newModel.isEmpty, displayedEpoch == store.profileEpoch, let client = store.activeClient else { return }
            let epoch = store.profileEpoch
            Task {
                do {
                    try await client.setSessionModel(sessionId: session.id, model: newModel)
                    guard store.profileEpoch == epoch else { return }
                    store.showNotice("Modelo: \(newModel)")
                } catch {
                    if store.profileEpoch == epoch { store.errorBanner = error.localizedDescription }
                }
            }
        }
        .task(id: session.id) {
            displayedEpoch = store.profileEpoch
            store.openTranscriptSessionId = session.id
            selectedModel = liveSession.model ?? ""
            await store.loadTranscript(sessionId: session.id)
        }
        .onDisappear {
            if displayedEpoch == store.profileEpoch, store.openTranscriptSessionId == session.id {
                store.openTranscriptSessionId = nil
            }
        }
        .photosPicker(
            isPresented: $showPhotoPicker,
            selection: $selectedPhotoItems,
            maxSelectionCount: 5,
            matching: .any(of: [.images, .videos])
        )
        .onChange(of: selectedPhotoItems) { _, items in
            Task { await importPhotoPickerItems(items) }
        }
        .fileImporter(
            isPresented: $showFileImporter,
            allowedContentTypes: [.image, .movie, .mpeg4Movie, .pdf, .plainText, .data],
            allowsMultipleSelection: true
        ) { result in
            Task { await importFiles(result) }
        }
        #if canImport(UIKit)
        .sheet(isPresented: $showCamera) {
            CameraCaptureView { image in
                if let jpeg = image.jpegData(compressionQuality: 0.82) {
                    pendingAttachments.append(
                        PendingAttachment(
                            filename: "captura-\(Int(Date().timeIntervalSince1970)).jpg",
                            mimeType: "image/jpeg",
                            data: jpeg,
                            iconName: "camera.fill"
                        )
                    )
                }
            }
        }
        #endif
        .sheet(isPresented: $showQuickPromptEditor) {
            QuickPromptEditorSheet(store: store)
        }
        .sheet(isPresented: $showAttachSheet) {
            RecentMediaAttachmentSheet(
                palette: palette,
                onAttach: { item in
                    pendingAttachments.append(item)
                },
                onOpenGallery: { showPhotoPicker = true },
                onOpenCamera: { showCamera = true },
                onOpenFiles: { showFileImporter = true }
            )
        }
    }

    private var composerArea: some View {
        VStack(spacing: 8) {
            // Inline live feedback pill for recording, transcription, upload, or send
            if recorder.isRecording || recorder.isTranscribing || isImportingMedia || isUploading || store.isBusy {
                HStack(spacing: 8) {
                    if recorder.isRecording {
                        Circle()
                            .fill(palette.listening)
                            .frame(width: 8, height: 8)
                        Text("Grabando audio...")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(palette.listening)
                        if let startedAt = recorder.recordingStartedAt {
                            Text(startedAt, style: .timer)
                                .font(.caption.monospacedDigit().weight(.semibold))
                                .foregroundStyle(palette.listening)
                        }
                    } else {
                        ProgressView()
                            .controlSize(.small)
                            .tint(palette.accentPrimary)
                        Text(activeActivityLabel)
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(palette.textPrimary)
                    }
                    Spacer()
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 7)
                .background(palette.elevated, in: Capsule())
                .padding(.horizontal, 12)
            }

            // Quick prompt chips
            ScrollView(.horizontal) {
                HStack(spacing: 8) {
                    ForEach(store.quickPrompts) { chip in
                        Button {
                            if chip.mode == .send {
                                Task { await sendCombined(textOverride: chip.prompt, clearDraft: false) }
                            } else {
                                draft = draft.isEmpty ? chip.prompt : "\(draft)\n\(chip.prompt)"
                            }
                        } label: {
                            Text(chip.label)
                                .font(.caption.weight(.semibold))
                                .padding(.horizontal, 10)
                                .padding(.vertical, 6)
                                .background(palette.elevated, in: Capsule())
                                .foregroundStyle(chip.mode == .send ? palette.accentPrimary : palette.textPrimary)
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(.horizontal, 12)
            }
            .scrollIndicators(.hidden)

            // Pending attachments preview strip
            if let savedURL = recorder.lastSavedRecordingURL, !recorder.isRecording, !recorder.isTranscribing {
                HStack {
                    Button {
                        Task { await transcribeSavedVoiceInChat(url: savedURL) }
                    } label: {
                        Label("Reintentar audio guardado", systemImage: "arrow.clockwise.circle.fill")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(.black)
                            .padding(.horizontal, 12)
                            .padding(.vertical, 6)
                            .background(palette.accentWarm, in: Capsule())
                    }
                    .buttonStyle(.plain)
                    Button {
                        recorder.deleteSavedRecording(savedURL)
                    } label: {
                        Image(systemName: "trash")
                            .font(.caption)
                            .foregroundStyle(palette.textSecondary)
                            .frame(width: 28, height: 28)
                    }
                    .accessibilityLabel("Descartar audio guardado")
                    Spacer()
                }
                .padding(.horizontal, 12)
            }

            if !pendingAttachments.isEmpty {
                ScrollView(.horizontal) {
                    HStack(spacing: 8) {
                        ForEach(pendingAttachments) { item in
                            HStack(spacing: 6) {
                                Image(systemName: item.iconName)
                                    .font(.caption)
                                    .foregroundStyle(palette.accentPrimary)
                                Text(item.filename)
                                    .font(.caption2)
                                    .lineLimit(1)
                                    .frame(maxWidth: 110)
                                Button {
                                    pendingAttachments.removeAll { $0.id == item.id }
                                } label: {
                                    Image(systemName: "xmark.circle.fill")
                                        .font(.caption)
                                        .foregroundStyle(palette.textSecondary)
                                }
                            }
                            .padding(.horizontal, 8)
                            .padding(.vertical, 6)
                            .background(palette.elevated, in: Capsule())
                        }
                    }
                    .padding(.horizontal, 12)
                }
                .scrollIndicators(.hidden)
            }

            HStack(spacing: 6) {
                Button {
                    showAttachSheet = true
                } label: {
                    Image(systemName: "plus.circle.fill")
                        .font(.system(size: 28))
                        .foregroundStyle(palette.accentPrimary)
                        .frame(width: 40, height: 40)
                }
                .accessibilityLabel("Adjuntar foto, video o documento")

                TextField("Mensaje...", text: $draft, axis: .vertical)
                    .lineLimit(1...5)
                    .focused($isComposerFocused)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 9)
                    .background(palette.elevated, in: .rect(cornerRadius: 16))
                    .foregroundStyle(palette.textPrimary)

                if recorder.isRecording {
                    Button {
                        recorder.cancelRecording()
                    } label: {
                        Image(systemName: "xmark.circle.fill")
                            .font(.system(size: 28))
                            .foregroundStyle(palette.error)
                            .frame(width: 40, height: 40)
                    }
                    .accessibilityLabel("Cancelar grabacion de voz")
                }

                Button {
                    Task { await toggleVoiceAndSendWithAttachments() }
                } label: {
                    if recorder.isTranscribing {
                        ProgressView()
                            .tint(palette.listening)
                            .frame(width: 40, height: 40)
                    } else {
                        Image(systemName: recorder.isRecording ? "stop.circle.fill" : "mic.circle.fill")
                            .font(.system(size: 30))
                            .foregroundStyle(recorder.isRecording ? palette.listening : palette.textSecondary)
                            .frame(width: 40, height: 40)
                    }
                }
                .disabled(recorder.isTranscribing || isUploading)
                .accessibilityLabel(recorder.isRecording ? "Detener grabacion y enviar" : "Grabar voz")

                Button {
                    Task { await sendCombined(textOverride: nil) }
                } label: {
                    if isUploading {
                        ProgressView()
                            .frame(width: 36, height: 36)
                    } else {
                        Image(systemName: "arrow.up.circle.fill")
                            .font(.system(size: 30))
                            .foregroundStyle(canSend ? palette.accentPrimary : palette.textSecondary)
                            .frame(width: 40, height: 40)
                    }
                }
                .disabled(!canSend || isUploading || store.isBusy)
                .accessibilityLabel("Enviar mensaje y adjuntos")
            }
            .padding(.horizontal, 10)
            .padding(.bottom, 8)
        }
        .padding(.top, 8)
        .background(palette.card)
    }

    private var activeActivityLabel: String {
        if recorder.isTranscribing { return recorder.transcriptionProgress ?? "Transcribiendo audio..." }
        if isImportingMedia { return "Preparando adjunto..." }
        if let uploadStatusText { return uploadStatusText }
        if isUploading { return "Subiendo adjuntos..." }
        return "Enviando mensaje..."
    }

    private var canSend: Bool {
        !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !pendingAttachments.isEmpty
    }

    private func sendCombined(textOverride: String?, clearDraft: Bool = true) async {
        guard let client = store.activeClient else { return }
        let epoch = store.profileEpoch
        let baseText = (textOverride ?? draft).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !baseText.isEmpty || !pendingAttachments.isEmpty else { return }

        let attachmentsToUpload = pendingAttachments
        if clearDraft {
            draft = ""
            isComposerFocused = false
        }
        pendingAttachments = []
        isUploading = true
        defer {
            isUploading = false
            uploadStatusText = nil
        }

        var lines: [String] = []
        if !baseText.isEmpty { lines.append(baseText) }

        for (idx, item) in attachmentsToUpload.enumerated() {
            guard store.profileEpoch == epoch else { return }
            uploadStatusText = "Subiendo \(item.filename) (\(idx + 1)/\(attachmentsToUpload.count))..."
            do {
                let saved = try await client.uploadAttachment(
                    sessionId: session.id,
                    filename: item.filename,
                    mimeType: item.mimeType,
                    data: item.data
                )
                guard store.profileEpoch == epoch else { return }
                lines.append("[Archivo adjunto (\(saved.kind)): \(saved.path)]")
            } catch {
                guard store.profileEpoch == epoch else { return }
                store.errorBanner = "Error subiendo \(item.filename): \(error.localizedDescription)"
            }
        }

        let payload = lines.joined(separator: "\n")
        guard store.profileEpoch == epoch, !payload.isEmpty else { return }
        uploadStatusText = "Enviando mensaje..."
        await store.sendMessage(
            to: session.id,
            text: payload,
            model: selectedModel.isEmpty ? nil : selectedModel
        )
    }

    private func toggleVoiceAndSendWithAttachments() async {
        if recorder.isRecording {
            guard let url = recorder.stopRecordingURL() else { return }
            await transcribeSavedVoiceInChat(url: url)
        } else {
            _ = await recorder.startRecording()
        }
    }

    private func transcribeSavedVoiceInChat(url: URL) async {
        guard let client = store.activeClient else { return }
        let epoch = store.profileEpoch
        recorder.setTranscribing(true, progress: "Preparando audio...")
        defer { recorder.setTranscribing(false) }
        do {
            let spoken = try await AudioTranscriptionHelper.transcribeLongAudio(
                fileURL: url,
                client: client,
                onProgress: { status in
                    recorder.setTranscribing(true, progress: status)
                }
            )
            guard store.profileEpoch == epoch else { return }
            recorder.deleteSavedRecording(url)
            let combined = [draft.trimmingCharacters(in: .whitespacesAndNewlines), spoken]
                .filter { !$0.isEmpty }
                .joined(separator: " ")
            guard !combined.isEmpty || !pendingAttachments.isEmpty else { return }
            if store.reviewVoiceBeforeSend {
                draft = combined
            } else {
                draft = ""
                isComposerFocused = false
                await sendCombined(textOverride: combined, clearDraft: true)
            }
        } catch {
            if store.profileEpoch == epoch {
                store.errorBanner = "Audio guardado para reintentar: \(error.localizedDescription)"
            }
        }
    }

    private func importPhotoPickerItems(_ items: [PhotosPickerItem]) async {
        guard !items.isEmpty else { return }
        isImportingMedia = true
        defer {
            isImportingMedia = false
            selectedPhotoItems = []
        }

        let maxBytes = 50 * 1024 * 1024
        let compressThresholdBytes = 18 * 1024 * 1024
        for item in items {
            let isVideo = item.supportedContentTypes.contains { $0.conforms(to: .movie) || $0.conforms(to: .video) }
            if isVideo {
                do {
                    if let picked = try await item.loadTransferable(type: PickedVideoFile.self) {
                        defer { try? FileManager.default.removeItem(at: picked.url) }
                        var fileURL = picked.url
                        var tempCompressedURL: URL?
                        defer {
                            if let tempCompressedURL {
                                try? FileManager.default.removeItem(at: tempCompressedURL)
                            }
                        }
                        var data = try Data(contentsOf: fileURL)
                        if data.count > compressThresholdBytes {
                            uploadStatusText = "Optimizando video..."
                            if let compressed = await compressVideoIfNeeded(sourceURL: picked.url) {
                                tempCompressedURL = compressed
                                if let compressedData = try? Data(contentsOf: compressed),
                                   compressedData.count < data.count {
                                    fileURL = compressed
                                    data = compressedData
                                }
                            }
                            uploadStatusText = nil
                        }
                        guard data.count <= maxBytes else {
                            store.errorBanner = "El video supera el limite de 50 MB (\(data.count / (1024 * 1024)) MB)."
                            continue
                        }
                        let ext = fileURL.pathExtension.isEmpty ? "mp4" : fileURL.pathExtension.lowercased()
                        let mime = UTType(filenameExtension: ext)?.preferredMIMEType ?? "video/mp4"
                        pendingAttachments.append(
                            PendingAttachment(
                                filename: "video-\(Int(Date().timeIntervalSince1970))-\(pendingAttachments.count + 1).\(ext)",
                                mimeType: mime,
                                data: data,
                                iconName: "video.fill"
                            )
                        )
                    } else {
                        store.errorBanner = "No se pudo leer el video seleccionado."
                    }
                } catch {
                    store.errorBanner = "Error cargando video: \(error.localizedDescription)"
                }
            } else {
                do {
                    if let data = try await item.loadTransferable(type: Data.self) {
                        guard data.count <= maxBytes else {
                            store.errorBanner = "La imagen supera el limite de 20 MB."
                            continue
                        }
                        pendingAttachments.append(
                            PendingAttachment(
                                filename: "media-\(Int(Date().timeIntervalSince1970))-\(pendingAttachments.count + 1).jpg",
                                mimeType: "image/jpeg",
                                data: data,
                                iconName: "photo.fill"
                            )
                        )
                    } else {
                        store.errorBanner = "No se pudo leer la imagen seleccionada."
                    }
                } catch {
                    store.errorBanner = "Error cargando imagen: \(error.localizedDescription)"
                }
            }
        }
    }

    private func compressVideoIfNeeded(sourceURL: URL) async -> URL? {
        let asset = AVURLAsset(url: sourceURL)
        guard let exporter = AVAssetExportSession(asset: asset, presetName: AVAssetExportPreset1280x720)
            ?? AVAssetExportSession(asset: asset, presetName: AVAssetExportPresetMediumQuality) else {
            return nil
        }
        let outputURL = FileManager.default.temporaryDirectory
            .appendingPathComponent("aipa-compressed-\(UUID().uuidString).mp4")
        exporter.outputURL = outputURL
        exporter.outputFileType = .mp4
        exporter.shouldOptimizeForNetworkUse = true
        await exporter.export()
        return exporter.status == .completed ? outputURL : nil
    }

    private func importFiles(_ result: Result<[URL], Error>) async {
        switch result {
        case .success(let urls):
            for url in urls {
                let scoped = url.startAccessingSecurityScopedResource()
                defer { if scoped { url.stopAccessingSecurityScopedResource() } }
                guard let data = try? Data(contentsOf: url) else { continue }
                let mime = UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
                let icon = mime.hasPrefix("video/") ? "video.fill" : (mime.hasPrefix("image/") ? "photo.fill" : "doc.fill")
                pendingAttachments.append(
                    PendingAttachment(
                        filename: url.lastPathComponent,
                        mimeType: mime,
                        data: data,
                        iconName: icon
                    )
                )
            }
        case .failure(let err):
            store.errorBanner = err.localizedDescription
        }
    }
}

private struct ScrollBottomObserver: ViewModifier {
    let hasMessages: Bool
    @Binding var showButton: Bool

    func body(content: Content) -> some View {
        if #available(iOS 18, *) {
            content.onScrollGeometryChange(for: Bool.self) { geo in
                let distanceFromBottom = geo.contentSize.height - geo.visibleRect.maxY
                return hasMessages && distanceFromBottom > 48
            } action: { _, shouldShow in
                if showButton != shouldShow {
                    withAnimation(.easeInOut(duration: 0.16)) {
                        showButton = shouldShow
                    }
                }
            }
        } else {
            content.onChange(of: hasMessages, initial: true) { _, newValue in
                showButton = newValue
            }
        }
    }
}

private struct TypingWorkingBubble: View {
    let actionText: String
    let palette: AipaPalette
    let onStop: () -> Void

    var body: some View {
        HStack(spacing: 10) {
            HStack(spacing: 10) {
                ProgressView()
                    .controlSize(.small)
                    .tint(palette.working)
                Text(actionText)
                    .font(.subheadline)
                    .foregroundStyle(palette.textPrimary)
                    .lineLimit(2)
                Button(action: onStop) {
                    Image(systemName: "stop.circle.fill")
                        .font(.title3)
                        .foregroundStyle(palette.error)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Detener tarea")
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 10)
            .background(palette.card, in: .rect(cornerRadius: 16))
            .overlay(RoundedRectangle(cornerRadius: 16).stroke(palette.working.opacity(0.45), lineWidth: 1))
            Spacer(minLength: 44)
        }
    }
}

private struct TranscriptBubble: View {
    let message: TranscriptMessage
    let palette: AipaPalette

    var body: some View {
        HStack {
            if message.isUser { Spacer(minLength: 44) }
            VStack(alignment: .leading, spacing: 5) {
                MarkdownMessageView(
                    markdown: message.content,
                    isUser: message.isUser,
                    palette: palette
                )
                if !message.timestamp.isEmpty {
                    Text(String(message.timestamp.prefix(16)).replacingOccurrences(of: "T", with: " "))
                        .font(.caption2)
                        .foregroundStyle(message.isUser ? .black.opacity(0.6) : palette.textSecondary)
                }
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 9)
            .background(
                message.isUser ? palette.accentPrimary : palette.card,
                in: .rect(cornerRadius: 14)
            )
            .overlay(
                RoundedRectangle(cornerRadius: 14)
                    .stroke(message.isUser ? Color.clear : palette.border, lineWidth: 1)
            )
            if !message.isUser { Spacer(minLength: 32) }
        }
    }
}

private struct QuickPromptEditorSheet: View {
    @Bindable var store: AppStore
    @Environment(\.dismiss) private var dismiss
    @State private var items: [QuickPromptChip] = []
    @State private var newLabel = ""
    @State private var newPrompt = ""
    @State private var newMode: QuickPromptChip.Mode = .send

    var body: some View {
        NavigationStack {
            List {
                Section("Anadir acceso rapido") {
                    TextField("Etiqueta corta", text: $newLabel)
                    TextField("Prompt", text: $newPrompt, axis: .vertical)
                        .lineLimit(2...4)
                    Picker("Accion", selection: $newMode) {
                        Text("Enviar directo").tag(QuickPromptChip.Mode.send)
                        Text("Insertar en texto").tag(QuickPromptChip.Mode.insert)
                    }
                    Button("Agregar") {
                        let lbl = newLabel.trimmingCharacters(in: .whitespacesAndNewlines)
                        let prm = newPrompt.trimmingCharacters(in: .whitespacesAndNewlines)
                        guard !lbl.isEmpty, !prm.isEmpty else { return }
                        items.append(QuickPromptChip(label: lbl, prompt: prm, mode: newMode))
                        newLabel = ""
                        newPrompt = ""
                    }
                }
                Section("Configurados") {
                    ForEach(items) { chip in
                        VStack(alignment: .leading, spacing: 2) {
                            Text(chip.label).font(.subheadline.bold())
                            Text(chip.prompt).font(.caption).foregroundStyle(.secondary).lineLimit(2)
                        }
                    }
                    .onDelete { offsets in
                        items.remove(atOffsets: offsets)
                    }
                }
            }
            .navigationTitle("Accesos rapidos")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancelar") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Guardar") {
                        store.saveQuickPrompts(items)
                        dismiss()
                    }
                }
            }
            .onAppear { items = store.quickPrompts }
        }
    }
}

#if canImport(UIKit)
private struct CameraCaptureView: UIViewControllerRepresentable {
    let onImage: (UIImage) -> Void
    @Environment(\.dismiss) private var dismiss

    func makeCoordinator() -> Coordinator { Coordinator(parent: self) }

    func makeUIViewController(context: Context) -> UIImagePickerController {
        let picker = UIImagePickerController()
        picker.sourceType = .camera
        picker.delegate = context.coordinator
        return picker
    }

    func updateUIViewController(_ uiViewController: UIImagePickerController, context: Context) {}

    final class Coordinator: NSObject, UINavigationControllerDelegate, UIImagePickerControllerDelegate {
        let parent: CameraCaptureView
        init(parent: CameraCaptureView) { self.parent = parent }

        func imagePickerController(_ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
            if let image = info[.originalImage] as? UIImage {
                parent.onImage(image)
            }
            parent.dismiss()
        }

        func imagePickerControllerDidCancel(_ picker: UIImagePickerController) {
            parent.dismiss()
        }
    }
}
#endif
