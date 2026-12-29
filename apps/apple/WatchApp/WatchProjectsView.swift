import SwiftUI
import WatchKit

struct WatchProjectsView: View {
    @EnvironmentObject var sessionManager: WatchSessionManager
    let connectionEpoch: UUID
    let client: WatchBrokerClient
    let capabilities: WatchCapabilitiesResponse?
    let trackerProvider: String
    let items: [WatchTrackerItem]
    let activeSessionId: String?
    let activeSessionReadOnly: Bool
    let isLoading: Bool
    let onRefresh: () -> Void
    let onDispatched: (String) -> Void

    @State private var selectedItem: WatchTrackerItem?
    @State private var isDispatching = false
    @State private var feedback = ""

    private var theme: WatchTheme { sessionManager.config.theme }

    private var trackersEnabled: Bool {
        capabilities?.features.trackers ?? false
    }

    var body: some View {
        NavigationStack {
            List {
                if !feedback.isEmpty {
                    Text(feedback)
                        .font(.caption2)
                        .foregroundStyle(theme.accentPrimary)
                        .listRowBackground(theme.bgCard)
                }

                if trackersEnabled {
                    Section("Tracker (\(trackerProvider))") {
                        if isLoading && items.isEmpty {
                            ProgressView("Cargando tareas...")
                                .listRowBackground(theme.bgCard)
                        } else if items.isEmpty {
                            Text(sessionManager.config.hasCredentials ? "Sin tareas activas" : "Esperando sincronizacion iPhone")
                                .font(.caption2)
                                .foregroundStyle(theme.textSecondary)
                                .listRowBackground(theme.bgCard)
                        } else {
                            ForEach(items) { item in
                                Button {
                                    selectedItem = item
                                } label: {
                                    VStack(alignment: .leading, spacing: 3) {
                                        HStack(spacing: 6) {
                                            Text(item.key)
                                                .font(.caption2.bold())
                                                .foregroundStyle(theme.accentPrimary)
                                            Text(item.status)
                                                .font(.caption2)
                                                .foregroundStyle(theme.textSecondary)
                                        }
                                        Text(item.summary)
                                            .font(.caption2)
                                            .foregroundStyle(theme.textPrimary)
                                            .lineLimit(2)
                                    }
                                }
                                .listRowBackground(theme.bgCard)
                            }
                        }
                    }
                } else {
                    Section("Tracker") {
                        Text(sessionManager.config.hasCredentials ? "Deshabilitado en este perfil" : "Abre AIPA en iPhone para sincronizar")
                            .font(.caption2)
                            .foregroundStyle(theme.textSecondary)
                            .listRowBackground(theme.bgCard)
                    }
                }

                Section("Reloj") {
                    Toggle(
                        "Bloqueo solo lectura",
                        isOn: Binding(
                            get: { sessionManager.config.safeReadOnlyMode },
                            set: { sessionManager.toggleSafeMode($0) }
                        )
                    )
                    .listRowBackground(theme.bgCard)
                    Toggle(
                        "Voz en respuestas",
                        isOn: Binding(
                            get: { sessionManager.config.autoSpeakReplies },
                            set: { sessionManager.toggleAutoSpeak($0) }
                        )
                    )
                    .listRowBackground(theme.bgCard)
                    Text(sessionManager.config.hasCredentials ? "Perfil: \(sessionManager.config.profile) · \(theme.name)" : "Abre AIPA en iPhone")
                        .font(.caption2)
                        .foregroundStyle(sessionManager.config.hasCredentials ? theme.speakingColor : theme.accentWarm)
                        .listRowBackground(theme.bgCard)
                }
            }
            .scrollContentBackground(.hidden)
            .background(WatchAmbientBackdrop(theme: theme))
            .navigationTitle("Tareas")
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    WatchRefreshToolbarButton(theme: theme, isLoading: isLoading, action: onRefresh)
                }
            }
            .sheet(item: $selectedItem) { item in
                ScrollView {
                    VStack(alignment: .leading, spacing: 8) {
                        Text("\(item.key) · \(item.priority)")
                            .font(.caption2.bold())
                            .foregroundStyle(theme.accentPrimary)
                        Text(item.summary)
                            .font(.caption.bold())
                            .foregroundStyle(theme.textPrimary)
                        Text("Estado: \(item.status)")
                            .font(.caption2)
                            .foregroundStyle(theme.textSecondary)
                        Button {
                            Task { await dispatch(item) }
                        } label: {
                            if isDispatching {
                                ProgressView()
                            } else {
                                Label("Despachar a agente", systemImage: "paperplane.fill")
                                    .font(.caption.bold())
                            }
                        }
                        .buttonStyle(.borderedProminent)
                        .tint(theme.accentPrimary)
                        .disabled(sessionManager.config.safeReadOnlyMode || activeSessionReadOnly || isDispatching)
                        .watchPrimaryHandGesture(enabled: !sessionManager.config.safeReadOnlyMode && !activeSessionReadOnly && !isDispatching)
                    }
                    .padding(.horizontal, 4)
                }
                .background(WatchAmbientBackdrop(theme: theme))
            }
        }
    }

    private func dispatch(_ item: WatchTrackerItem) async {
        guard !activeSessionReadOnly else { return }
        guard sessionManager.connectionEpoch == connectionEpoch else { return }
        isDispatching = true
        defer { isDispatching = false }
        do {
            let res = try await client.dispatchTrackerItem(
                config: sessionManager.config,
                itemId: item.id,
                sessionId: activeSessionId
            )
            guard sessionManager.connectionEpoch == connectionEpoch else { return }
            WKInterfaceDevice.current().play(.success)
            let msg = "\(item.key) despachada a \(res.session.title)"
            feedback = msg
            selectedItem = nil
            onDispatched(msg)
        } catch {
            WKInterfaceDevice.current().play(.failure)
            feedback = error.localizedDescription
        }
    }
}
