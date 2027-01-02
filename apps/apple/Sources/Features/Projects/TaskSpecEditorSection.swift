import AipaCore
import PhotosUI
import SwiftUI
import UniformTypeIdentifiers
#if canImport(UIKit)
import UIKit
#endif

/// Shared limits and media loaders for rich task specs (aligned with broker 20 MB cap).
enum TaskSpecMedia {
    static let maxAttachmentBytes = 20 * 1024 * 1024

    static func normalizedLinkURL(_ raw: String) -> String? {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, trimmed.count <= 2_048 else { return nil }
        let lower = trimmed.lowercased()
        guard lower.hasPrefix("http://") || lower.hasPrefix("https://") else { return nil }
        guard URL(string: trimmed) != nil else { return nil }
        return trimmed
    }

    static func loadPhotoItems(
        _ items: [PhotosPickerItem],
        language: AppLanguage
    ) async -> (attachments: [PendingAttachment], error: String?) {
        var loaded: [PendingAttachment] = []
        var firstError: String?
        for item in items {
            do {
                guard let data = try await item.loadTransferable(type: Data.self) else { continue }
                if data.count > maxAttachmentBytes {
                    firstError = firstError ?? language.tr(
                        "Un archivo supera el limite de 20 MB para tareas.",
                        "A file exceeds the 20 MB task attachment limit."
                    )
                    continue
                }
                let type = item.supportedContentTypes.first
                let ext = type?.preferredFilenameExtension ?? (type?.conforms(to: .movie) == true ? "mov" : "jpg")
                let mime = type?.preferredMIMEType ?? (type?.conforms(to: .movie) == true ? "video/quicktime" : "image/jpeg")
                let isVideo = mime.lowercased().hasPrefix("video/")
                let prefix = isVideo ? "video" : "image"
                loaded.append(
                    PendingAttachment(
                        filename: "\(prefix)-\(Int(Date().timeIntervalSince1970))-\(loaded.count + 1).\(ext)",
                        mimeType: mime,
                        data: data,
                        iconName: isVideo ? "video.fill" : "photo.fill"
                    )
                )
            } catch {
                firstError = firstError ?? error.localizedDescription
            }
        }
        return (loaded, firstError)
    }

    static func loadImportedFiles(
        _ result: Result<[URL], Error>,
        language: AppLanguage
    ) -> (attachments: [PendingAttachment], error: String?) {
        switch result {
        case .failure(let error):
            return ([], error.localizedDescription)
        case .success(let urls):
            var loaded: [PendingAttachment] = []
            var firstError: String?
            for url in urls {
                let accessed = url.startAccessingSecurityScopedResource()
                defer { if accessed { url.stopAccessingSecurityScopedResource() } }
                do {
                    let data = try Data(contentsOf: url, options: .mappedIfSafe)
                    if data.count > maxAttachmentBytes {
                        firstError = firstError ?? language.tr(
                            "\(url.lastPathComponent) supera el limite de 20 MB.",
                            "\(url.lastPathComponent) exceeds the 20 MB limit."
                        )
                        continue
                    }
                    let utType = UTType(filenameExtension: url.pathExtension)
                    let mime = utType?.preferredMIMEType ?? "application/octet-stream"
                    let icon: String = mime.hasPrefix("image/") ? "photo.fill" : (mime.hasPrefix("video/") ? "video.fill" : "doc.fill")
                    loaded.append(
                        PendingAttachment(
                            filename: url.lastPathComponent.isEmpty ? "file.bin" : url.lastPathComponent,
                            mimeType: mime,
                            data: data,
                            iconName: icon
                        )
                    )
                } catch {
                    firstError = firstError ?? error.localizedDescription
                }
            }
            return (loaded, firstError)
        }
    }

    static func formatBytes(_ bytes: Int) -> String {
        let formatter = ByteCountFormatter()
        formatter.countStyle = .file
        return formatter.string(fromByteCount: Int64(bytes))
    }
}

/// Reusable editor for an existing task's rich specification (notes, links, and attachments).
struct TaskSpecEditorSection: View {
    @Bindable var store: AppStore
    let itemId: String

    @State private var notes = ""
    @State private var savedNotes = ""
    @State private var links: [TaskLink] = []
    @State private var attachments: [TaskAttachment] = []
    @State private var isLoading = true
    @State private var isSaving = false
    @State private var isUploading = false
    @State private var statusMessage: String?
    @State private var errorMessage: String?

    @State private var showAddLink = false
    @State private var newLinkURL = ""
    @State private var newLinkLabel = ""

    @State private var showAttachSheet = false
    @State private var showPhotoPicker = false
    @State private var showCamera = false
    @State private var showFileImporter = false
    @State private var selectedPhotoItems: [PhotosPickerItem] = []

    @State private var previewAttachment: TaskAttachment?

    private var palette: AipaPalette { store.palette }
    private var hasUnsavedNotes: Bool { notes != savedNotes }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            sectionHeader

            if isLoading {
                HStack(spacing: 8) {
                    ProgressView().controlSize(.small)
                    Text(store.language.tr("Cargando especificacion...", "Loading specification..."))
                        .font(.caption)
                        .foregroundStyle(palette.textSecondary)
                }
                .padding(14)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(palette.card, in: .rect(cornerRadius: 14))
            } else {
                notesCard
                linksCard
                attachmentsCard
            }

            if let errorMessage {
                Text(errorMessage)
                    .font(.caption)
                    .foregroundStyle(palette.error)
                    .padding(.horizontal, 4)
            } else if let statusMessage {
                Text(statusMessage)
                    .font(.caption)
                    .foregroundStyle(palette.speaking)
                    .padding(.horizontal, 4)
            }
        }
        .task(id: itemId) {
            await loadSpec()
        }
        .photosPicker(
            isPresented: $showPhotoPicker,
            selection: $selectedPhotoItems,
            maxSelectionCount: 5,
            matching: .any(of: [.images, .videos])
        )
        .onChange(of: selectedPhotoItems) { _, items in
            guard !items.isEmpty else { return }
            selectedPhotoItems = []
            Task {
                let res = await TaskSpecMedia.loadPhotoItems(items, language: store.language)
                if let err = res.error { errorMessage = err }
                await uploadBatch(res.attachments)
            }
        }
        .fileImporter(
            isPresented: $showFileImporter,
            allowedContentTypes: [.image, .movie, .mpeg4Movie, .pdf, .plainText, .data],
            allowsMultipleSelection: true
        ) { result in
            let res = TaskSpecMedia.loadImportedFiles(result, language: store.language)
            if let err = res.error { errorMessage = err }
            Task { await uploadBatch(res.attachments) }
        }
        #if canImport(UIKit)
        .sheet(isPresented: $showCamera) {
            CameraCaptureView { image in
                if let jpeg = image.jpegData(compressionQuality: 0.82) {
                    let att = PendingAttachment(
                        filename: "capture-\(Int(Date().timeIntervalSince1970)).jpg",
                        mimeType: "image/jpeg",
                        data: jpeg,
                        iconName: "camera.fill"
                    )
                    Task { await uploadBatch([att]) }
                }
            }
        }
        #endif
        .sheet(isPresented: $showAttachSheet) {
            RecentMediaAttachmentSheet(
                palette: palette,
                onAttach: { item in
                    Task { await uploadBatch([item]) }
                },
                onOpenGallery: { showPhotoPicker = true },
                onOpenCamera: { showCamera = true },
                onOpenFiles: { showFileImporter = true }
            )
        }
        .sheet(item: $previewAttachment) { att in
            TaskAttachmentPreviewSheet(store: store, itemId: itemId, attachment: att)
        }
    }

    private var sectionHeader: some View {
        HStack {
            Text(store.language.tr("Especificacion y adjuntos", "Specification & attachments"))
                .font(.caption.weight(.bold))
                .foregroundStyle(palette.textSecondary)
                .padding(.horizontal, 4)
            Spacer()
            if hasUnsavedNotes {
                Text(store.language.tr("Sin guardar", "Unsaved"))
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(palette.accentWarm)
            }
        }
    }

    private var notesCard: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Label(
                    store.language.tr("Prompt / Descripcion detallada", "Prompt / Detailed description"),
                    systemImage: "doc.text"
                )
                .font(.caption.weight(.semibold))
                .foregroundStyle(palette.textSecondary)
                Spacer()
                Button {
                    Task { await saveMetadata() }
                } label: {
                    if isSaving {
                        ProgressView().controlSize(.mini)
                    } else {
                        Text(hasUnsavedNotes ? store.language.tr("Guardar", "Save") : store.language.tr("Guardado", "Saved"))
                            .font(.caption.weight(.semibold))
                    }
                }
                .disabled(isSaving || !hasUnsavedNotes)
                .foregroundStyle(hasUnsavedNotes ? palette.accentPrimary : palette.textSecondary)
            }

            TextField(
                store.language.tr(
                    "Escribe el contexto completo, requisitos o prompt listo para ejecutar...",
                    "Write full context, requirements, or a ready-to-send prompt..."
                ),
                text: $notes,
                axis: .vertical
            )
            .lineLimit(4...14)
            .font(.subheadline)
            .foregroundStyle(palette.textPrimary)
            .textInputAutocapitalization(.sentences)
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(palette.card, in: .rect(cornerRadius: 14))
        .overlay(
            RoundedRectangle(cornerRadius: 14)
                .stroke(hasUnsavedNotes ? palette.accentWarm.opacity(0.6) : palette.border.opacity(0.75), lineWidth: 1)
        )
    }

    private var linksCard: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Label(
                    store.language.tr("Links de referencia (\(links.count))", "Reference links (\(links.count))"),
                    systemImage: "link"
                )
                .font(.caption.weight(.semibold))
                .foregroundStyle(palette.textSecondary)
                Spacer()
                Button {
                    withAnimation(.easeInOut(duration: 0.16)) {
                        showAddLink.toggle()
                        errorMessage = nil
                    }
                } label: {
                    Label(store.language.tr("Agregar", "Add"), systemImage: showAddLink ? "xmark" : "plus")
                        .font(.caption.weight(.semibold))
                }
                .foregroundStyle(palette.accentPrimary)
            }

            if showAddLink {
                VStack(spacing: 8) {
                    TextField("https://...", text: $newLinkURL)
                        .keyboardType(.URL)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .font(.subheadline)
                        .padding(10)
                        .background(palette.background, in: .rect(cornerRadius: 10))
                        .foregroundStyle(palette.textPrimary)
                    TextField(store.language.tr("Etiqueta opcional", "Optional label"), text: $newLinkLabel)
                        .font(.subheadline)
                        .padding(10)
                        .background(palette.background, in: .rect(cornerRadius: 10))
                        .foregroundStyle(palette.textPrimary)
                    Button {
                        Task { await addLink() }
                    } label: {
                        Text(store.language.tr("Guardar link", "Save link"))
                            .font(.caption.weight(.semibold))
                            .frame(maxWidth: .infinity, minHeight: 38)
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(palette.accentPrimary)
                    .foregroundStyle(.black)
                }
            }

            if links.isEmpty && !showAddLink {
                Text(store.language.tr("Sin links guardados.", "No saved links."))
                    .font(.caption)
                    .foregroundStyle(palette.textSecondary.opacity(0.8))
            } else {
                ForEach(links) { link in
                    HStack(spacing: 8) {
                        if let url = URL(string: link.url) {
                            Link(destination: url) {
                                HStack(spacing: 8) {
                                    Image(systemName: "arrow.up.right.square")
                                        .font(.caption)
                                        .foregroundStyle(palette.accentPrimary)
                                    VStack(alignment: .leading, spacing: 1) {
                                        Text(link.label.isEmpty ? link.url : link.label)
                                            .font(.subheadline.weight(.medium))
                                            .foregroundStyle(palette.textPrimary)
                                            .lineLimit(1)
                                        if !link.label.isEmpty {
                                            Text(link.url)
                                                .font(.caption2)
                                                .foregroundStyle(palette.textSecondary)
                                                .lineLimit(1)
                                        }
                                    }
                                    Spacer()
                                }
                            }
                        }
                        Button(role: .destructive) {
                            Task { await removeLink(link.id) }
                        } label: {
                            Image(systemName: "trash")
                                .font(.caption)
                                .frame(minWidth: 32, minHeight: 32)
                        }
                        .buttonStyle(.plain)
                        .foregroundStyle(palette.error)
                        .accessibilityLabel(store.language.tr("Eliminar link", "Delete link"))
                    }
                    .padding(.vertical, 2)
                }
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(palette.card, in: .rect(cornerRadius: 14))
        .overlay(
            RoundedRectangle(cornerRadius: 14)
                .stroke(palette.border.opacity(0.75), lineWidth: 1)
        )
    }

    private var attachmentsCard: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Label(
                    store.language.tr("Imagenes y adjuntos (\(attachments.count))", "Images & attachments (\(attachments.count))"),
                    systemImage: "paperclip"
                )
                .font(.caption.weight(.semibold))
                .foregroundStyle(palette.textSecondary)
                Spacer()
                Button {
                    showAttachSheet = true
                } label: {
                    if isUploading {
                        ProgressView().controlSize(.mini)
                    } else {
                        Label(store.language.tr("Adjuntar", "Attach"), systemImage: "plus")
                            .font(.caption.weight(.semibold))
                    }
                }
                .disabled(isUploading)
                .foregroundStyle(palette.accentPrimary)
            }

            if attachments.isEmpty {
                Button {
                    showAttachSheet = true
                } label: {
                    HStack(spacing: 8) {
                        Image(systemName: "photo.badge.plus")
                        Text(store.language.tr("Agregar capturas, imagenes o archivos", "Add screenshots, images, or files"))
                            .font(.caption.weight(.medium))
                    }
                    .foregroundStyle(palette.textSecondary)
                    .frame(maxWidth: .infinity, minHeight: 44)
                    .background(palette.background.opacity(0.6), in: .rect(cornerRadius: 10))
                    .overlay(
                        RoundedRectangle(cornerRadius: 10)
                            .stroke(palette.border.opacity(0.6), style: StrokeStyle(lineWidth: 1, dash: [4]))
                    )
                }
                .buttonStyle(.plain)
            } else {
                ScrollView(.horizontal) {
                    HStack(spacing: 10) {
                        ForEach(attachments) { att in
                            TaskAttachmentTile(
                                store: store,
                                itemId: itemId,
                                attachment: att,
                                onTap: { previewAttachment = att },
                                onDelete: { Task { await deleteAttachment(att) } }
                            )
                        }
                    }
                }
                .scrollIndicators(.hidden)
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(palette.card, in: .rect(cornerRadius: 14))
        .overlay(
            RoundedRectangle(cornerRadius: 14)
                .stroke(palette.border.opacity(0.75), lineWidth: 1)
        )
    }

    private func loadSpec() async {
        isLoading = true
        errorMessage = nil
        defer { isLoading = false }
        guard let client = store.activeClient else { return }
        do {
            let spec = try await client.fetchTaskSpec(itemId: itemId)
            notes = spec.notes
            savedNotes = spec.notes
            links = spec.links
            attachments = spec.attachments
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    private func saveMetadata() async {
        guard let client = store.activeClient else { return }
        isSaving = true
        errorMessage = nil
        statusMessage = nil
        defer { isSaving = false }
        do {
            let saved = try await client.saveTaskSpec(itemId: itemId, notes: notes, links: links)
            notes = saved.notes
            savedNotes = saved.notes
            links = saved.links
            attachments = saved.attachments
            statusMessage = store.language.tr("Especificacion guardada.", "Specification saved.")
            await store.refreshTrackersOnly()
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    private func addLink() async {
        guard let validURL = TaskSpecMedia.normalizedLinkURL(newLinkURL) else {
            errorMessage = store.language.tr("Usa un link valido con http:// o https://", "Use a valid http:// or https:// link")
            return
        }
        let next = links + [TaskLink(url: validURL, label: newLinkLabel.trimmingCharacters(in: .whitespacesAndNewlines))]
        guard let client = store.activeClient else { return }
        isSaving = true
        errorMessage = nil
        defer { isSaving = false }
        do {
            let saved = try await client.saveTaskSpec(itemId: itemId, notes: notes, links: next)
            savedNotes = saved.notes
            links = saved.links
            newLinkURL = ""
            newLinkLabel = ""
            showAddLink = false
            await store.refreshTrackersOnly()
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    private func removeLink(_ id: String) async {
        let next = links.filter { $0.id != id }
        guard let client = store.activeClient else { return }
        errorMessage = nil
        do {
            let saved = try await client.saveTaskSpec(itemId: itemId, notes: notes, links: next)
            links = saved.links
            await store.refreshTrackersOnly()
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    private func uploadBatch(_ items: [PendingAttachment]) async {
        guard !items.isEmpty, let client = store.activeClient else { return }
        isUploading = true
        errorMessage = nil
        statusMessage = nil
        defer { isUploading = false }
        var uploaded = 0
        for item in items {
            if item.data.count > TaskSpecMedia.maxAttachmentBytes {
                errorMessage = store.language.tr(
                    "\(item.filename) supera el limite de 20 MB.",
                    "\(item.filename) exceeds the 20 MB limit."
                )
                continue
            }
            do {
                let saved = try await client.uploadTaskAttachment(
                    itemId: itemId,
                    filename: item.filename,
                    mimeType: item.mimeType,
                    data: item.data
                )
                attachments.append(saved)
                uploaded += 1
            } catch {
                errorMessage = error.localizedDescription
            }
        }
        if uploaded > 0 {
            statusMessage = store.language.tr("\(uploaded) adjunto(s) subido(s).", "\(uploaded) attachment(s) uploaded.")
            await store.refreshTrackersOnly()
        }
    }

    private func deleteAttachment(_ att: TaskAttachment) async {
        guard let client = store.activeClient else { return }
        errorMessage = nil
        do {
            let spec = try await client.deleteTaskAttachment(itemId: itemId, filename: att.filename)
            attachments = spec.attachments
            await store.refreshTrackersOnly()
        } catch {
            errorMessage = error.localizedDescription
        }
    }
}

private struct TaskAttachmentTile: View {
    @Bindable var store: AppStore
    let itemId: String
    let attachment: TaskAttachment
    let onTap: () -> Void
    let onDelete: () -> Void

    @State private var imageData: Data?
    private var palette: AipaPalette { store.palette }

    var body: some View {
        ZStack(alignment: .topTrailing) {
            Button(action: onTap) {
                VStack(spacing: 4) {
                    ZStack {
                        RoundedRectangle(cornerRadius: 10)
                            .fill(palette.background)
                        #if canImport(UIKit)
                        if attachment.isImage, let imageData, let uiImage = UIImage(data: imageData) {
                            Image(uiImage: uiImage)
                                .resizable()
                                .scaledToFill()
                                .frame(width: 92, height: 74)
                                .clipShape(RoundedRectangle(cornerRadius: 10))
                        } else {
                            Image(systemName: attachment.isVideo ? "video.fill" : (attachment.isImage ? "photo" : "doc.fill"))
                                .font(.title3)
                                .foregroundStyle(palette.textSecondary)
                        }
                        #else
                        Image(systemName: attachment.isVideo ? "video.fill" : (attachment.isImage ? "photo" : "doc.fill"))
                            .font(.title3)
                            .foregroundStyle(palette.textSecondary)
                        #endif
                    }
                    .frame(width: 92, height: 74)
                    .clipped()

                    Text(attachment.displayName)
                        .font(.caption2)
                        .foregroundStyle(palette.textSecondary)
                        .lineLimit(1)
                        .frame(width: 92)
                }
            }
            .buttonStyle(.plain)

            Button(action: onDelete) {
                Image(systemName: "xmark.circle.fill")
                    .font(.caption)
                    .foregroundStyle(.white, palette.error)
            }
            .offset(x: 4, y: -4)
            .accessibilityLabel(store.language.tr("Eliminar adjunto", "Delete attachment"))
        }
        .padding(.top, 4)
        .padding(.trailing, 4)
        .task(id: attachment.filename) {
            guard attachment.isImage, let client = store.activeClient else { return }
            imageData = try? await client.fetchTaskAttachmentData(itemId: itemId, filename: attachment.filename)
        }
    }
}

private struct TaskAttachmentPreviewSheet: View {
    @Bindable var store: AppStore
    let itemId: String
    let attachment: TaskAttachment
    @Environment(\.dismiss) private var dismiss

    @State private var data: Data?
    @State private var errorMessage: String?

    var body: some View {
        NavigationStack {
            ZStack {
                store.palette.background.ignoresSafeArea()
                if let errorMessage {
                    Text(errorMessage)
                        .font(.subheadline)
                        .foregroundStyle(store.palette.error)
                        .padding()
                } else if let data {
                    #if canImport(UIKit)
                    if attachment.isImage, let uiImage = UIImage(data: data) {
                        ScrollView([.horizontal, .vertical]) {
                            Image(uiImage: uiImage)
                                .resizable()
                                .scaledToFit()
                                .frame(maxWidth: .infinity)
                        }
                    } else {
                        nonImageSummary(bytes: data.count)
                    }
                    #else
                    nonImageSummary(bytes: data.count)
                    #endif
                } else {
                    ProgressView()
                }
            }
            .navigationTitle(attachment.displayName)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button(store.language.tr("Cerrar", "Close")) { dismiss() }
                }
            }
            .task {
                guard let client = store.activeClient else { return }
                do {
                    data = try await client.fetchTaskAttachmentData(itemId: itemId, filename: attachment.filename)
                } catch {
                    errorMessage = error.localizedDescription
                }
            }
        }
    }

    private func nonImageSummary(bytes: Int) -> some View {
        VStack(spacing: 12) {
            Image(systemName: attachment.isVideo ? "video.fill" : "doc.fill")
                .font(.largeTitle)
                .foregroundStyle(store.palette.accentPrimary)
            Text(attachment.displayName)
                .font(.headline)
                .foregroundStyle(store.palette.textPrimary)
            Text("\(attachment.mimeType) · \(TaskSpecMedia.formatBytes(bytes))")
                .font(.caption)
                .foregroundStyle(store.palette.textSecondary)
            if !attachment.filePath.isEmpty {
                Text(attachment.filePath)
                    .font(.caption2.monospaced())
                    .foregroundStyle(store.palette.textSecondary)
                    .multilineTextAlignment(.center)
                    .textSelection(.enabled)
                    .padding(.horizontal)
            }
        }
        .padding()
    }
}
