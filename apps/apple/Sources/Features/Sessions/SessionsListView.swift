import AipaCore
import SwiftUI

struct SessionsListView: View {
    @Bindable var store: AppStore
    var recorder: AudioRecorderService

    @State private var searchText = ""
    @State private var showArchived = false
    @State private var showCreateSheet = false
    @State private var navSession: AgentSession?

    private var palette: AipaPalette { store.palette }

    private var filteredSessions: [AgentSession] {
        let base = showArchived ? store.sessions.filter(\.archived) : store.primarySessions
        let query = searchText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !query.isEmpty else { return base }
        return base.filter {
            $0.title.localizedStandardContains(query) || $0.workspaceName.localizedStandardContains(query)
        }
    }

    private var anchorSessionInFilter: AgentSession? {
        guard !showArchived else { return nil }
        guard let anchorId = store.anchorSession?.id else { return nil }
        return filteredSessions.first { $0.id == anchorId }
    }

    private var pinnedSessionsInFilter: [AgentSession] {
        guard !showArchived else { return [] }
        let anchorId = store.anchorSession?.id
        return filteredSessions.filter { $0.pinned && $0.id != anchorId }
    }

    private var regularSessionsInFilter: [AgentSession] {
        if showArchived { return filteredSessions }
        let anchorId = store.anchorSession?.id
        return filteredSessions.filter { !$0.pinned && $0.id != anchorId }
    }

    var body: some View {
        NavigationStack {
            List {
                if showArchived {
                    Section(store.language.tr("Archivadas", "Archived")) {
                        ForEach(filteredSessions) { session in
                            sessionListRow(session)
                        }
                    }
                } else {
                    if let anchor = anchorSessionInFilter {
                        Section {
                            sessionListRow(anchor)
                        } header: {
                            Label(store.language.tr("Ancla", "Anchor"), systemImage: "anchor.circle.fill")
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(palette.accentPrimary)
                        }
                    }

                    if !pinnedSessionsInFilter.isEmpty {
                        Section {
                            ForEach(pinnedSessionsInFilter) { session in
                                sessionListRow(session)
                            }
                        } header: {
                            Label(store.language.tr("Fijadas", "Pinned"), systemImage: "pin.fill")
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(palette.accentWarm)
                        }
                    }

                    if !regularSessionsInFilter.isEmpty {
                        Section {
                            ForEach(regularSessionsInFilter) { session in
                                sessionListRow(session)
                            }
                        } header: {
                            Text(store.language.tr("Conversaciones", "Conversations"))
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(palette.textSecondary)
                        }
                    }
                }
            }
            .listStyle(.insetGrouped)
            .scrollContentBackground(.hidden)
            .background(palette.background)
            .searchable(text: $searchText, prompt: store.language.tr("Buscar conversaciones", "Search conversations"))
            .refreshable { await store.refreshAll() }
            .navigationTitle(store.language.tr("Conversaciones", "Conversations"))
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button {
                        showArchived.toggle()
                    } label: {
                        Image(systemName: showArchived ? "tray.full.fill" : "archivebox")
                    }
                    .accessibilityLabel(showArchived ? "Mostrar activas" : "Mostrar archivadas")
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button {
                        showCreateSheet = true
                    } label: {
                        Image(systemName: "plus")
                    }
                    .accessibilityLabel("Nueva conversacion")
                }
            }
            .overlay {
                if filteredSessions.isEmpty {
                    ContentUnavailableView(
                        showArchived ? "Sin archivadas" : "Sin conversaciones",
                        systemImage: "bubble.left.and.bubble.right",
                        description: Text("Crea una conversacion nueva o refresca para sincronizar con el broker.")
                    )
                }
            }
            .navigationDestination(item: $navSession) { session in
                TranscriptView(store: store, recorder: recorder, session: session)
            }
            .sheet(isPresented: $showCreateSheet) {
                CreateSessionSheet(store: store) { created in
                    navSession = created
                }
            }
            .onChange(of: store.openTranscriptSessionId) { _, newId in
                if let newId, navSession?.id != newId,
                   let match = store.sessions.first(where: { $0.id == newId }) {
                    navSession = match
                }
            }
        }
    }

    private func sessionListRow(_ session: AgentSession) -> some View {
        let isAnchor = session.id == store.anchorSession?.id
        return Button {
            store.selectedSessionId = session.id
            navSession = session
        } label: {
            sessionRow(session, isAnchor: isAnchor)
        }
        .listRowBackground(palette.card)
        .swipeActions(edge: .leading, allowsFullSwipe: true) {
            if !session.archived {
                Button {
                    store.setAnchorSession(session.id)
                    store.showNotice("Ancla: \(session.title)")
                } label: {
                    Label("Ancla", systemImage: "anchor.circle.fill")
                }
                .tint(palette.accentPrimary)
            }
        }
        .swipeActions(edge: .trailing, allowsFullSwipe: false) {
            Button(role: .destructive) {
                Task { await toggleArchive(session) }
            } label: {
                Label(
                    session.archived ? "Restaurar" : "Archivar",
                    systemImage: session.archived ? "tray.and.arrow.up" : "archivebox"
                )
            }
            if !session.archived {
                Button {
                    Task { await togglePin(session) }
                } label: {
                    Label(
                        session.pinned ? "Soltar" : "Fijar",
                        systemImage: session.pinned ? "pin.slash" : "pin"
                    )
                }
                .tint(palette.accentWarm)
            }
        }
        .contextMenu {
            if !session.archived {
                Button {
                    store.setAnchorSession(session.id)
                    store.showNotice("Ancla: \(session.title)")
                } label: {
                    Label(
                        isAnchor ? "Ya es el ancla" : "Establecer como ancla",
                        systemImage: "anchor.circle.fill"
                    )
                }
                .disabled(isAnchor)

                Button {
                    Task { await togglePin(session) }
                } label: {
                    Label(
                        session.pinned ? "Quitar fijado" : "Fijar conversacion",
                        systemImage: session.pinned ? "pin.slash" : "pin.fill"
                    )
                }

                Divider()
            }

            Button(role: .destructive) {
                Task { await toggleArchive(session) }
            } label: {
                Label(
                    session.archived ? "Restaurar conversacion" : "Archivar conversacion",
                    systemImage: session.archived ? "tray.and.arrow.up" : "archivebox"
                )
            }
        }
    }

    private func sessionRow(_ session: AgentSession, isAnchor: Bool) -> some View {
        let isUnread = store.unreadSessions.isUnread(session.id)
        return HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 6) {
                    if isUnread {
                        Circle()
                            .fill(palette.speaking)
                            .frame(width: 8, height: 8)
                    }
                    if isAnchor {
                        Image(systemName: "anchor.circle.fill")
                            .font(.subheadline)
                            .foregroundStyle(palette.accentPrimary)
                    } else if session.pinned {
                        Image(systemName: "pin.fill")
                            .font(.caption)
                            .foregroundStyle(palette.accentWarm)
                    }
                    Text(session.title)
                        .font(.subheadline.weight(isUnread ? .bold : .semibold))
                        .foregroundStyle(palette.textPrimary)
                        .lineLimit(1)
                    if isUnread {
                        Text("Nueva")
                            .font(.caption2.weight(.bold))
                            .foregroundStyle(.black)
                            .padding(.horizontal, 6)
                            .padding(.vertical, 1)
                            .background(palette.speaking, in: Capsule())
                    }
                }
                HStack(spacing: 6) {
                    if isAnchor {
                        Text("Ancla")
                            .font(.caption2.weight(.semibold))
                            .foregroundStyle(palette.accentPrimary)
                            .padding(.horizontal, 6)
                            .padding(.vertical, 1)
                            .background(palette.accentPrimary.opacity(0.14), in: Capsule())
                    } else if session.pinned {
                        Text("Fijada")
                            .font(.caption2.weight(.semibold))
                            .foregroundStyle(palette.accentWarm)
                            .padding(.horizontal, 6)
                            .padding(.vertical, 1)
                            .background(palette.accentWarm.opacity(0.14), in: Capsule())
                    }
                    Text(session.workspaceName)
                        .font(.caption)
                        .foregroundStyle(palette.textSecondary)
                        .lineLimit(1)
                    Text("·")
                        .foregroundStyle(palette.textSecondary)
                    Text(session.provider.capitalized)
                        .font(.caption2)
                        .foregroundStyle(palette.textSecondary)
                    if let model = session.model, !model.isEmpty {
                        Text("· \(model)")
                            .font(.caption2)
                            .foregroundStyle(palette.accentPrimary)
                            .lineLimit(1)
                    }
                }
            }
            Spacer()
            SessionStatusBadge(
                status: session.status,
                hasPending: !session.pendingInteractions.isEmpty,
                palette: palette
            )
        }
        .padding(.vertical, 4)
    }

    private func togglePin(_ session: AgentSession) async {
        guard let client = store.activeClient else { return }
        let epoch = store.profileEpoch
        do {
            try await client.patchAnnotations(sessionId: session.id, pinned: !session.pinned)
            guard store.profileEpoch == epoch else { return }
            await store.refreshAll()
        } catch {
            if store.profileEpoch == epoch { store.errorBanner = error.localizedDescription }
        }
    }

    private func toggleArchive(_ session: AgentSession) async {
        guard let client = store.activeClient else { return }
        let epoch = store.profileEpoch
        do {
            try await client.patchAnnotations(sessionId: session.id, archived: !session.archived)
            guard store.profileEpoch == epoch else { return }
            await store.refreshAll()
        } catch {
            if store.profileEpoch == epoch { store.errorBanner = error.localizedDescription }
        }
    }
}

private struct CreateSessionSheet: View {
    @Bindable var store: AppStore
    let onCreated: (AgentSession) -> Void
    @Environment(\.dismiss) private var dismiss

    @State private var title = ""
    @State private var prompt = ""
    @State private var selectedWorkspace = ""
    @State private var isCreating = false

    private var palette: AipaPalette { store.palette }

    var body: some View {
        NavigationStack {
            Form {
                Section("Workspace") {
                    if store.workspaces.isEmpty {
                        TextField("/ruta/al/workspace", text: $selectedWorkspace)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                    } else {
                        Picker("Proyecto", selection: $selectedWorkspace) {
                            ForEach(store.workspaces) { ws in
                                Text(ws.name).tag(ws.path)
                            }
                        }
                    }
                }
                Section("Detalles") {
                    TextField("Titulo (opcional)", text: $title)
                    TextField("Primer mensaje (opcional)", text: $prompt, axis: .vertical)
                        .lineLimit(2...5)
                }
            }
            .navigationTitle("Nueva conversacion")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancelar") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Crear") {
                        Task { await create() }
                    }
                    .disabled(isCreating || selectedWorkspace.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
            .onAppear {
                if selectedWorkspace.isEmpty {
                    selectedWorkspace = store.workspaces.first?.path ?? ""
                }
            }
        }
    }

    private func create() async {
        guard let client = store.activeClient else { return }
        let epoch = store.profileEpoch
        isCreating = true
        defer { isCreating = false }
        do {
            let created = try await client.createSession(
                workspace: selectedWorkspace,
                title: title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : title,
                initialPrompt: prompt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : prompt
            )
            guard store.profileEpoch == epoch else { return }
            await store.refreshAll()
            guard store.profileEpoch == epoch else { return }
            dismiss()
            onCreated(created)
        } catch {
            if store.profileEpoch == epoch { store.errorBanner = error.localizedDescription }
        }
    }
}
