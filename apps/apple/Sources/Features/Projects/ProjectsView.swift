import AipaCore
import SwiftUI

struct ProjectsView: View {
    @Bindable var store: AppStore
    @Environment(\.horizontalSizeClass) private var sizeClass

    @State private var selectedProject: String = "ALL"
    @State private var statusFilter: TaskFilter = .pending
    @State private var kanbanMode = false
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

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                filtersHeader
                    .padding(.vertical, 10)
                    .background(palette.background)

                if sizeClass == .regular && kanbanMode {
                    kanbanBoard
                } else {
                    taskList
                }
            }
            .background(palette.background)
            .navigationTitle("Proyectos")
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
                }
            }
            .sheet(item: $selectedItem) { item in
                TrackerDetailSheet(store: store, item: item)
            }
        }
    }

    private var filtersHeader: some View {
        VStack(spacing: 8) {
            ScrollView(.horizontal) {
                HStack(spacing: 8) {
                    let totalOpen = store.trackerItems.filter { $0.bucket != .done }.count
                    projectChip(id: "ALL", title: "Todos (\(totalOpen))")
                    ForEach(projectGroups, id: \.name) { group in
                        projectChip(id: group.name, title: "\(group.name) (\(group.openCount))")
                    }
                }
                .padding(.horizontal, 14)
            }
            .scrollIndicators(.hidden)

            Picker("Estado", selection: $statusFilter) {
                ForEach(TaskFilter.allCases) { f in
                    Text(f.rawValue).tag(f)
                }
            }
            .pickerStyle(.segmented)
            .padding(.horizontal, 14)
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
            ForEach(filteredItems) { item in
                Button {
                    selectedItem = item
                } label: {
                    trackerRow(item)
                }
                .listRowBackground(palette.card)
                .swipeActions(edge: .leading, allowsFullSwipe: true) {
                    Button {
                        Task { await store.transitionTrackerItem(item.id, status: "Done") }
                    } label: {
                        Label("Completar", systemImage: "checkmark.circle.fill")
                    }
                    .tint(palette.speaking)
                }
                .swipeActions(edge: .trailing, allowsFullSwipe: false) {
                    Button(role: .destructive) {
                        Task { await store.transitionTrackerItem(item.id, status: "Closed") }
                    } label: {
                        Label("Cerrar", systemImage: "archivebox.fill")
                    }
                    Button {
                        Task { await store.dispatchTrackerItem(item.id) }
                    } label: {
                        Label("Enviar", systemImage: "paperplane.fill")
                    }
                    .tint(palette.accentPrimary)
                    Button {
                        Task { await sendTestsForTask(item) }
                    } label: {
                        Label("Tests", systemImage: "testtube.2")
                    }
                    .tint(palette.accentWarm)
                }
            }
        }
        .listStyle(.insetGrouped)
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

    private var kanbanBoard: some View {
        let byProject = store.trackerItems.filter { selectedProject == "ALL" || $0.projectGroup == selectedProject }
        let cols: [(title: String, items: [TrackerItem], color: Color)] = [
            ("Por hacer", byProject.filter { $0.bucket == .pending }, palette.accentPrimary),
            ("En curso", byProject.filter { $0.bucket == .inProgress }, palette.working),
            ("Hechas", byProject.filter { $0.bucket == .done }, palette.speaking),
        ]
        return HStack(alignment: .top, spacing: 12) {
            ForEach(cols, id: \.title) { col in
                VStack(alignment: .leading, spacing: 8) {
                    HStack {
                        Text(col.title).font(.headline).foregroundStyle(col.color)
                        Spacer()
                        Text(col.items.count, format: .number).font(.caption.bold()).foregroundStyle(palette.textSecondary)
                    }
                    ScrollView {
                        LazyVStack(spacing: 8) {
                            ForEach(col.items) { item in
                                Button {
                                    selectedItem = item
                                } label: {
                                    trackerRow(item)
                                        .aipaCard(palette: palette)
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    }
                }
                .frame(maxWidth: .infinity)
            }
        }
        .padding(14)
    }

    private func trackerRow(_ item: TrackerItem) -> some View {
        VStack(alignment: .leading, spacing: 5) {
            HStack(spacing: 8) {
                Text(item.key)
                    .font(.caption.monospaced().bold())
                    .foregroundStyle(palette.accentPrimary)
                Spacer()
                Text(item.status)
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(palette.textSecondary)
                    .padding(.horizontal, 7)
                    .padding(.vertical, 2)
                    .background(palette.elevated, in: Capsule())
            }
            Text(item.summary)
                .font(.subheadline.weight(.medium))
                .foregroundStyle(palette.textPrimary)
                .lineLimit(2)
        }
        .padding(.vertical, 3)
    }

    private func sendTestsForTask(_ item: TrackerItem) async {
        guard let target = store.selectedSession else {
            store.errorBanner = "No hay una conversacion activa."
            return
        }
        await store.sendMessage(
            to: target.id,
            text: "Ejecuta los tests y verifica la tarea \(item.key): \(item.summary)"
        )
        store.showNotice("Tests enviados para \(item.key)")
    }
}

private struct TrackerDetailSheet: View {
    @Bindable var store: AppStore
    let item: TrackerItem
    @Environment(\.dismiss) private var dismiss

    private var palette: AipaPalette { store.palette }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    HStack {
                        Text(item.key)
                            .font(.headline.monospaced())
                            .foregroundStyle(palette.accentPrimary)
                        Spacer()
                        Text(item.status)
                            .font(.caption.bold())
                            .padding(.horizontal, 10)
                            .padding(.vertical, 4)
                            .background(palette.elevated, in: Capsule())
                    }
                    Text(item.summary)
                        .font(.title3.bold())
                        .foregroundStyle(palette.textPrimary)

                    if let desc = item.description, !desc.isEmpty {
                        Text(desc)
                            .font(.subheadline)
                            .foregroundStyle(palette.textSecondary)
                            .textSelection(.enabled)
                    }

                    VStack(spacing: 10) {
                        Button {
                            Task {
                                await store.dispatchTrackerItem(item.id)
                                dismiss()
                            }
                        } label: {
                            Label("Despachar al agente activo", systemImage: "paperplane.fill")
                                .frame(maxWidth: .infinity, minHeight: 44)
                        }
                        .buttonStyle(.borderedProminent)
                        .tint(palette.accentPrimary)
                        .foregroundStyle(.black)

                        HStack(spacing: 10) {
                            Button("En curso") {
                                Task {
                                    await store.transitionTrackerItem(item.id, status: "In Progress")
                                    dismiss()
                                }
                            }
                            .buttonStyle(.bordered)
                            .frame(maxWidth: .infinity, minHeight: 44)

                            Button("Completar") {
                                Task {
                                    await store.transitionTrackerItem(item.id, status: "Done")
                                    dismiss()
                                }
                            }
                            .buttonStyle(.borderedProminent)
                            .tint(palette.speaking)
                            .foregroundStyle(.black)
                            .frame(maxWidth: .infinity, minHeight: 44)
                        }

                        Button(role: .destructive) {
                            Task {
                                await store.transitionTrackerItem(item.id, status: "Closed")
                                dismiss()
                            }
                        } label: {
                            Label("Cerrar / Descartar", systemImage: "archivebox.fill")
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
