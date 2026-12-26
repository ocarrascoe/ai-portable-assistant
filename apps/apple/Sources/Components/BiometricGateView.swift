import AipaCore
import LocalAuthentication
import SwiftUI

struct BiometricGateView<Content: View>: View {
    let title: String
    let subtitle: String
    let palette: AipaPalette
    @ViewBuilder let content: () -> Content

    @State private var unlocked = false
    @State private var authError: String?
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        Group {
            if unlocked {
                content()
            } else {
                lockedView
            }
        }
        .onAppear {
            if !unlocked {
                authenticate()
            }
        }
        .onChange(of: scenePhase) { _, phase in
            if phase != .active {
                unlocked = false
            }
        }
        .onDisappear {
            unlocked = false
        }
    }

    private var lockedView: some View {
        VStack(spacing: 16) {
            Image(systemName: "faceid")
                .font(.system(size: 46, weight: .medium))
                .foregroundStyle(palette.accentPrimary)

            Text(title)
                .font(.title3.bold())
                .foregroundStyle(palette.textPrimary)

            Text(subtitle)
                .font(.subheadline)
                .foregroundStyle(palette.textSecondary)
                .multilineTextAlignment(.center)
                .padding(.horizontal, 28)

            if let authError {
                Text(authError)
                    .font(.caption)
                    .foregroundStyle(palette.error)
                    .multilineTextAlignment(.center)
                    .padding(.horizontal, 24)
            }

            Button {
                authenticate()
            } label: {
                Label("Desbloquear", systemImage: "lock.open.fill")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(.black)
                    .padding(.horizontal, 24)
                    .frame(minHeight: 46)
                    .background(palette.accentPrimary, in: Capsule())
            }
            .buttonStyle(.plain)
            .padding(.top, 4)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(palette.background)
    }

    private func authenticate() {
        let context = LAContext()
        var error: NSError?
        guard context.canEvaluatePolicy(.deviceOwnerAuthentication, error: &error) else {
            authError = error?.localizedDescription ?? "Autenticacion no disponible en este dispositivo."
            return
        }
        authError = nil
        context.evaluatePolicy(
            .deviceOwnerAuthentication,
            localizedReason: "Accede a \(title)"
        ) { success, evalError in
            Task { @MainActor in
                if success {
                    unlocked = true
                    authError = nil
                } else {
                    authError = evalError?.localizedDescription ?? "Acceso cancelado."
                }
            }
        }
    }
}
