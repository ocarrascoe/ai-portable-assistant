import AipaCore
import SwiftUI

struct SessionsListView: View {
    @Bindable var store: AppStore
    var recorder: AudioRecorderService

    @State private var searchText = ""
    @State private var showArchived = false
    @State private var showCreateSheet = false
    @State private var navSession: AgentSession?
    @State private var showAutomations = true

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

    private var automationsInFilter: [(name: String, latest: AgentSession, runCount: Int)] {
        guard !showArchived else { return [] }
        let base = store.automationSessions
        let query = searchText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !query.isEmpty else { return base }
        return base.filter {
            $0.name.localizedStandardContains(query)
                || $0.latest.title.localizedStandardContains(query)
                || $0.latest.workspaceName.localizedStandardContains(query)
        }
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

                    if !automationsInFilter.isEmpty {
                        Section {
                            DisclosureGroup(isExpanded: $showAutomations) {
                                ForEach(automationsInFilter, id: \.name) { entry in
                                    automationListRow(entry.latest, automationName: entry.name, runCount: entry.runCount)
                                }
                            } label: {
                                HStack(spacing: 8) {
                                    Image(systemName: "clock.arrow.trianglehead.2.counterclockwise.rotate.90")
                                        .font(.caption.weight(.semibold))
                                        .foregroundStyle(palette.accentWarm)
                                    Text(store.language.tr("Automatizaciones", "Automations"))
                                        .font(.subheadline.weight(.semibold))
                                        .foregroundStyle(palette.textPrimary)
                                    Spacer()
                                    Text("\(automationsInFilter.count)")
                                        .font(.caption2.weight(.bold))
                                        .foregroundStyle(palette.textSecondary)
                                        .padding(.horizontal, 7)
                                        .padding(.vertical, 2)
                                        .background(palette.border.opacity(0.45), in: Capsule())
                                }
                            }
                        } footer: {
                            Text(store.language.tr(
                                "Solo se muestra la ultima ejecucion de cada automatizacion.",
                                "Only the latest run of each automation is shown."
                            ))
                            .font(.caption2)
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
                    .accessibilityLabel(showArchived ? store.language.tr("Mostrar activas", "Show active") : store.language.tr("Mostrar archivadas", "Show archived"))
                }
                if !store.unreadSessions.isEmpty {
                    ToolbarItem(placement: .topBarTrailing) {
                        Button {
                            store.markAllSessionsRead()
                        } label: {
                            Image(systemName: "checkmark.circle")
                        }
                        .accessibilityLabel(store.language.tr("Marcar todas como leidas", "Mark all as read"))
                    }
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button {
                        showCreateSheet = true
                    } label: {
                        Image(systemName: "plus")
                    }
                    .accessibilityLabel(store.language.tr("Nueva conversacion", "New conversation"))
                }
            }
            .overlay {
                if filteredSessions.isEmpty && automationsInFilter.isEmpty {
                    ContentUnavailableView(
                        showArchived ? store.language.tr("Sin archivadas", "No archived chats") : store.language.tr("Sin conversaciones", "No conversations"),
                        systemImage: "bubble.left.and.bubble.right",
                        description: Text(store.language.tr("Crea una conversacion nueva o refresca para sincronizar con el broker.", "Create a new conversation or refresh to sync with the broker."))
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

    private func automationListRow(_ session: AgentSession, automationName: String, runCount: Int) -> some View {
        Button {
            store.selectedSessionId = session.id
            store.markSessionRead(session.id)
            navSession = session
        } label: {
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 4) {
                    Text(automationName)
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(palette.textPrimary)
                        .lineLimit(1)
                    HStack(spacing: 6) {
                        Text(store.language.tr("Ultima: \(session.title)", "Latest: \(session.title)"))
                            .font(.caption)
                            .foregroundStyle(palette.textSecondary)
                            .lineLimit(1)
                        if runCount > 1 {
                            Text(store.language.tr("\(runCount) ejec.", "\(runCount) runs"))
                                .font(.caption2.weight(.semibold))
                                .foregroundStyle(palette.accentWarm)
                                .padding(.horizontal, 6)
                                .padding(.vertical, 1)
                                .background(palette.accentWarm.opacity(0.14), in: Capsule())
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
        .listRowBackground(palette.card)
    }

    private func sessionListRow(_ session: AgentSession) -> some View {
        let isAnchor = session.id == store.anchorSession?.id
        return Button {
            store.selectedSessionId = session.id
            store.markSessionRead(session.id)
            navSession = session
        } label: {
            sessionRow(session, isAnchor: isAnchor)
        }
        .listRowBackground(palette.card)
        .swipeActions(edge: .leading, allowsFullSwipe: true) {
            if !session.archived {
                Button {
                    store.setAnchorSession(session.id)
                    store.showNotice(store.language.tr("Ancla: \(session.title)", "Anchor: \(session.title)"))
                } label: {
                    Label(store.language.tr("Ancla", "Anchor"), systemImage: "anchor.circle.fill")
                }
                .tint(palette.accentPrimary)
            }
        }
        .swipeActions(edge: .trailing, allowsFullSwipe: false) {
            Button(role: .destructive) {
                Task { await toggleArchive(session) }
            } label: {
                Label(
                    session.archived ? store.language.tr("Restaurar", "Restore") : store.language.tr("Archivar", "Archive"),
                    systemImage: session.archived ? "tray.and.arrow.up" : "archivebox"
                )
            }
            .disabled(!session.canAnnotate)
            if !session.archived {
                Button {
                    Task { await togglePin(session) }
                } label: {
                    Label(
                        session.pinned ? store.language.tr("Soltar", "Unpin") : store.language.tr("Fijar", "Pin"),
                        systemImage: session.pinned ? "pin.slash" : "pin"
                    )
                }
                .tint(palette.accentWarm)
                .disabled(!session.canAnnotate)
            }
        }
        .contextMenu {
            if !session.archived {
                Button {
                    store.setAnchorSession(session.id)
                    store.showNotice(store.language.tr("Ancla: \(session.title)", "Anchor: \(session.title)"))
                } label: {
                    Label(
                        isAnchor ? store.language.tr("Ya es el ancla", "Already anchor") : store.language.tr("Establecer como ancla", "Set as anchor"),
                        systemImage: "anchor.circle.fill"
                    )
                }
                .disabled(isAnchor)

                Button {
                    Task { await togglePin(session) }
                } label: {
                    Label(
                        session.pinned ? store.language.tr("Quitar fijado", "Unpin conversation") : store.language.tr("Fijar conversacion", "Pin conversation"),
                        systemImage: session.pinned ? "pin.slash" : "pin.fill"
                    )
                }
                .disabled(!session.canAnnotate)

                Divider()
            }

            Button(role: .destructive) {
                Task { await toggleArchive(session) }
            } label: {
                Label(
                    session.archived ? store.language.tr("Restaurar conversacion", "Restore conversation") : store.language.tr("Archivar conversacion", "Archive conversation"),
                    systemImage: session.archived ? "tray.and.arrow.up" : "archivebox"
                )
            }
            .disabled(!session.canAnnotate)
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
                        Text(store.language.tr("Nueva", "New"))
                            .font(.caption2.weight(.bold))
                            .foregroundStyle(.black)
                            .padding(.horizontal, 6)
                            .padding(.vertical, 1)
                            .background(palette.speaking, in: Capsule())
                    }
                }
                HStack(spacing: 6) {
                    if isAnchor {
                        Text(store.language.tr("Ancla", "Anchor"))
                            .font(.caption2.weight(.semibold))
                            .foregroundStyle(palette.accentPrimary)
                            .padding(.horizontal, 6)
                            .padding(.vertical, 1)
                            .background(palette.accentPrimary.opacity(0.14), in: Capsule())
                    } else if session.pinned {
                        Text(store.language.tr("Fijada", "Pinned"))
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
                        TextField(store.language.tr("/ruta/al/workspace", "/path/to/workspace"), text: $selectedWorkspace)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                    } else {
                        Picker(store.language.tr("Proyecto", "Project"), selection: $selectedWorkspace) {
                            ForEach(store.workspaces) { ws in
                                Text(ws.name).tag(ws.path)
                            }
                        }
                    }
                }
                Section(store.language.tr("Detalles", "Details")) {
                    TextField(store.language.tr("Titulo (opcional)", "Title (optional)"), text: $title)
                    TextField(store.language.tr("Primer mensaje (opcional)", "First message (optional)"), text: $prompt, axis: .vertical)
                        .lineLimit(2...5)
                }
            }
            .navigationTitle(store.language.tr("Nueva conversacion", "New conversation"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(store.language.tr("Cancelar", "Cancel")) { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(store.language.tr("Crear", "Create")) {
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
