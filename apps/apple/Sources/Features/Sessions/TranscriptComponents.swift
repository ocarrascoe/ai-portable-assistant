import AipaCore
import SwiftUI
#if canImport(UIKit)
import UIKit
#endif

struct ScrollBottomObserver: ViewModifier {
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

struct TypingWorkingBubble: View {
    let actionText: String
    let palette: AipaPalette
    let onStop: () -> Void
    @Environment(\.locale) private var locale

    private var lang: AppLanguage {
        locale.language.languageCode?.identifier == "es" ? .es : .en
    }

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
                .accessibilityLabel(lang.tr("Detener tarea", "Stop task"))
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 10)
            .background(palette.card, in: .rect(cornerRadius: 16))
            .overlay(RoundedRectangle(cornerRadius: 16).stroke(palette.working.opacity(0.45), lineWidth: 1))
            Spacer(minLength: 44)
        }
    }
}

struct TranscriptBubble: View {
    let message: TranscriptMessage
    let palette: AipaPalette
    var sessionId: String? = nil
    var client: AipaBrokerClient? = nil

    var body: some View {
        HStack {
            if message.isUser { Spacer(minLength: 44) }
            VStack(alignment: .leading, spacing: 5) {
                MarkdownMessageView(
                    markdown: message.content,
                    isUser: message.isUser,
                    palette: palette,
                    sessionId: sessionId,
                    client: client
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
            .fixedSize(horizontal: false, vertical: true)
            if !message.isUser { Spacer(minLength: 32) }
        }
    }
}

struct QuickPromptEditorSheet: View {
    @Bindable var store: AppStore
    @Environment(\.dismiss) private var dismiss
    @State private var items: [QuickPromptChip] = []
    @State private var newLabel = ""
    @State private var newPrompt = ""
    @State private var newMode: QuickPromptChip.Mode = .send

    var body: some View {
        NavigationStack {
            List {
                Section(store.language.tr("Anadir acceso rapido", "Add quick prompt")) {
                    TextField(store.language.tr("Etiqueta corta", "Short label"), text: $newLabel)
                    TextField(store.language.tr("Prompt", "Prompt"), text: $newPrompt, axis: .vertical)
                        .lineLimit(2...4)
                    Picker(store.language.tr("Accion", "Action"), selection: $newMode) {
                        Text(store.language.tr("Enviar directo", "Send directly")).tag(QuickPromptChip.Mode.send)
                        Text(store.language.tr("Insertar en texto", "Insert in draft")).tag(QuickPromptChip.Mode.insert)
                    }
                    Button(store.language.tr("Agregar", "Add")) {
                        let lbl = newLabel.trimmingCharacters(in: .whitespacesAndNewlines)
                        let prm = newPrompt.trimmingCharacters(in: .whitespacesAndNewlines)
                        guard !lbl.isEmpty, !prm.isEmpty else { return }
                        items.append(QuickPromptChip(label: lbl, prompt: prm, mode: newMode))
                        newLabel = ""
                        newPrompt = ""
                    }
                }
                Section(store.language.tr("Configurados", "Configured")) {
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
            .navigationTitle(store.language.tr("Accesos rapidos", "Quick prompts"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(store.language.tr("Cancelar", "Cancel")) { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(store.language.tr("Guardar", "Save")) {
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
struct CameraCaptureView: UIViewControllerRepresentable {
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

        func imagePickerController(
            _ picker: UIImagePickerController,
            didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]
        ) {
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

struct PendingQuestionCard: View {
    let interaction: PendingInteraction
    let palette: AipaPalette
    let lang: AppLanguage
    let onAnswer: ([QuestionResponseItem]) -> Void
    let onCancel: () -> Void

    @State private var selectedByIndex: [Int: Set<String>] = [:]
    @State private var customTextByIndex: [Int: String] = [:]

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 6) {
                Image(systemName: "questionmark.circle.fill")
                    .foregroundStyle(palette.accentPrimary)
                Text(lang.tr("Pregunta del agente", "Agent question"))
                    .font(.caption.weight(.bold))
                    .foregroundStyle(palette.accentPrimary)
                Spacer()
                Button(lang.tr("Omitir", "Skip"), action: onCancel)
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(palette.textSecondary)
            }

            ForEach(Array(interaction.questions.enumerated()), id: \.offset) { qIdx, q in
                VStack(alignment: .leading, spacing: 8) {
                    Text(q.question)
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(palette.textPrimary)
                        .fixedSize(horizontal: false, vertical: true)

                    ForEach(q.options, id: \.self) { option in
                        let isSelected = selectedByIndex[qIdx, default: []].contains(option)
                        Button {
                            if interaction.questions.count == 1 && !q.isMultiSelect {
                                onAnswer([QuestionResponseItem(question: q.question, selectedOptions: [option])])
                            } else if q.isMultiSelect {
                                var set = selectedByIndex[qIdx, default: []]
                                if set.contains(option) { set.remove(option) } else { set.insert(option) }
                                selectedByIndex[qIdx] = set
                            } else {
                                selectedByIndex[qIdx] = [option]
                            }
                        } label: {
                            HStack(spacing: 8) {
                                Image(systemName: q.isMultiSelect ? (isSelected ? "checkmark.square.fill" : "square") : (isSelected ? "largecircle.fill.circle" : "circle"))
                                    .foregroundStyle(isSelected ? palette.accentPrimary : palette.textSecondary)
                                Text(option)
                                    .font(.caption.weight(.medium))
                                    .foregroundStyle(palette.textPrimary)
                                    .multilineTextAlignment(.leading)
                                    .fixedSize(horizontal: false, vertical: true)
                                Spacer(minLength: 0)
                            }
                            .padding(.horizontal, 10)
                            .padding(.vertical, 8)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(isSelected ? palette.accentPrimary.opacity(0.16) : palette.elevated, in: .rect(cornerRadius: 10))
                            .overlay(
                                RoundedRectangle(cornerRadius: 10)
                                    .stroke(isSelected ? palette.accentPrimary : palette.border.opacity(0.7), lineWidth: 1)
                            )
                        }
                        .buttonStyle(.plain)
                    }

                    HStack(spacing: 8) {
                        TextField(
                            lang.tr("Otra respuesta...", "Write your own answer..."),
                            text: Binding(
                                get: { customTextByIndex[qIdx] ?? "" },
                                set: { customTextByIndex[qIdx] = $0 }
                            )
                        )
                        .font(.caption)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 8)
                        .background(palette.elevated, in: .rect(cornerRadius: 10))
                        .foregroundStyle(palette.textPrimary)

                        let typed = (customTextByIndex[qIdx] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                        if interaction.questions.count == 1 && !q.isMultiSelect {
                            Button {
                                guard !typed.isEmpty else { return }
                                onAnswer([QuestionResponseItem(question: q.question, writeIn: typed)])
                            } label: {
                                Image(systemName: "arrow.up.circle.fill")
                                    .font(.title3)
                                    .foregroundStyle(typed.isEmpty ? palette.textSecondary : palette.accentPrimary)
                            }
                            .disabled(typed.isEmpty)
                        }
                    }
                }
            }

            if interaction.questions.count > 1 || interaction.questions.contains(where: \.isMultiSelect) {
                Button {
                    let items: [QuestionResponseItem] = interaction.questions.enumerated().map { idx, q in
                        let typed = (customTextByIndex[idx] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                        if !typed.isEmpty {
                            return QuestionResponseItem(question: q.question, writeIn: typed)
                        }
                        let selected = Array(selectedByIndex[idx, default: []])
                        return QuestionResponseItem(question: q.question, selectedOptions: selected)
                    }
                    onAnswer(items)
                } label: {
                    Text(lang.tr("Enviar respuesta", "Submit answer"))
                        .font(.caption.weight(.bold))
                        .foregroundStyle(.black)
                        .frame(maxWidth: .infinity, minHeight: 38)
                        .background(palette.accentPrimary, in: .rect(cornerRadius: 10))
                }
                .buttonStyle(.plain)
            }
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(palette.card, in: .rect(cornerRadius: 14))
        .overlay(
            RoundedRectangle(cornerRadius: 14)
                .stroke(palette.accentPrimary.opacity(0.55), lineWidth: 1)
        )
    }
}
