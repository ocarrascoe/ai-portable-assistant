import SwiftUI

@main
struct AipaWatchApp: App {
    @StateObject private var sessionManager = WatchSessionManager()

    var body: some Scene {
        WindowGroup {
            WatchContentView()
                .id(sessionManager.connectionEpoch)
                .environmentObject(sessionManager)
        }
    }
}
