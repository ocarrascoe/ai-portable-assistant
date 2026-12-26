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

struct TranscriptBubble: View {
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
