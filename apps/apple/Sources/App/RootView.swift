import AipaCore
import SwiftUI

struct RootView: View {
    @Bindable var store: AppStore
    var recorder: AudioRecorderService
    @Environment(\.horizontalSizeClass) private var sizeClass
    @State private var showApprovalsSheet = false

    var body: some View {
        ZStack(alignment: .top) {
            Group {
                if sizeClass == .regular {
                    regularSplitLayout
                } else {
                    compactTabLayout
                }
            }
            .background(store.palette.background)

            if let banner = store.errorBanner {
                BannerStrip(
                    text: banner,
                    icon: "exclamationmark.triangle.fill",
                    tint: store.palette.error,
                    background: store.palette.card,
                    border: store.palette.error.opacity(0.6)
                ) {
                    store.errorBanner = nil
                }
                .padding(.horizontal, 12)
                .padding(.top, 6)
                .transition(.move(edge: .top).combined(with: .opacity))
            } else if let notice = store.statusNotice {
                BannerStrip(
                    text: notice,
                    icon: "checkmark.circle.fill",
                    tint: store.palette.speaking,
                    background: store.palette.card,
                    border: store.palette.speaking.opacity(0.5)
                ) {
                    store.statusNotice = nil
                }
                .padding(.horizontal, 12)
                .padding(.top, 6)
                .transition(.move(edge: .top).combined(with: .opacity))
            }
        }
        .animation(.easeInOut(duration: 0.2), value: store.errorBanner)
        .animation(.easeInOut(duration: 0.2), value: store.statusNotice)
        .sensoryFeedback(.impact(weight: .light), trigger: store.hapticTrigger)
        .environment(\.locale, store.language.locale)
        .sheet(isPresented: $showApprovalsSheet) {
            ApprovalsView(store: store)
        }
        .alert(
            store.language.tr("Este chat no pide aprobaciones", "This chat does not ask for approval"),
            isPresented: Binding(
                get: { store.pendingUnattendedSend != nil },
                set: { if !$0 { store.pendingUnattendedSend = nil } }
            ),
            presenting: store.pendingUnattendedSend
        ) { pending in
            Button(store.language.tr("Enviar con Face ID", "Send with Face ID")) {
                Task { await store.confirmUnattendedSend(pending) }
            }
            Button(store.language.tr("Cancelar", "Cancel"), role: .cancel) {
                store.returnedDraft = pending.text
            }
        } message: { _ in
            Text(store.language.tr(
                "El agente puede ejecutar herramientas en tu Mac sin preguntar.",
                "The agent can run tools on your Mac without asking."
            ))
        }
    }

    @ViewBuilder
    private var compactTabLayout: some View {
        if #available(iOS 18, *) {
            TabView(selection: $store.selectedTab) {
                Tab(store.language.tr("Inicio", "Home"), systemImage: "sparkles", value: RootTab.home) {
                    HomeGalaxyView(store: store, recorder: recorder, onOpenApprovals: { showApprovalsSheet = true })
                }
                .badge(store.pendingApprovals.count)

                Tab(store.language.tr("Chats", "Chats"), systemImage: "bubble.left.and.bubble.right.fill", value: RootTab.sessions) {
                    SessionsListView(store: store, recorder: recorder)
                }
                .badge(store.unreadSessions.count)

                Tab(store.language.tr("Proyectos", "Projects"), systemImage: "checklist", value: RootTab.projects) {
                    ProjectsView(store: store)
                }

                Tab(store.language.tr("Modulos", "Modules"), systemImage: "square.grid.2x2.fill", value: RootTab.modules) {
                    ModulesView(store: store)
                }

                Tab(store.language.tr("Ajustes", "Settings"), systemImage: "gearshape.fill", value: RootTab.settings) {
                    SettingsView(store: store)
                }
            }
        } else {
            TabView(selection: $store.selectedTab) {
                HomeGalaxyView(store: store, recorder: recorder, onOpenApprovals: { showApprovalsSheet = true })
                    .tabItem { Label(store.language.tr("Inicio", "Home"), systemImage: "sparkles") }
                    .badge(store.pendingApprovals.count)
                    .tag(RootTab.home)

                SessionsListView(store: store, recorder: recorder)
                    .tabItem { Label(store.language.tr("Chats", "Chats"), systemImage: "bubble.left.and.bubble.right.fill") }
                    .badge(store.unreadSessions.count)
                    .tag(RootTab.sessions)

                ProjectsView(store: store)
                    .tabItem { Label(store.language.tr("Proyectos", "Projects"), systemImage: "checklist") }
                    .tag(RootTab.projects)

                ModulesView(store: store)
                    .tabItem { Label(store.language.tr("Modulos", "Modules"), systemImage: "square.grid.2x2.fill") }
                    .tag(RootTab.modules)

                SettingsView(store: store)
                    .tabItem { Label(store.language.tr("Ajustes", "Settings"), systemImage: "gearshape.fill") }
                    .tag(RootTab.settings)
            }
        }
    }

    private var regularSplitLayout: some View {
        NavigationSplitView {
            List {
                ForEach(RootTab.allCases) { tab in
                    Button {
                        store.selectedTab = tab
                    } label: {
                        HStack {
                            Label(tabTitle(tab), systemImage: tabIcon(tab))
                            Spacer()
                            if tab == .home && !store.pendingApprovals.isEmpty {
                                Text(store.pendingApprovals.count, format: .number)
                                    .font(.caption.bold())
                                    .padding(.horizontal, 7)
                                    .padding(.vertical, 2)
                                    .background(store.palette.waiting, in: Capsule())
                                    .foregroundStyle(.black)
                            }
                        }
                    }
                    .listRowBackground(store.selectedTab == tab ? store.palette.elevated : Color.clear)
                }

                if !store.pendingApprovals.isEmpty {
                    Section("Accion requerida") {
                        Button {
                            showApprovalsSheet = true
                        } label: {
                            Label("Revisar aprobaciones (\(store.pendingApprovals.count))", systemImage: "shield.lefthalf.filled")
                                .foregroundStyle(store.palette.waiting)
                        }
                    }
                }
            }
            .navigationTitle(store.assistantName)
            .scrollContentBackground(.hidden)
            .background(store.palette.card)
        } detail: {
            switch store.selectedTab {
            case .home:
                HomeGalaxyView(store: store, recorder: recorder, onOpenApprovals: { showApprovalsSheet = true })
            case .sessions:
                SessionsListView(store: store, recorder: recorder)
            case .projects:
                ProjectsView(store: store)
            case .modules:
                ModulesView(store: store)
            case .settings:
                SettingsView(store: store)
            }
        }
    }

    private func tabTitle(_ tab: RootTab) -> String {
        switch tab {
        case .home: return "Inicio"
        case .sessions: return "Chats"
        case .projects: return "Proyectos"
        case .modules: return "Modulos"
        case .settings: return "Ajustes"
        }
    }

    private func tabIcon(_ tab: RootTab) -> String {
        switch tab {
        case .home: return "sparkles"
        case .sessions: return "bubble.left.and.bubble.right.fill"
        case .projects: return "checklist"
        case .modules: return "square.grid.2x2.fill"
        case .settings: return "gearshape.fill"
        }
    }
}
