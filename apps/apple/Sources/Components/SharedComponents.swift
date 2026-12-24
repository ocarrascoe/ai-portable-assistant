import AipaCore
import SwiftUI

struct BannerStrip: View {
    let text: String
    let icon: String
    let tint: Color
    let background: Color
    let border: Color
    let onDismiss: () -> Void

    var body: some View {
        HStack(spacing: 10) {
            Image(systemName: icon)
                .foregroundStyle(tint)
            Text(text)
                .font(.footnote.weight(.medium))
                .foregroundStyle(.white)
                .lineLimit(2)
            Spacer(minLength: 4)
            Button(action: onDismiss) {
                Image(systemName: "xmark")
                    .font(.caption.bold())
                    .foregroundStyle(.white.opacity(0.75))
                    .frame(width: 28, height: 28)
            }
            .accessibilityLabel("Cerrar aviso")
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 10)
        .background(background, in: .rect(cornerRadius: 12))
        .overlay(RoundedRectangle(cornerRadius: 12).stroke(border, lineWidth: 1))
    }
}

struct SessionStatusBadge: View {
    let status: String
    let hasPending: Bool
    let palette: AipaPalette

    private var color: Color {
        if hasPending || status.lowercased() == "waiting" { return palette.waiting }
        switch status.lowercased() {
        case "running": return palette.working
        case "error": return palette.error
        default: return palette.speaking
        }
    }

    private var label: String {
        if hasPending || status.lowercased() == "waiting" { return "Esperando" }
        switch status.lowercased() {
        case "running": return "Trabajando"
        case "error": return "Error"
        default: return "Lista"
        }
    }

    var body: some View {
        HStack(spacing: 5) {
            Circle()
                .fill(color)
                .frame(width: 7, height: 7)
            Text(label)
                .font(.caption2.weight(.semibold))
                .foregroundStyle(color)
        }
        .padding(.horizontal, 8)
        .padding(.vertical, 4)
        .background(color.opacity(0.14), in: Capsule())
    }
}

struct CardSurfaceModifier: ViewModifier {
    let palette: AipaPalette

    func body(content: Content) -> some View {
        content
            .padding(14)
            .background(palette.card, in: .rect(cornerRadius: 14))
            .overlay(RoundedRectangle(cornerRadius: 14).stroke(palette.border, lineWidth: 1))
    }
}

extension View {
    func aipaCard(palette: AipaPalette) -> some View {
        modifier(CardSurfaceModifier(palette: palette))
    }
}

struct ClipboardButton: View {
    let label: String
    let value: String
    let palette: AipaPalette
    @State private var copied = false

    var body: some View {
        Button {
            #if canImport(UIKit)
            UIPasteboard.general.string = value
            #endif
            copied = true
            Task {
                try? await Task.sleep(nanoseconds: 1_800_000_000)
                copied = false
            }
        } label: {
            Label(copied ? "Copiado" : label, systemImage: copied ? "checkmark" : "doc.on.doc")
                .font(.caption.weight(.semibold))
                .padding(.horizontal, 10)
                .padding(.vertical, 6)
                .background(palette.elevated, in: .rect(cornerRadius: 8))
                .foregroundStyle(copied ? palette.speaking : palette.accentPrimary)
        }
        .buttonStyle(.plain)
    }
}

struct CopyCommandCard: View {
    let title: String
    let command: String
    let palette: AipaPalette

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text(title)
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(palette.textSecondary)
                Spacer()
                ClipboardButton(label: "Copiar", value: command, palette: palette)
            }
            Text(command)
                .font(.caption.monospaced())
                .foregroundStyle(palette.textPrimary)
                .textSelection(.enabled)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(10)
                .background(palette.background, in: .rect(cornerRadius: 8))
        }
        .padding(12)
        .background(palette.elevated, in: .rect(cornerRadius: 12))
    }
}
