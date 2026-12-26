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
                            Text("\(store.pendingApprovals.count) aprobacion(es) pendiente(s)")
                                .font(.subheadline.weight(.semibold))
                                .foregroundStyle(palette.textPrimary)
                        }
                        .listRowBackground(palette.card)
                    } header: {
                        Text("Requiere tu atencion")
                    }
                }

                if !runningSessions.isEmpty {
                    Section("En ejecucion ahora") {
                        ForEach(runningSessions) { session in
                            sessionButton(session, badge: session.isWaiting ? "Espera" : "Activa", color: session.isWaiting ? palette.waiting : palette.working)
                        }
                    }
                }

                if !unreadSessions.isEmpty {
                    Section("Respuestas sin leer") {
                        ForEach(unreadSessions) { session in
                            sessionButton(session, badge: "Nueva", color: palette.speaking)
                        }
                    }
                }

                if !unreadNotifications.isEmpty {
                    Section("Alertas recientes") {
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
                    Section("Tareas abiertas por proyecto") {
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
                                            Text("\(group.count) abierta(s)")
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
            .navigationTitle("Resumen del dia")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button {
                        SpeechSynthesizer.shared.speakConcise(spokenSummary)
                    } label: {
                        Image(systemName: "speaker.wave.2.fill")
                    }
                    .accessibilityLabel("Escuchar resumen")
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Listo") { dismiss() }
                }
            }
            .refreshable { await store.refreshAll() }
        }
    }

    private var summaryHeader: some View {
        let openTasks = store.trackerItems.filter { $0.bucket != .done }.count
        return Section {
            HStack(spacing: 12) {
                statPill(value: runningSessions.count, label: "Activas", color: palette.working)
                statPill(value: unreadSessions.count, label: "Sin leer", color: palette.speaking)
                statPill(value: openTasks, label: "Tareas", color: palette.accentPrimary)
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
        return "Resumen de \(store.assistantName). \(runningSessions.count) sesiones activas, \(unreadSessions.count) chats sin leer, \(store.pendingApprovals.count) aprobaciones pendientes y \(openTasks) tareas abiertas en \(pendingByProject.count) proyectos."
    }
}
