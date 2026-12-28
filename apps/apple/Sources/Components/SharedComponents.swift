import AipaCore
import SwiftUI

struct BannerStrip: View {
    let text: String
    let icon: String
    let tint: Color
    let background: Color
    let border: Color
    let onDismiss: () -> Void
    @State private var expanded = false
    @Environment(\.locale) private var locale

    private var lang: AppLanguage {
        locale.language.languageCode?.identifier == "es" ? .es : .en
    }

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            Button {
                withAnimation(.easeInOut(duration: 0.2)) {
                    expanded.toggle()
                }
            } label: {
                HStack(alignment: .top, spacing: 10) {
                    Image(systemName: icon)
                        .foregroundStyle(tint)
                        .padding(.top, 2)
                    Text(text)
                        .font(.subheadline.weight(.medium))
                        .foregroundStyle(.white)
                        .multilineTextAlignment(.leading)
                        .lineLimit(expanded ? nil : 2)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
            .buttonStyle(.plain)
            .accessibilityLabel(expanded ? lang.tr("Contraer aviso", "Collapse notice") : lang.tr("Expandir aviso", "Expand notice"))

            Button(action: onDismiss) {
                Image(systemName: "xmark")
                    .font(.caption.bold())
                    .foregroundStyle(.white.opacity(0.75))
                    .frame(width: 28, height: 28)
            }
            .accessibilityLabel(lang.tr("Cerrar aviso", "Dismiss notice"))
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
        .background(background.opacity(0.95), in: .rect(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).stroke(border, lineWidth: 1))
    }
}

struct SessionStatusBadge: View {
    let status: String
    let hasPending: Bool
    let palette: AipaPalette
    @Environment(\.locale) private var locale

    private var lang: AppLanguage {
        locale.language.languageCode?.identifier == "es" ? .es : .en
    }

    private var color: Color {
        if hasPending || status.lowercased() == "waiting" { return palette.waiting }
        switch status.lowercased() {
        case "running": return palette.working
        case "error": return palette.error
        default: return palette.speaking
        }
    }

    private var label: String {
        if hasPending || status.lowercased() == "waiting" { return lang.tr("Esperando", "Waiting") }
        switch status.lowercased() {
        case "running": return lang.tr("Trabajando", "Working")
        case "error": return lang.tr("Error", "Error")
        default: return lang.tr("Lista", "Ready")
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
    @Environment(\.locale) private var locale

    private var lang: AppLanguage {
        locale.language.languageCode?.identifier == "es" ? .es : .en
    }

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
            Label(copied ? lang.tr("Copiado", "Copied") : label, systemImage: copied ? "checkmark" : "doc.on.doc")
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
    @Environment(\.locale) private var locale

    private var lang: AppLanguage {
        locale.language.languageCode?.identifier == "es" ? .es : .en
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text(title)
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(palette.textSecondary)
                Spacer()
                ClipboardButton(label: lang.tr("Copiar", "Copy"), value: command, palette: palette)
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
