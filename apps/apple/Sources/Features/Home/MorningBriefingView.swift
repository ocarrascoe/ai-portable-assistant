import AipaCore
import SwiftUI

struct MorningBriefingView: View {
    @Bindable var store: AppStore
    @Environment(\.dismiss) private var dismiss

    private var palette: AipaPalette { store.palette }

    private var unreadSessions: [AgentSession] {
        store.primarySessions.filter { store.unreadSessions.isUnread($0.id) }
    }

    private var runningSessions: [AgentSession] {
        store.primarySessions.filter { $0.isRunning || $0.isWaiting }
    }

    private var pendingByProject: [(project: String, count: Int, topTask: TrackerItem)] {
        let open = store.trackerItems.filter { $0.bucket != .done }
        let grouped = Dictionary(grouping: open, by: \.projectGroup)
        return grouped.keys.sorted().compactMap { key in
            guard let items = grouped[key], let first = items.first else { return nil }
            return (project: key, count: items.count, topTask: first)
        }
    }

    private var unreadNotifications: [NotificationHistoryEntry] {
        store.notificationHistory.filter { !$0.read }
    }

    var body: some View {
        NavigationStack {
            List {
                summaryHeader

                if !store.pendingApprovals.isEmpty {
                    Section {
                        HStack {
                            Image(systemName: "shield.lefthalf.filled")
                                .foregroundStyle(palette.waiting)
                            Text(store.language.tr("\(store.pendingApprovals.count) aprobacion(es) pendiente(s)", "\(store.pendingApprovals.count) pending approval(s)"))
                                .font(.subheadline.weight(.semibold))
                                .foregroundStyle(palette.textPrimary)
                        }
                        .listRowBackground(palette.card)
                    } header: {
                        Text(store.language.tr("Requiere tu atencion", "Needs your attention"))
                    }
                }

                if !runningSessions.isEmpty {
                    Section(store.language.tr("En ejecucion ahora", "Running now")) {
                        ForEach(runningSessions) { session in
                            sessionButton(session, badge: session.isWaiting ? store.language.tr("Espera", "Waiting") : store.language.tr("Activa", "Active"), color: session.isWaiting ? palette.waiting : palette.working)
                        }
                    }
                }

                if !unreadSessions.isEmpty {
                    Section(store.language.tr("Respuestas sin leer", "Unread replies")) {
                        ForEach(unreadSessions) { session in
                            sessionButton(session, badge: store.language.tr("Nueva", "New"), color: palette.speaking)
                        }
                    }
                }

                if !unreadNotifications.isEmpty {
                    Section(store.language.tr("Alertas recientes", "Recent alerts")) {
                        ForEach(unreadNotifications.prefix(6)) { entry in
                            Button {
                                if !entry.conversationId.isEmpty {
                                    store.selectedSessionId = entry.conversationId
                                    store.openTranscriptSessionId = entry.conversationId
                                    store.selectedTab = .sessions
                                    dismiss()
                                }
                            } label: {
                                VStack(alignment: .leading, spacing: 3) {
                                    Text(entry.title)
                                        .font(.subheadline.weight(.semibold))
                                        .foregroundStyle(palette.textPrimary)
                                        .lineLimit(1)
                                    Text(entry.summary)
                                        .font(.caption)
                                        .foregroundStyle(palette.textSecondary)
                                        .lineLimit(2)
                                }
                                .padding(.vertical, 2)
                            }
                            .listRowBackground(palette.card)
                        }
                    }
                }

                if !pendingByProject.isEmpty {
                    Section(store.language.tr("Tareas abiertas por proyecto", "Open tasks by project")) {
                        ForEach(pendingByProject, id: \.project) { group in
                            Button {
                                store.selectedTab = .projects
                                dismiss()
                            } label: {
                                HStack(spacing: 10) {
                                    VStack(alignment: .leading, spacing: 3) {
                                        HStack(spacing: 6) {
                                            Text(group.project)
                                                .font(.subheadline.weight(.bold))
                                                .foregroundStyle(palette.accentPrimary)
                                            Text(store.language.tr("\(group.count) abierta(s)", "\(group.count) open"))
                                                .font(.caption2.weight(.semibold))
                                                .foregroundStyle(palette.textSecondary)
                                                .padding(.horizontal, 6)
                                                .padding(.vertical, 2)
                                                .background(palette.elevated, in: Capsule())
                                        }
                                        Text("\(group.topTask.key): \(group.topTask.summary)")
                                            .font(.caption)
                                            .foregroundStyle(palette.textSecondary)
                                            .lineLimit(1)
                                    }
                                    Spacer()
                                    Image(systemName: "chevron.right")
                                        .font(.caption.weight(.semibold))
                                        .foregroundStyle(palette.textSecondary)
                                }
                            }
                            .listRowBackground(palette.card)
                        }
                    }
                }
            }
            .listStyle(.insetGrouped)
            .scrollContentBackground(.hidden)
            .background(palette.background)
            .navigationTitle(store.language.tr("Resumen del dia", "Morning briefing"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button {
                        SpeechSynthesizer.shared.speakConcise(spokenSummary)
                    } label: {
                        Image(systemName: "speaker.wave.2.fill")
                    }
                    .accessibilityLabel(store.language.tr("Escuchar resumen", "Listen to briefing"))
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(store.language.tr("Listo", "Done")) { dismiss() }
                }
            }
            .refreshable { await store.refreshAll() }
        }
    }

    private var summaryHeader: some View {
        let openTasks = store.trackerItems.filter { $0.bucket != .done }.count
        return Section {
            HStack(spacing: 12) {
                statPill(value: runningSessions.count, label: store.language.tr("Activas", "Active"), color: palette.working)
                statPill(value: unreadSessions.count, label: store.language.tr("Sin leer", "Unread"), color: palette.speaking)
                statPill(value: openTasks, label: store.language.tr("Tareas", "Tasks"), color: palette.accentPrimary)
            }
            .padding(.vertical, 4)
            .listRowBackground(Color.clear)
            .listRowInsets(EdgeInsets(top: 6, leading: 0, bottom: 6, trailing: 0))
        }
    }

    private func statPill(value: Int, label: String, color: Color) -> some View {
        VStack(spacing: 2) {
            Text(value, format: .number)
                .font(.title2.bold().monospacedDigit())
                .foregroundStyle(color)
            Text(label)
                .font(.caption2.weight(.semibold))
                .foregroundStyle(palette.textSecondary)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 10)
        .background(palette.card, in: .rect(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).stroke(palette.border.opacity(0.6), lineWidth: 1))
    }

    private func sessionButton(_ session: AgentSession, badge: String, color: Color) -> some View {
        Button {
            store.selectedSessionId = session.id
            store.openTranscriptSessionId = session.id
            store.selectedTab = .sessions
            dismiss()
        } label: {
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text(session.title)
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(palette.textPrimary)
                        .lineLimit(1)
                    Text(session.workspaceName)
                        .font(.caption)
                        .foregroundStyle(palette.textSecondary)
                }
                Spacer()
                Text(badge)
                    .font(.caption2.weight(.bold))
                    .foregroundStyle(.black)
                    .padding(.horizontal, 8)
                    .padding(.vertical, 3)
                    .background(color, in: Capsule())
            }
        }
        .listRowBackground(palette.card)
    }

    private var spokenSummary: String {
        let openTasks = store.trackerItems.filter { $0.bucket != .done }.count
        return store.language.tr(
            "Resumen de \(store.assistantName). \(runningSessions.count) sesiones activas, \(unreadSessions.count) chats sin leer, \(store.pendingApprovals.count) aprobaciones pendientes y \(openTasks) tareas abiertas en \(pendingByProject.count) proyectos.",
            "Briefing for \(store.assistantName). \(runningSessions.count) active sessions, \(unreadSessions.count) unread chats, \(store.pendingApprovals.count) pending approvals, and \(openTasks) open tasks across \(pendingByProject.count) projects."
        )
    }
}
