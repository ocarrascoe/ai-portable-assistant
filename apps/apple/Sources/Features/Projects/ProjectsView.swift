import AipaCore
import SwiftUI

struct ProjectsView: View {
    @Bindable var store: AppStore
    @Environment(\.horizontalSizeClass) private var sizeClass

    @State private var selectedProject: String = "ALL"
    @State private var statusFilter: TaskFilter = .pending
    @State private var kanbanMode = false
    @State private var didInitKanban = false
    @State private var selectedItem: TrackerItem?

    private var palette: AipaPalette { store.palette }

    enum TaskFilter: String, CaseIterable, Identifiable {
        case pending = "Por hacer"
        case inProgress = "En curso"
        case done = "Hechas"
        case all = "Todas"
        var id: String { rawValue }
    }

    private var projectGroups: [(name: String, openCount: Int, total: Int)] {
        let grouped = Dictionary(grouping: store.trackerItems, by: \.projectGroup)
        return grouped.keys.sorted().map { key in
            let list = grouped[key] ?? []
            let openCount = list.filter { $0.bucket != .done }.count
            return (key, openCount, list.count)
        }
    }

    private var filteredItems: [TrackerItem] {
        store.trackerItems.filter { item in
            let matchProject = (selectedProject == "ALL") || (item.projectGroup == selectedProject)
            guard matchProject else { return false }
            switch statusFilter {
            case .pending: return item.bucket == .pending
            case .inProgress: return item.bucket == .inProgress
            case .done: return item.bucket == .done
            case .all: return true
            }
        }
    }

    private var groupedSections: [(project: String, items: [TrackerItem])] {
        let grouped = Dictionary(grouping: filteredItems, by: \.projectGroup)
        return grouped.keys.sorted().map { key in
            (project: key, items: grouped[key] ?? [])
        }
    }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                filtersHeader
                    .padding(.vertical, 12)
                    .background(palette.background)

                Divider()
                    .overlay(palette.border.opacity(0.6))

                if sizeClass == .regular && kanbanMode {
                    kanbanBoard
                } else {
                    taskList
                }
            }
            .background(palette.background)
            .navigationTitle(store.language.tr("Proyectos", "Projects"))
            .toolbar {
                if sizeClass == .regular {
                    ToolbarItem(placement: .topBarTrailing) {
                        Button {
                            kanbanMode.toggle()
                        } label: {
                            Image(systemName: kanbanMode ? "list.bullet" : "rectangle.split.3x1")
                        }
                        .accessibilityLabel(kanbanMode ? "Vista lista" : "Vista Kanban")
                    }
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button {
                        Task { await store.refreshAll() }
                    } label: {
                        Image(systemName: "arrow.clockwise")
                    }
                    .accessibilityLabel("Actualizar tareas")
                }
            }
            .sheet(item: $selectedItem) { item in
                TrackerDetailSheet(store: store, item: item)
            }
            .onAppear {
                if !didInitKanban {
                    didInitKanban = true
                    if sizeClass == .regular {
                        kanbanMode = true
                    }
                }
            }
            .onChange(of: sizeClass) { _, newClass in
                if newClass == .regular {
                    kanbanMode = true
                }
            }
        }
    }

    private var filtersHeader: some View {
        VStack(spacing: 10) {
            ScrollView(.horizontal) {
                HStack(spacing: 8) {
                    let totalOpen = store.trackerItems.filter { $0.bucket != .done }.count
                    projectChip(id: "ALL", title: store.language.tr("Todos (\(totalOpen))", "All (\(totalOpen))"))
                    ForEach(projectGroups, id: \.name) { group in
                        projectChip(id: group.name, title: "\(group.name) (\(group.openCount))")
                    }
                }
                .padding(.horizontal, 16)
            }
            .scrollIndicators(.hidden)

            if !(sizeClass == .regular && kanbanMode) {
                Picker("Estado", selection: $statusFilter) {
                    ForEach(TaskFilter.allCases) { f in
                        Text(filterLabel(f)).tag(f)
                    }
                }
                .pickerStyle(.segmented)
                .padding(.horizontal, 16)
            }
        }
    }

    private func filterLabel(_ filter: TaskFilter) -> String {
        switch filter {
        case .pending: store.language.tr("Por hacer", "To Do")
        case .inProgress: store.language.tr("En curso", "In Progress")
        case .done: store.language.tr("Hechas", "Done")
        case .all: store.language.tr("Todas", "All")
        }
    }

    private func projectChip(id: String, title: String) -> some View {
        let active = selectedProject == id
        return Button {
            selectedProject = id
        } label: {
            Text(title)
                .font(.caption.weight(.semibold))
                .padding(.horizontal, 12)
                .padding(.vertical, 7)
                .background(active ? palette.accentPrimary : palette.card, in: Capsule())
                .foregroundStyle(active ? .black : palette.textPrimary)
                .overlay(Capsule().stroke(active ? Color.clear : palette.border, lineWidth: 1))
        }
        .buttonStyle(.plain)
    }

    private var taskList: some View {
        List {
            ForEach(groupedSections, id: \.project) { section in
                Section {
                    ForEach(section.items) { item in
                        taskCardRow(item)
                            .listRowSeparator(.hidden)
                            .listRowBackground(Color.clear)
                            .listRowInsets(EdgeInsets(top: 5, leading: 16, bottom: 5, trailing: 16))
                            .swipeActions(edge: .leading, allowsFullSwipe: true) {
                                Button {
                                    Task { await store.dispatchTrackerItem(item.id) }
                                } label: {
                                    Label("Al chat", systemImage: "paperplane.fill")
                                }
                                .tint(palette.accentPrimary)
                                Button {
                                    Task { await store.transitionTrackerItem(item.id, status: "Done") }
                                } label: {
                                    Label("Marcar hecha", systemImage: "checkmark.circle.fill")
                                }
                                .tint(palette.speaking)
                            }
                            .swipeActions(edge: .trailing, allowsFullSwipe: false) {
                                Button(role: .destructive) {
                                    Task { await store.transitionTrackerItem(item.id, status: "Closed") }
                                } label: {
                                    Label("Archivar", systemImage: "archivebox.fill")
                                }
                                Button {
                                    Task { await sendTestsForTask(item) }
                                } label: {
                                    Label("Tests", systemImage: "testtube.2")
                                }
                                .tint(palette.accentWarm)
                            }
                            .contextMenu {
                                Button {
                                    Task { await store.dispatchTrackerItem(item.id) }
                                } label: {
                                    Label("Enviar a chat para trabajar", systemImage: "paperplane.fill")
                                }
                                Button {
                                    Task { await sendTestsForTask(item) }
                                } label: {
                                    Label("Pedir tests en el chat", systemImage: "testtube.2")
                                }
                                Divider()
                                Button {
                                    Task { await store.transitionTrackerItem(item.id, status: "In Progress") }
                                } label: {
                                    Label("Mover a En curso", systemImage: "play.circle.fill")
                                }
                                Button {
                                    Task { await store.transitionTrackerItem(item.id, status: "Done") }
                                } label: {
                                    Label("Marcar hecha", systemImage: "checkmark.circle.fill")
                                }
                                Divider()
                                Button(role: .destructive) {
                                    Task { await store.transitionTrackerItem(item.id, status: "Closed") }
                                } label: {
                                    Label("Archivar tarea", systemImage: "archivebox.fill")
                                }
                            }
                    }
                } header: {
                    if selectedProject == "ALL" || groupedSections.count > 1 {
                        HStack {
                            Text(section.project)
                                .font(.caption.weight(.bold))
                                .foregroundStyle(palette.textSecondary)
                                .textCase(nil)
                            Spacer()
                            Text("\(section.items.count) tarea(s)")
                                .font(.caption2.weight(.medium))
                                .foregroundStyle(palette.textSecondary.opacity(0.8))
                                .textCase(nil)
                        }
                        .padding(.top, 6)
                        .padding(.bottom, 2)
                    }
                }
            }
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .refreshable { await store.refreshAll() }
        .overlay {
            if filteredItems.isEmpty {
                ContentUnavailableView(
                    "Sin tareas",
                    systemImage: "checklist",
                    description: Text("No hay tareas en \"\(statusFilter.rawValue)\" para este filtro.")
                )
            }
        }
    }

    private func taskCardRow(_ item: TrackerItem) -> some View {
        Button {
            selectedItem = item
        } label: {
            trackerRow(item)
                .padding(.horizontal, 14)
                .padding(.vertical, 12)
                .background(palette.card, in: .rect(cornerRadius: 16))
                .overlay(
                    RoundedRectangle(cornerRadius: 16)
                        .stroke(palette.border.opacity(0.75), lineWidth: 1)
                )
        }
        .buttonStyle(.plain)
    }

    private var kanbanBoard: some View {
        let byProject = store.trackerItems.filter { selectedProject == "ALL" || $0.projectGroup == selectedProject }
        let cols: [(title: String, items: [TrackerItem], color: Color)] = [
            ("Por hacer", byProject.filter { $0.bucket == .pending }, palette.accentPrimary),
            ("En curso", byProject.filter { $0.bucket == .inProgress }, palette.working),
            ("Hechas", byProject.filter { $0.bucket == .done }, palette.speaking),
        ]
        return HStack(alignment: .top, spacing: 12) {
            ForEach(cols, id: \.title) { col in
                VStack(alignment: .leading, spacing: 10) {
                    HStack {
                        Text(col.title).font(.headline).foregroundStyle(col.color)
                        Spacer()
                        Text(col.items.count, format: .number)
                            .font(.caption.bold())
                            .foregroundStyle(palette.textSecondary)
                    }
                    ScrollView {
                        LazyVStack(spacing: 10) {
                            ForEach(col.items) { item in
                                taskCardRow(item)
                                    .contextMenu {
                                        Button {
                                            Task { await store.dispatchTrackerItem(item.id) }
                                        } label: {
                                            Label("Enviar a chat para trabajar", systemImage: "paperplane.fill")
                                        }
                                        Button {
                                            Task { await sendTestsForTask(item) }
                                        } label: {
                                            Label("Pedir tests en el chat", systemImage: "testtube.2")
                                        }
                                        Divider()
                                        if item.bucket != .pending {
                                            Button {
                                                Task { await store.transitionTrackerItem(item.id, status: "Todo") }
                                            } label: {
                                                Label("Mover a Por hacer", systemImage: "circle")
                                            }
                                        }
                                        if item.bucket != .inProgress {
                                            Button {
                                                Task { await store.transitionTrackerItem(item.id, status: "In Progress") }
                                            } label: {
                                                Label("Mover a En curso", systemImage: "play.circle.fill")
                                            }
                                        }
                                        if item.bucket != .done {
                                            Button {
                                                Task { await store.transitionTrackerItem(item.id, status: "Done") }
                                            } label: {
                                                Label("Marcar hecha", systemImage: "checkmark.circle.fill")
                                            }
                                        }
                                        Divider()
                                        Button(role: .destructive) {
                                            Task { await store.transitionTrackerItem(item.id, status: "Closed") }
                                        } label: {
                                            Label("Archivar tarea", systemImage: "archivebox.fill")
                                        }
                                    }
                            }
                        }
                    }
                }
                .frame(maxWidth: .infinity)
            }
        }
        .padding(14)
    }

    private func statusColor(for item: TrackerItem) -> Color {
        switch item.bucket {
        case .pending: palette.accentPrimary
        case .inProgress: palette.working
        case .done: palette.speaking
        }
    }

    private func statusLabel(for item: TrackerItem) -> String {
        switch item.bucket {
        case .pending: "Por hacer"
        case .inProgress: "En curso"
        case .done: "Hecha"
        }
    }

    private func trackerRow(_ item: TrackerItem) -> some View {
        let dispatch = store.activeDispatch(for: item)
        let badgeColor = dispatch != nil ? palette.working : statusColor(for: item)
        return VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                if dispatch != nil {
                    ProgressView()
                        .controlSize(.mini)
                        .tint(palette.working)
                } else {
                    Circle()
                        .fill(badgeColor)
                        .frame(width: 8, height: 8)
                }

                Text(item.key)
                    .font(.caption.monospaced().bold())
                    .foregroundStyle(palette.accentPrimary)

                Spacer()

                Text(dispatch != nil ? "Trabajando" : statusLabel(for: item))
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(badgeColor)
                    .padding(.horizontal, 8)
                    .padding(.vertical, 3)
                    .background(badgeColor.opacity(0.14), in: Capsule())
            }

            Text(item.summary)
                .font(.subheadline.weight(.medium))
                .foregroundStyle(palette.textPrimary)
                .multilineTextAlignment(.leading)
                .lineLimit(3)
                .frame(maxWidth: .infinity, alignment: .leading)

            if let dispatch {
                HStack(spacing: 6) {
                    Image(systemName: "bubble.left.and.text.bubble.right.fill")
                        .font(.caption2)
                    Text("En curso en \(dispatch.sessionTitle)")
                        .font(.caption2.weight(.semibold))
                        .lineLimit(1)
                }
                .foregroundStyle(palette.working)
                .padding(.horizontal, 8)
                .padding(.vertical, 4)
                .background(palette.working.opacity(0.12), in: Capsule())
            } else if let desc = item.description, !desc.isEmpty {
                Text(desc)
                    .font(.caption)
                    .foregroundStyle(palette.textSecondary)
                    .lineLimit(1)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
    }

    private func sendTestsForTask(_ item: TrackerItem) async {
        guard let target = store.selectedSession else {
            store.errorBanner = "No hay una conversacion activa."
            return
        }
        await store.dispatchTrackerItem(item.id, sessionId: target.id, action: .tests)
    }
}

private struct TrackerDetailSheet: View {
    @Bindable var store: AppStore
    let item: TrackerItem
    @Environment(\.dismiss) private var dismiss
    @State private var customPrompt = ""

    private var palette: AipaPalette { store.palette }

    private var resolvedTarget: AgentSession? {
        store.resolveSessionForTaskKey(item.key) ?? store.selectedSession ?? store.anchorSession
    }

    private var targetChatName: String {
        resolvedTarget?.title ?? "chat activo"
    }

    private var bucketColor: Color {
        switch item.bucket {
        case .pending: palette.accentPrimary
        case .inProgress: palette.working
        case .done: palette.speaking
        }
    }

    private var bucketText: String {
        switch item.bucket {
        case .pending: "Por hacer"
        case .inProgress: "En curso"
        case .done: "Hecha"
        }
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    VStack(alignment: .leading, spacing: 10) {
                        HStack {
                            Text(item.key)
                                .font(.headline.monospaced())
                                .foregroundStyle(palette.accentPrimary)
                            Spacer()
                            Text(bucketText)
                                .font(.caption.bold())
                                .foregroundStyle(bucketColor)
                                .padding(.horizontal, 10)
                                .padding(.vertical, 4)
                                .background(bucketColor.opacity(0.14), in: Capsule())
                        }
                        Text(item.summary)
                            .font(.title3.bold())
                            .foregroundStyle(palette.textPrimary)

                        if let desc = item.description, !desc.isEmpty {
                            Text(desc)
                                .font(.subheadline)
                                .foregroundStyle(palette.textSecondary)
                                .textSelection(.enabled)
                                .padding(.top, 2)
                        }
                    }
                    .padding(16)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(palette.card, in: .rect(cornerRadius: 16))
                    .overlay(
                        RoundedRectangle(cornerRadius: 16)
                            .stroke(palette.border.opacity(0.75), lineWidth: 1)
                    )

                    if let dispatch = store.activeDispatch(for: item) {
                        Button {
                            store.selectedSessionId = dispatch.sessionId
                            store.openTranscriptSessionId = dispatch.sessionId
                            store.selectedTab = .sessions
                            dismiss()
                        } label: {
                            HStack(spacing: 10) {
                                ProgressView()
                                    .controlSize(.small)
                                    .tint(palette.working)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text("Trabajando ahora en esta tarea")
                                        .font(.subheadline.weight(.semibold))
                                        .foregroundStyle(palette.textPrimary)
                                    Text("Abrir chat: \(dispatch.sessionTitle)")
                                        .font(.caption)
                                        .foregroundStyle(palette.working)
                                        .lineLimit(1)
                                }
                                Spacer()
                                Image(systemName: "chevron.right")
                                    .font(.caption.weight(.semibold))
                                    .foregroundStyle(palette.textSecondary)
                            }
                            .padding(14)
                            .background(palette.working.opacity(0.14), in: .rect(cornerRadius: 14))
                            .overlay(
                                RoundedRectangle(cornerRadius: 14)
                                    .stroke(palette.working.opacity(0.45), lineWidth: 1)
                            )
                        }
                        .buttonStyle(.plain)
                    }

                    VStack(alignment: .leading, spacing: 10) {
                        Text("Trabajar con el asistente")
                            .font(.caption.weight(.bold))
                            .foregroundStyle(palette.textSecondary)
                            .padding(.horizontal, 4)

                        VStack(alignment: .leading, spacing: 6) {
                            Text("Ajuste o prompt extra (opcional)")
                                .font(.caption2.weight(.semibold))
                                .foregroundStyle(palette.textSecondary)
                            TextField("Ej. cambia el alcance, prioriza X o corrige esta tarea...", text: $customPrompt, axis: .vertical)
                                .lineLimit(2...5)
                                .padding(10)
                                .background(palette.card, in: .rect(cornerRadius: 12))
                                .overlay(
                                    RoundedRectangle(cornerRadius: 12)
                                        .stroke(palette.border.opacity(0.8), lineWidth: 1)
                                )
                                .foregroundStyle(palette.textPrimary)
                        }

                        Button {
                            let extra = customPrompt.trimmingCharacters(in: .whitespacesAndNewlines)
                            Task {
                                if !extra.isEmpty, let target = resolvedTarget {
                                    let combined = """
                                    Tarea \(item.key): \(item.summary)
                                    Ajuste / instruccion adicional:
                                    \(extra)
                                    """
                                    await store.dispatchTrackerItemWithNotes(item.id, sessionId: target.id, text: combined)
                                } else {
                                    await store.dispatchTrackerItem(item.id)
                                }
                                dismiss()
                            }
                        } label: {
                            HStack(spacing: 10) {
                                Image(systemName: "paperplane.fill")
                                VStack(alignment: .leading, spacing: 1) {
                                    Text(
                                        customPrompt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                                            ? "Enviar al chat para empezar"
                                            : "Enviar con mis instrucciones"
                                    )
                                    .font(.subheadline.weight(.semibold))
                                    Text("Destino: \(targetChatName)")
                                        .font(.caption2)
                                        .opacity(0.8)
                                }
                                Spacer()
                            }
                            .padding(.horizontal, 14)
                            .padding(.vertical, 10)
                            .frame(maxWidth: .infinity, minHeight: 50)
                        }
                        .buttonStyle(.borderedProminent)
                        .tint(palette.accentPrimary)
                        .foregroundStyle(.black)

                        Button {
                            Task {
                                if let target = resolvedTarget {
                                    await store.dispatchTrackerItem(item.id, sessionId: target.id, action: .tests)
                                }
                                dismiss()
                            }
                        } label: {
                            Label("Pedir que corra tests en el chat", systemImage: "testtube.2")
                                .font(.subheadline.weight(.medium))
                                .frame(maxWidth: .infinity, minHeight: 44)
                        }
                        .buttonStyle(.bordered)
                        .tint(palette.accentWarm)
                    }

                    VStack(alignment: .leading, spacing: 10) {
                        Text("Cambiar estado")
                            .font(.caption.weight(.bold))
                            .foregroundStyle(palette.textSecondary)
                            .padding(.horizontal, 4)

                        HStack(spacing: 10) {
                            Button {
                                Task {
                                    await store.transitionTrackerItem(item.id, status: "In Progress")
                                    dismiss()
                                }
                            } label: {
                                Label("En curso", systemImage: "play.circle.fill")
                                    .frame(maxWidth: .infinity, minHeight: 44)
                            }
                            .buttonStyle(.bordered)
                            .tint(palette.working)

                            Button {
                                Task {
                                    await store.transitionTrackerItem(item.id, status: "Done")
                                    dismiss()
                                }
                            } label: {
                                Label("Marcar hecha", systemImage: "checkmark.circle.fill")
                                    .frame(maxWidth: .infinity, minHeight: 44)
                            }
                            .buttonStyle(.borderedProminent)
                            .tint(palette.speaking)
                            .foregroundStyle(.black)
                        }

                        Button(role: .destructive) {
                            Task {
                                await store.transitionTrackerItem(item.id, status: "Closed")
                                dismiss()
                            }
                        } label: {
                            Label("Archivar tarea", systemImage: "archivebox.fill")
                                .frame(maxWidth: .infinity, minHeight: 44)
                        }
                        .buttonStyle(.bordered)
                    }
                }
                .padding(16)
            }
            .background(palette.background)
            .navigationTitle("Detalle de tarea")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Listo") { dismiss() }
                }
            }
        }
    }
}
