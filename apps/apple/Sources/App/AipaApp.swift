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
                .id(store.profileEpoch)
                .preferredColorScheme(.dark)
                .tint(store.palette.accentPrimary)
                .onOpenURL { url in
                    store.handleIncomingURL(url)
                }
                .onChange(of: scenePhase) { _, newPhase in
                    store.handleScenePhase(active: newPhase == .active)
                }
                .onChange(of: store.profileEpoch) { _, _ in
                    recorder.cancelRecording()
                }
                .onChange(of: recorder.isRecording) { _, isRec in
                    store.syncLiveActivity(isRecording: isRec, recordingStartedAt: recorder.recordingStartedAt)
                }
                .onReceive(NotificationCenter.default.publisher(for: .aipaStartVoiceFromIntent)) { _ in
                    store.selectedTab = .home
                    store.pendingVoiceTrigger = true
                }
                .onReceive(NotificationCenter.default.publisher(for: .aipaRefreshFromIntent)) { _ in
                    Task { await store.refreshAll() }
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
