import AipaCore
import PhotosUI
import SwiftUI
import UniformTypeIdentifiers
#if canImport(UIKit)
import UIKit
#endif

/// Sheet for creating a new task with full prompt notes, reference links, and queued attachments.
struct CreateTaskSheet: View {
    @Bindable var store: AppStore
    let availablePrefixes: [String]
    let defaultPrefix: String
    let onCreated: (TrackerItem) -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var projectPrefix: String = "APP"
    @State private var priority: String = "P1 - High"
    @State private var summary = ""
    @State private var criteria = ""
    @State private var notes = ""
    @State private var links: [TaskLink] = []
    @State private var queuedAttachments: [PendingAttachment] = []

    @State private var newLinkURL = ""
    @State private var newLinkLabel = ""
    @State private var showAddLink = false

    @State private var showAttachSheet = false
    @State private var showPhotoPicker = false
    @State private var showCamera = false
    @State private var showFileImporter = false
    @State private var selectedPhotoItems: [PhotosPickerItem] = []

    @State private var isSubmitting = false
    @State private var errorMessage: String?

    private let priorities = ["P0 - Critical", "P1 - High", "P2 - Medium", "P3 - Low"]
    private var palette: AipaPalette { store.palette }

    private var canSubmit: Bool {
        !isSubmitting
            && !summary.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            && !projectPrefix.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    var body: some View {
        NavigationStack {
            Form {
                Section(store.language.tr("Tarea", "Task")) {
                    Picker(store.language.tr("Proyecto", "Project"), selection: $projectPrefix) {
                        ForEach(prefixChoices, id: \.self) { prefix in
                            Text(prefix).tag(prefix)
                        }
                    }

                    Picker(store.language.tr("Prioridad", "Priority"), selection: $priority) {
                        ForEach(priorities, id: \.self) { p in
                            Text(p).tag(p)
                        }
                    }

                    TextField(store.language.tr("Titulo de la tarea", "Task title"), text: $summary, axis: .vertical)
                        .lineLimit(1...3)

                    TextField(
                        store.language.tr("Criterio de aceptacion (opcional)", "Acceptance criteria (optional)"),
                        text: $criteria,
                        axis: .vertical
                    )
                    .lineLimit(1...3)
                }

                Section(store.language.tr("Prompt / Descripcion detallada", "Prompt / Detailed description")) {
                    TextField(
                        store.language.tr(
                            "Describe todo el contexto, requisitos y prompt para cuando ejecutes la tarea...",
                            "Describe full context, requirements, and prompt for when you execute the task..."
                        ),
                        text: $notes,
                        axis: .vertical
                    )
                    .lineLimit(4...12)
                }

                Section {
                    ForEach(links) { link in
                        HStack {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(link.label.isEmpty ? link.url : link.label)
                                    .font(.subheadline)
                                    .lineLimit(1)
                                if !link.label.isEmpty {
                                    Text(link.url)
                                        .font(.caption2)
                                        .foregroundStyle(palette.textSecondary)
                                        .lineLimit(1)
                                }
                            }
                            Spacer()
                            Button(role: .destructive) {
                                links.removeAll { $0.id == link.id }
                            } label: {
                                Image(systemName: "trash")
                            }
                            .buttonStyle(.plain)
                            .foregroundStyle(palette.error)
                        }
                    }

                    if showAddLink {
                        VStack(spacing: 8) {
                            TextField("https://...", text: $newLinkURL)
                                .keyboardType(.URL)
                                .textInputAutocapitalization(.never)
                                .autocorrectionDisabled()
                            TextField(store.language.tr("Etiqueta opcional", "Optional label"), text: $newLinkLabel)
                            Button(store.language.tr("Anadir link", "Add link")) {
                                addQueuedLink()
                            }
                            .buttonStyle(.borderedProminent)
                            .tint(palette.accentPrimary)
                            .foregroundStyle(.black)
                        }
                    } else {
                        Button {
                            showAddLink = true
                        } label: {
                            Label(store.language.tr("Agregar link de referencia", "Add reference link"), systemImage: "link.badge.plus")
                        }
                    }
                } header: {
                    Text(store.language.tr("Links (\(links.count))", "Links (\(links.count))"))
                }

                Section {
                    if !queuedAttachments.isEmpty {
                        ScrollView(.horizontal) {
                            HStack(spacing: 10) {
                                ForEach(queuedAttachments) { att in
                                    queuedTile(att)
                                }
                            }
                            .padding(.vertical, 4)
                        }
                        .scrollIndicators(.hidden)
                    }

                    Button {
                        showAttachSheet = true
                    } label: {
                        Label(
                            store.language.tr("Adjuntar imagen, captura o archivo", "Attach image, screenshot, or file"),
                            systemImage: "paperclip"
                        )
                    }
                } header: {
                    Text(store.language.tr("Adjuntos (\(queuedAttachments.count))", "Attachments (\(queuedAttachments.count))"))
                }

                if let errorMessage {
                    Section {
                        Text(errorMessage)
                            .font(.caption)
                            .foregroundStyle(palette.error)
                    }
                }
            }
            .navigationTitle(store.language.tr("Nueva tarea", "New task"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(store.language.tr("Cancelar", "Cancel")) { dismiss() }
                        .disabled(isSubmitting)
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button {
                        Task { await submit() }
                    } label: {
                        if isSubmitting {
                            ProgressView().controlSize(.small)
                        } else {
                            Text(store.language.tr("Crear", "Create"))
                        }
                    }
                    .disabled(!canSubmit)
                }
            }
            .onAppear {
                if prefixChoices.contains(defaultPrefix) {
                    projectPrefix = defaultPrefix
                } else if let first = prefixChoices.first {
                    projectPrefix = first
                }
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
                    queuedAttachments.append(contentsOf: res.attachments)
                }
            }
            .fileImporter(
                isPresented: $showFileImporter,
                allowedContentTypes: [.image, .movie, .mpeg4Movie, .pdf, .plainText, .data],
                allowsMultipleSelection: true
            ) { result in
                let res = TaskSpecMedia.loadImportedFiles(result, language: store.language)
                if let err = res.error { errorMessage = err }
                queuedAttachments.append(contentsOf: res.attachments)
            }
            #if canImport(UIKit)
            .sheet(isPresented: $showCamera) {
                CameraCaptureView { image in
                    if let jpeg = image.jpegData(compressionQuality: 0.82) {
                        queuedAttachments.append(
                            PendingAttachment(
                                filename: "capture-\(Int(Date().timeIntervalSince1970)).jpg",
                                mimeType: "image/jpeg",
                                data: jpeg,
                                iconName: "camera.fill"
                            )
                        )
                    }
                }
            }
            #endif
            .sheet(isPresented: $showAttachSheet) {
                RecentMediaAttachmentSheet(
                    palette: palette,
                    onAttach: { item in
                        if item.data.count > TaskSpecMedia.maxAttachmentBytes {
                            errorMessage = store.language.tr(
                                "El archivo supera el limite de 20 MB.",
                                "The file exceeds the 20 MB limit."
                            )
                        } else {
                            queuedAttachments.append(item)
                        }
                    },
                    onOpenGallery: { showPhotoPicker = true },
                    onOpenCamera: { showCamera = true },
                    onOpenFiles: { showFileImporter = true }
                )
            }
        }
    }

    private var prefixChoices: [String] {
        let cleaned = availablePrefixes.filter { !$0.isEmpty && $0 != "General" }
        return cleaned.isEmpty ? ["APP", "WEB", "API"] : cleaned
    }

    private func queuedTile(_ att: PendingAttachment) -> some View {
        ZStack(alignment: .topTrailing) {
            VStack(spacing: 4) {
                #if canImport(UIKit)
                if att.mimeType.hasPrefix("image/"), let uiImage = UIImage(data: att.data) {
                    Image(uiImage: uiImage)
                        .resizable()
                        .scaledToFill()
                        .frame(width: 76, height: 64)
                        .clipShape(RoundedRectangle(cornerRadius: 8))
                } else {
                    RoundedRectangle(cornerRadius: 8)
                        .fill(palette.card)
                        .frame(width: 76, height: 64)
                        .overlay(Image(systemName: att.iconName).foregroundStyle(palette.textSecondary))
                }
                #else
                RoundedRectangle(cornerRadius: 8)
                    .fill(palette.card)
                    .frame(width: 76, height: 64)
                    .overlay(Image(systemName: att.iconName).foregroundStyle(palette.textSecondary))
                #endif
                Text(att.filename)
                    .font(.caption2)
                    .lineLimit(1)
                    .frame(width: 76)
            }
            Button {
                queuedAttachments.removeAll { $0.id == att.id }
            } label: {
                Image(systemName: "xmark.circle.fill")
                    .font(.caption)
                    .foregroundStyle(.white, palette.error)
            }
            .offset(x: 4, y: -4)
        }
        .padding(.top, 4)
        .padding(.trailing, 4)
    }

    private func addQueuedLink() {
        guard let validURL = TaskSpecMedia.normalizedLinkURL(newLinkURL) else {
            errorMessage = store.language.tr("Usa un link valido con http:// o https://", "Use a valid http:// or https:// link")
            return
        }
        links.append(TaskLink(url: validURL, label: newLinkLabel.trimmingCharacters(in: .whitespacesAndNewlines)))
        newLinkURL = ""
        newLinkLabel = ""
        showAddLink = false
        errorMessage = nil
    }

    private func submit() async {
        guard let client = store.activeClient else {
            errorMessage = store.language.tr("No hay conexion con el broker.", "Not connected to broker.")
            return
        }
        isSubmitting = true
        errorMessage = nil
        defer { isSubmitting = false }

        do {
            let cleanSummary = summary.trimmingCharacters(in: .whitespacesAndNewlines)
            let cleanCriteria = criteria.trimmingCharacters(in: .whitespacesAndNewlines)
            let cleanNotes = notes.trimmingCharacters(in: .whitespacesAndNewlines)
            let resp = try await client.createTrackerItem(
                CreateTrackerItemRequest(
                    projectPrefix: projectPrefix,
                    summary: cleanSummary,
                    priority: priority,
                    criteria: cleanCriteria.isEmpty ? nil : cleanCriteria,
                    notes: cleanNotes.isEmpty ? nil : cleanNotes,
                    links: links
                )
            )
            var uploadFailures: [String] = []
            for att in queuedAttachments {
                do {
                    _ = try await client.uploadTaskAttachment(
                        itemId: resp.item.id,
                        filename: att.filename,
                        mimeType: att.mimeType,
                        data: att.data
                    )
                } catch {
                    uploadFailures.append(att.filename)
                }
            }
            await store.refreshTrackersOnly()
            if uploadFailures.isEmpty {
                store.showNotice(store.language.tr("Tarea \(resp.item.key) creada.", "Task \(resp.item.key) created."))
                onCreated(resp.item)
                dismiss()
            } else {
                errorMessage = store.language.tr(
                    "Tarea \(resp.item.key) creada, pero fallaron adjuntos: \(uploadFailures.joined(separator: ", ")).",
                    "Task \(resp.item.key) created, but attachments failed: \(uploadFailures.joined(separator: ", "))."
                )
            }
        } catch {
            errorMessage = error.localizedDescription
        }
    }
}
