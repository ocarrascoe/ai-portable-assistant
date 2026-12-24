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
                            identityStep
                        case 1:
                            connectStep
                        default:
                            finishStep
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
            .navigationTitle("Configurar asistente")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if store.activeProfile != nil {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Cerrar") { dismiss() }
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
        .accessibilityLabel("Paso \(step + 1) de 3")
    }

    private var identityStep: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("1. Identidad y entorno")
                .font(.title2.bold())
                .foregroundStyle(palette.textPrimary)
            Text("Define el nombre de tu asistente, el perfil de seguridad y que agentes usaras.")
                .font(.subheadline)
                .foregroundStyle(palette.textSecondary)

            VStack(alignment: .leading, spacing: 6) {
                Text("Nombre del asistente")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(palette.textSecondary)
                TextField("Ej. YourNameBot o NicknameBot", text: $assistantName)
                    .textInputAutocapitalization(.words)
                    .autocorrectionDisabled()
                    .padding(12)
                    .background(palette.card, in: .rect(cornerRadius: 12))
                    .overlay(RoundedRectangle(cornerRadius: 12).stroke(palette.border, lineWidth: 1))
                    .foregroundStyle(palette.textPrimary)
            }

            VStack(alignment: .leading, spacing: 8) {
                Text("Perfil de seguridad")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(palette.textSecondary)
                Picker("Perfil", selection: $profileMode) {
                    Text("Personal").tag(SecurityProfile.personal)
                    Text("Empresa Seguro").tag(SecurityProfile.enterpriseSafe)
                }
                .pickerStyle(.segmented)
                Text(
                    profileMode == .enterpriseSafe
                        ? "Restringe integraciones, exige aprobaciones firmadas y oculta detalles en notificaciones."
                        : "Permite mas integraciones y notificaciones con detalles. No lo uses para datos corporativos."
                )
                .font(.caption)
                .foregroundStyle(palette.textSecondary)
                Text("Los perfiles no aislan procesos del mismo usuario de macOS. No mezcles datos corporativos y personales con esta funcion todavia. Agentes, trackers y notificaciones pueden enviar datos a sus proveedores. Para una separacion mas fuerte se necesitan controles del sistema y la autorizacion que corresponda.")
                    .font(.caption)
                    .foregroundStyle(palette.textSecondary)
            }

            VStack(alignment: .leading, spacing: 8) {
                Text("Agentes disponibles (seleccion multiple)")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(palette.textSecondary)
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 140), spacing: 8)], spacing: 8) {
                    ForEach(AgentProviderId.allCases) { agent in
                        let selected = selectedAgents.contains(agent)
                        Button {
                            if selected && selectedAgents.count > 1 {
                                selectedAgents.remove(agent)
                            } else {
                                selectedAgents.insert(agent)
                            }
                        } label: {
                            HStack(spacing: 6) {
                                Image(systemName: selected ? "checkmark.circle.fill" : "circle")
                                    .foregroundStyle(selected ? palette.accentPrimary : palette.textSecondary)
                                Text(agent.title)
                                    .font(.footnote.weight(.semibold))
                                    .foregroundStyle(palette.textPrimary)
                                    .lineLimit(1)
                            }
                            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                            .padding(.horizontal, 10)
                            .background(selected ? palette.accentPrimary.opacity(0.16) : palette.card, in: .rect(cornerRadius: 10))
                            .overlay(
                                RoundedRectangle(cornerRadius: 10)
                                    .stroke(selected ? palette.accentPrimary : palette.border, lineWidth: 1)
                            )
                        }
                        .buttonStyle(.plain)
                    }
                }
            }

            VStack(alignment: .leading, spacing: 8) {
                Text("Dispositivos Apple")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(palette.textSecondary)
                HStack(spacing: 8) {
                    deviceToggle("iphone", label: "iPhone", icon: "iphone")
                    deviceToggle("ipad", label: "iPad", icon: "ipad")
                    deviceToggle("watch", label: "Watch", icon: "applewatch")
                }
            }
        }
    }

    private func deviceToggle(_ id: String, label: String, icon: String) -> some View {
        let on = targetDevices.contains(id)
        return Button {
            if on && targetDevices.count > 1 { targetDevices.remove(id) } else { targetDevices.insert(id) }
        } label: {
            Label(label, systemImage: icon)
                .font(.caption.weight(.semibold))
                .frame(maxWidth: .infinity, minHeight: 44)
                .background(on ? palette.accentPrimary.opacity(0.16) : palette.card, in: .rect(cornerRadius: 10))
                .overlay(RoundedRectangle(cornerRadius: 10).stroke(on ? palette.accentPrimary : palette.border, lineWidth: 1))
                .foregroundStyle(on ? palette.accentPrimary : palette.textSecondary)
        }
        .buttonStyle(.plain)
    }

    private var connectStep: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("2. Conecta tu broker")
                .font(.title2.bold())
                .foregroundStyle(palette.textPrimary)
            Text("Pega el URI aipa://pair de tu Mac o introduce URL HTTPS y token manualmente.")
                .font(.subheadline)
                .foregroundStyle(palette.textSecondary)
            Text("Otra conexion necesita broker, puerto, credenciales, cuentas y workspaces separados. La configuracion actual no comprueba todos estos recursos ni separa automaticamente el bridge.")
                .font(.caption)
                .foregroundStyle(palette.textSecondary)

            HStack(spacing: 8) {
                TextField("aipa://pair?url=https://...&token=...", text: $pairingURI)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .padding(12)
                    .background(palette.card, in: .rect(cornerRadius: 12))
                    .overlay(RoundedRectangle(cornerRadius: 12).stroke(palette.border, lineWidth: 1))
                    .foregroundStyle(palette.textPrimary)
                Button("Pegar") {
                    #if canImport(UIKit)
                    if let text = UIPasteboard.general.string {
                        pairingURI = text
                        applyPairingURI()
                    }
                    #endif
                }
                .buttonStyle(.borderedProminent)
                .tint(palette.accentPrimary)
                .foregroundStyle(.black)
                .frame(minHeight: 44)
            }

            if !pairingURI.isEmpty {
                Button("Aplicar URI") { applyPairingURI() }
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(palette.accentPrimary)
            }

            VStack(alignment: .leading, spacing: 10) {
                labeledField("URL del broker (HTTPS)", placeholder: "https://tu-mac.tailnet.ts.net", text: $brokerURL)
                labeledField("Token X-Aipa-Token", placeholder: "aipa_...", text: $token, secure: true)
                labeledField("Codigo de emparejamiento (opcional)", placeholder: "123456", text: $pairingCode)
            }

            DisclosureGroup("Comandos de inicio en tu Mac", isExpanded: $showMacCommands) {
                VStack(spacing: 10) {
                    CopyCommandCard(
                        title: "Copiar URI de emparejamiento",
                        command: "bash scripts/aipa-pair-uri.sh | pbcopy",
                        palette: palette
                    )
                    CopyCommandCard(
                        title: "Publicar HTTPS con Tailscale Serve",
                        command: "tailscale serve --bg 8765",
                        palette: palette
                    )
                }
                .padding(.top, 8)
            }
            .tint(palette.accentPrimary)
            .aipaCard(palette: palette)
        }
    }

    private var finishStep: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("3. Ancla y avisos")
                .font(.title2.bold())
                .foregroundStyle(palette.textPrimary)
            Text("Elige la conversacion principal (ancla) y configura alertas push mediante ntfy.")
                .font(.subheadline)
                .foregroundStyle(palette.textSecondary)

            if !detectedSessions.isEmpty {
                VStack(alignment: .leading, spacing: 8) {
                    Text("Conversacion ancla")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(palette.textSecondary)
                    ForEach(detectedSessions.prefix(10)) { session in
                        let selected = anchorSessionId == session.id
                        Button {
                            anchorSessionId = session.id
                        } label: {
                            HStack {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(session.title)
                                        .font(.subheadline.weight(.semibold))
                                        .foregroundStyle(palette.textPrimary)
                                        .lineLimit(1)
                                    Text(session.workspaceName)
                                        .font(.caption)
                                        .foregroundStyle(palette.textSecondary)
                                }
                                Spacer()
                                Image(systemName: selected ? "checkmark.circle.fill" : "circle")
                                    .foregroundStyle(selected ? palette.accentPrimary : palette.textSecondary)
                            }
                            .padding(12)
                            .background(selected ? palette.accentPrimary.opacity(0.14) : palette.card, in: .rect(cornerRadius: 12))
                            .overlay(RoundedRectangle(cornerRadius: 12).stroke(selected ? palette.accentPrimary : palette.border, lineWidth: 1))
                        }
                        .buttonStyle(.plain)
                    }
                }
            }

            VStack(alignment: .leading, spacing: 8) {
                Label("Notificaciones push (ntfy)", systemImage: "bell.badge.fill")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(palette.textPrimary)
                Text("Con firma gratuita de Apple, los avisos push llegan por la app ntfy. Instala ntfy en tu iPhone y suscribete al topic configurado en tu Mac (AIPA_NTFY_TOPIC).")
                    .font(.caption)
                    .foregroundStyle(palette.textSecondary)
                CopyCommandCard(
                    title: "Ver topic actual en tu Mac",
                    command: "grep NTFY_TOPIC ~/.aipa/.env 2>/dev/null",
                    palette: palette
                )
            }
            .aipaCard(palette: palette)

            let effectiveName = assistantName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "AIPA" : assistantName
            VStack(alignment: .leading, spacing: 6) {
                Label("Personalizar nombre en el icono", systemImage: "app.badge")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(palette.textPrimary)
                Text("Para mostrar \"\(effectiveName)\" bajo el icono de iOS, recompila desde tu Mac con:")
                    .font(.caption)
                    .foregroundStyle(palette.textSecondary)
                CopyCommandCard(
                    title: "Compilar con nombre propio",
                    command: "AIPA_APP_NAME=\"\(effectiveName)\" bash scripts/deploy_apple_native.sh --team-id TU_TEAM_ID",
                    palette: palette
                )
            }
            .aipaCard(palette: palette)
        }
    }

    private var footerBar: some View {
        HStack(spacing: 12) {
            if step > 0 {
                Button("Atras") {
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
        case 0: return "Siguiente"
        case 1: return isConnecting ? "Conectando..." : "Verificar y conectar"
        default: return "Empezar"
        }
    }

    private func labeledField(_ label: String, placeholder: String, text: Binding<String>, secure: Bool = false) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(label)
                .font(.caption.weight(.semibold))
                .foregroundStyle(palette.textSecondary)
            Group {
                if secure {
                    SecureField(placeholder, text: text)
                } else {
                    TextField(placeholder, text: text)
                }
            }
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .padding(12)
            .background(palette.card, in: .rect(cornerRadius: 12))
            .overlay(RoundedRectangle(cornerRadius: 12).stroke(palette.border, lineWidth: 1))
            .foregroundStyle(palette.textPrimary)
        }
    }

    private func applyPairingURI() {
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
            localError = "Introduce URL HTTPS y token del broker."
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
