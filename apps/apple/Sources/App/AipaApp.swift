import AipaCore
import SwiftUI

@main
struct AipaApp: App {
    @Environment(\.scenePhase) private var scenePhase
    @State private var store = AppStore()
    @State private var recorder = AudioRecorderService()

    var body: some Scene {
        WindowGroup {
            RootView(store: store, recorder: recorder)
                .preferredColorScheme(.dark)
                .tint(store.palette.accentPrimary)
                .onOpenURL { url in
                    store.handleIncomingURL(url)
                }
                .onChange(of: scenePhase) { _, newPhase in
                    store.handleScenePhase(active: newPhase == .active)
                }
                .task {
                    store.startLiveSync()
                }
                .fullScreenCover(isPresented: $store.showOnboarding) {
                    OnboardingView(store: store)
                }
        }
    }
}
