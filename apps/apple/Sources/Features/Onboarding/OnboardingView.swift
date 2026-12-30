import AipaCore
import SwiftUI

struct OnboardingView: View {
    @Bindable var store: AppStore
    @Environment(\.dismiss) private var dismiss

    @State private var step = 0
    @State private var assistantName = ""
    @State private var profileMode: SecurityProfile = .personal
    @State private var selectedAgents: Set<AgentProviderId> = [.antigravity]
    @State private var targetDevices: Set<String> = ["iphone", "watch"]

    @State private var pairingURI = ""
    @State private var brokerURL = ""
    @State private var token = ""
    @State private var pairingCode = ""
    @State private var localError: String?
    @State private var isConnecting = false
    @State private var showMacCommands = false
    @State private var showQRScanner = false

    @State private var detectedSessions: [AgentSession] = []
    @State private var anchorSessionId: String?
    @State private var savedProfileId = UUID().uuidString.lowercased()

    private var palette: AipaPalette { store.palette }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                stepHeader
                    .padding(.horizontal, 16)
                    .padding(.top, 12)

                ScrollView {
                    VStack(alignment: .leading, spacing: 16) {
                        switch step {
                        case 0:
                            OnboardingIdentityStep(
                                assistantName: $assistantName,
                                profileMode: $profileMode,
                                selectedAgents: $selectedAgents,
                                targetDevices: $targetDevices,
                                palette: palette,
                                lang: store.language,
                                onScanQR: { showQRScanner = true },
                                onPasteTransfer: {
                                    #if canImport(UIKit)
                                    if let text = UIPasteboard.general.string {
                                        pairingURI = text
                                        applyPairingURI()
                                    }
                                    #endif
                                }
                            )
                        case 1:
                            OnboardingConnectStep(
                                pairingURI: $pairingURI,
                                brokerURL: $brokerURL,
                                token: $token,
                                pairingCode: $pairingCode,
                                showMacCommands: $showMacCommands,
                                palette: palette,
                                lang: store.language,
                                onApplyURI: applyPairingURI,
                                onScanQR: { showQRScanner = true }
                            )
                        default:
                            OnboardingFinishStep(
                                assistantName: assistantName,
                                detectedSessions: detectedSessions,
                                anchorSessionId: $anchorSessionId,
                                palette: palette,
                                lang: store.language
                            )
                        }

                        if let localError {
                            Text(localError)
                                .font(.footnote.weight(.medium))
                                .foregroundStyle(palette.error)
                                .padding(12)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .background(palette.error.opacity(0.12), in: .rect(cornerRadius: 10))
                        }
                    }
                    .padding(16)
                }

                footerBar
                    .padding(16)
                    .background(palette.card)
            }
            .background(palette.background)
            .navigationTitle(store.language.tr("Configurar asistente", "Set up assistant"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if store.activeProfile != nil {
                    ToolbarItem(placement: .cancellationAction) {
                        Button(store.language.tr("Cerrar", "Close")) { dismiss() }
                    }
                }
            }
            .onAppear {
                if let pending = store.pendingPairingURI {
                    pairingURI = pending
                    store.pendingPairingURI = nil
                    applyPairingURI()
                    step = 1
                } else if assistantName.isEmpty, let existing = store.activeProfile {
                    assistantName = existing.assistantName
                }
            }
            .sheet(isPresented: $showQRScanner) {
                QRCodeScannerSheet(lang: store.language, palette: palette) { code in
                    pairingURI = code
                    applyPairingURI()
                }
            }
        }
    }

    private var stepHeader: some View {
        HStack(spacing: 8) {
            ForEach(0..<3, id: \.self) { idx in
                Capsule()
                    .fill(idx <= step ? palette.accentPrimary : palette.elevated)
                    .frame(height: 5)
            }
        }
        .accessibilityLabel(store.language.tr("Paso \(step + 1) de 3", "Step \(step + 1) of 3"))
    }

    private var footerBar: some View {
        HStack(spacing: 12) {
            if step > 0 {
                Button(store.language.tr("Atras", "Back")) {
                    localError = nil
                    step -= 1
                }
                .buttonStyle(.bordered)
                .frame(minHeight: 44)
            }

            Spacer()

            Button {
                handlePrimaryAction()
            } label: {
                HStack(spacing: 6) {
                    if isConnecting { ProgressView().tint(.black) }
                    Text(primaryButtonTitle)
                        .fontWeight(.bold)
                }
                .frame(maxWidth: .infinity, minHeight: 44)
            }
            .buttonStyle(.borderedProminent)
            .tint(palette.accentPrimary)
            .foregroundStyle(.black)
            .disabled(isConnecting)
        }
    }

    private var primaryButtonTitle: String {
        switch step {
        case 0: return store.language.tr("Siguiente", "Next")
        case 1: return isConnecting ? store.language.tr("Conectando...", "Connecting...") : store.language.tr("Verificar y conectar", "Verify & connect")
        default: return store.language.tr("Empezar", "Get started")
        }
    }

    private func applyPairingURI() {
        let trimmed = pairingURI.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.hasPrefix("aipa://transfer") {
            Task {
                do {
                    try await store.importDeviceTransferURI(trimmed)
                    dismiss()
                } catch {
                    localError = error.localizedDescription
                }
            }
            return
        }
        switch PairingURIParser.parse(pairingURI) {
        case .success(let parsed):
            brokerURL = parsed.url
            token = parsed.token
            pairingCode = parsed.pairingCode ?? ""
            profileMode = parsed.profile
            if let agent = AgentProviderId(rawValue: parsed.agentProvider) {
                selectedAgents.insert(agent)
            }
            localError = nil
        case .failure(let err):
            localError = err.localizedDescription
        }
    }

    private func handlePrimaryAction() {
        localError = nil
        if step == 0 {
            step = 1
            return
        }
        if step == 1 {
            Task { await verifyAndPair() }
            return
        }
        if let anchorSessionId {
            store.setAnchorSession(anchorSessionId)
        }
        store.showOnboarding = false
        dismiss()
    }

    private func verifyAndPair() async {
        let cleanURL = brokerURL.trimmingCharacters(in: .whitespacesAndNewlines)
        let cleanToken = token.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleanURL.isEmpty, !cleanToken.isEmpty else {
            localError = store.language.tr("Introduce URL HTTPS y token del broker.", "Enter the broker HTTPS URL and token.")
            return
        }

        let name = assistantName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "AIPA" : assistantName.trimmingCharacters(in: .whitespacesAndNewlines)
        let primaryAgent = selectedAgents.contains(.antigravity) ? "antigravity" : (selectedAgents.first?.rawValue ?? "copilot")

        let draftProfile = SavedProfile(
            id: savedProfileId,
            label: profileMode.displayLabel,
            assistantName: name,
            brokerUrl: cleanURL,
            profile: profileMode,
            agentProvider: primaryAgent,
            trackerProvider: "none",
            targetDevices: Array(targetDevices)
        )

        isConnecting = true
        defer { isConnecting = false }
        do {
            let pairResp = try await store.saveVerifiedProfile(
                draftProfile,
                token: cleanToken,
                pairingCode: pairingCode.isEmpty ? nil : pairingCode
            )
            if let idx = store.profiles.firstIndex(where: { $0.id == savedProfileId }) {
                store.profiles[idx].trackerProvider = pairResp.trackerProvider
            }
            let epoch = store.profileEpoch
            if let client = store.activeClient {
                let fetched = (try? await client.listSessions()) ?? []
                guard store.profileEpoch == epoch else { return }
                detectedSessions = fetched.filter { !$0.isSubagent && !$0.archived }
                anchorSessionId = detectedSessions.first?.id
            }
            step = 2
        } catch {
            localError = error.localizedDescription
        }
    }
}
