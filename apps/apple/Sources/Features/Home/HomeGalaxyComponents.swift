import AipaCore
import SwiftUI

struct HomeRecordingControlsRow: View {
    let palette: AipaPalette
    let onCancel: () -> Void
    let onReview: () -> Void
    let onSend: () -> Void
    @Environment(\.locale) private var locale

    private var lang: AppLanguage {
        locale.language.languageCode?.identifier == "es" ? .es : .en
    }

    var body: some View {
        HStack(spacing: 10) {
            Button(action: onCancel) {
                Label(lang.tr("Cancelar", "Cancel"), systemImage: "xmark")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(palette.error)
                    .padding(.horizontal, 14)
                    .frame(minHeight: 40)
                    .background(palette.error.opacity(0.14), in: Capsule())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(lang.tr("Cancelar grabacion de voz", "Cancel voice recording"))

            Button(action: onReview) {
                Label(lang.tr("Revisar", "Review"), systemImage: "doc.text")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(palette.textPrimary)
                    .padding(.horizontal, 14)
                    .frame(minHeight: 40)
                    .background(palette.card.opacity(0.75), in: Capsule())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(lang.tr("Transcribir para revisar antes de enviar", "Transcribe to review before sending"))

            Button(action: onSend) {
                Label(lang.tr("Enviar", "Send"), systemImage: "arrow.up")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(.black)
                    .padding(.horizontal, 16)
                    .frame(minHeight: 40)
                    .background(palette.accentPrimary, in: Capsule())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(lang.tr("Detener y enviar nota de voz", "Stop and send voice note"))
        }
    }
}

struct HomeAnchorBar: View {
    let anchor: AgentSession
    var isUnread: Bool = false
    let palette: AipaPalette
    let onTap: () -> Void
    @Environment(\.locale) private var locale

    private var lang: AppLanguage {
        locale.language.languageCode?.identifier == "es" ? .es : .en
    }

    var body: some View {
        Button(action: onTap) {
            HStack(spacing: 12) {
                ZStack(alignment: .topTrailing) {
                    Image(systemName: "anchor.circle.fill")
                        .font(.title3)
                        .foregroundStyle(isUnread ? palette.speaking : palette.accentPrimary)
                    if isUnread {
                        Circle()
                            .fill(palette.speaking)
                            .frame(width: 9, height: 9)
                            .offset(x: 2, y: -2)
                            .shadow(color: palette.speaking.opacity(0.7), radius: 4)
                    }
                }
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 6) {
                        Text(anchor.title)
                            .font(.subheadline.weight(isUnread ? .bold : .semibold))
                            .foregroundStyle(palette.textPrimary)
                            .lineLimit(1)
                        Text(lang.tr("Ancla", "Anchor"))
                            .font(.caption2.weight(.semibold))
                            .foregroundStyle(palette.accentPrimary)
                            .padding(.horizontal, 6)
                            .padding(.vertical, 1)
                            .background(palette.accentPrimary.opacity(0.14), in: Capsule())
                        if isUnread {
                            Text(lang.tr("Nueva", "New"))
                                .font(.caption2.weight(.bold))
                                .foregroundStyle(.black)
                                .padding(.horizontal, 6)
                                .padding(.vertical, 1)
                                .background(palette.speaking, in: Capsule())
                        }
                    }
                    Text(anchor.preview ?? anchor.workspaceName)
                        .font(.caption)
                        .foregroundStyle(isUnread ? palette.textPrimary.opacity(0.85) : palette.textSecondary)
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
            .background(palette.card.opacity(isUnread ? 0.86 : 0.68), in: .rect(cornerRadius: 20))
            .overlay(
                RoundedRectangle(cornerRadius: 20)
                    .stroke(isUnread ? palette.speaking.opacity(0.55) : .clear, lineWidth: 1.2)
            )
        }
        .buttonStyle(.plain)
    }
}

struct HomeActiveConversationsSection: View {
    let items: [AgentSession]
    let unreadIds: Set<String>
    let palette: AipaPalette
    let onSelect: (AgentSession) -> Void
    let onShowAll: () -> Void
    @Environment(\.locale) private var locale

    private var lang: AppLanguage {
        locale.language.languageCode?.identifier == "es" ? .es : .en
    }

    var body: some View {
        let runningCount = items.filter { $0.isRunning || $0.isWaiting }.count
        let unreadCount = items.filter { unreadIds.contains($0.id) }.count
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 6) {
                Circle()
                    .fill(runningCount > 0 ? palette.working : palette.speaking)
                    .frame(width: 7, height: 7)
                Text(
                    runningCount > 0
                        ? lang.tr("En ejecucion (\(runningCount))", "Running (\(runningCount))")
                        : (unreadCount > 0 ? lang.tr("Sin leer (\(unreadCount))", "Unread (\(unreadCount))") : lang.tr("Recientes", "Recent"))
                )
                .font(.caption.weight(.semibold))
                .foregroundStyle(palette.textSecondary)
                Spacer()
                Button(lang.tr("Ver todas", "See all"), action: onShowAll)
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
        let isUnread = unreadIds.contains(session.id)
        let dotColor = session.isWaiting ? palette.waiting : (session.isRunning ? palette.working : palette.speaking)
        return Button {
            onSelect(session)
        } label: {
            HStack(spacing: 10) {
                Circle()
                    .fill(dotColor)
                    .frame(width: 9, height: 9)
                    .shadow(color: (session.isRunning || session.isWaiting || isUnread) ? dotColor.opacity(0.65) : .clear, radius: 4)

                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 6) {
                        Text(session.title)
                            .font(.subheadline.weight(isUnread ? .bold : .medium))
                            .foregroundStyle(palette.textPrimary)
                            .lineLimit(1)
                        if isUnread {
                            Text(lang.tr("Nueva", "New"))
                                .font(.caption2.weight(.bold))
                                .foregroundStyle(.black)
                                .padding(.horizontal, 6)
                                .padding(.vertical, 1)
                                .background(palette.speaking, in: Capsule())
                        }
                    }
                    Text(
                        session.isWaiting
                            ? lang.tr("Esperando aprobacion", "Waiting for approval")
                            : (session.isRunning ? lang.tr("Trabajando · \(session.workspaceName)", "Working · \(session.workspaceName)") : (session.preview ?? session.workspaceName))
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
            .background(palette.card.opacity(isUnread ? 0.78 : 0.56), in: .rect(cornerRadius: 16))
        }
        .buttonStyle(.plain)
    }
}
