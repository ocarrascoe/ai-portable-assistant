import AipaCore
import SwiftUI

struct NativeExtensionModule: Identifiable {
    let id: String
    let title: String
    let subtitle: String
    let icon: String
    let enterpriseSafe: Bool
    let destination: @MainActor (AipaBrokerClient, AipaPalette) -> AnyView
}

@MainActor
enum ExtensionRegistry {
    /// Register custom modular extensions here.
    /// Each module maps to `/v1/ext/<id>/*` on `apps/broker-rs`.
    static let modules: [NativeExtensionModule] = []
}
