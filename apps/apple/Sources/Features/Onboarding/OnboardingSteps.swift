import AipaCore
import SwiftUI
#if canImport(UIKit)
import UIKit
#endif

struct OnboardingIdentityStep: View {
    @Binding var assistantName: String
    @Binding var profileMode: SecurityProfile
    @Binding var selectedAgents: Set<AgentProviderId>
    @Binding var targetDevices: Set<String>
    let palette: AipaPalette

    var body: some View {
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
}

struct OnboardingConnectStep: View {
    @Binding var pairingURI: String
    @Binding var brokerURL: String
    @Binding var token: String
    @Binding var pairingCode: String
    @Binding var showMacCommands: Bool
    let palette: AipaPalette
    let onApplyURI: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("2. Conecta tu broker")
                .font(.title2.bold())
                .foregroundStyle(palette.textPrimary)
            Text("Pega el URI aipa://pair de tu Mac o introduce URL HTTPS y token manualmente.")
                .font(.subheadline)
                .foregroundStyle(palette.textSecondary)

            VStack(alignment: .leading, spacing: 6) {
                Label("Requisitos previos", systemImage: "checklist")
                    .font(.caption.weight(.bold))
                    .foregroundStyle(palette.accentPrimary)
                Text("1. Un ordenador encendido ejecutando el broker local (aipa-broker).")
                    .font(.caption)
                    .foregroundStyle(palette.textSecondary)
                Text("2. Tailscale activo en ordenador y movil para conexion privada HTTPS.")
                    .font(.caption)
                    .foregroundStyle(palette.textSecondary)
                Text("3. App ntfy en tu iPhone suscrita a tu topic para avisos push.")
                    .font(.caption)
                    .foregroundStyle(palette.textSecondary)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(12)
            .background(palette.card, in: .rect(cornerRadius: 12))
            .overlay(RoundedRectangle(cornerRadius: 12).stroke(palette.border, lineWidth: 1))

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
                        onApplyURI()
                    }
                    #endif
                }
                .buttonStyle(.borderedProminent)
                .tint(palette.accentPrimary)
                .foregroundStyle(.black)
                .frame(minHeight: 44)
            }

            if !pairingURI.isEmpty {
                Button("Aplicar URI", action: onApplyURI)
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(palette.accentPrimary)
            }

            VStack(alignment: .leading, spacing: 10) {
                OnboardingLabeledField(label: "URL del broker (HTTPS)", placeholder: "https://tu-mac.tailnet.ts.net", text: $brokerURL, palette: palette)
                OnboardingLabeledField(label: "Token X-Aipa-Token", placeholder: "aipa_...", text: $token, secure: true, palette: palette)
                OnboardingLabeledField(label: "Codigo de emparejamiento (opcional)", placeholder: "123456", text: $pairingCode, palette: palette)
            }

            DisclosureGroup("Comandos de inicio en tu Mac", isExpanded: $showMacCommands) {
                VStack(spacing: 10) {
                    CopyCommandCard(
                        title: "Copiar URI de emparejamiento",
                        command: "cat ~/.aipa/pairing.uri | pbcopy",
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
}

struct OnboardingFinishStep: View {
    let assistantName: String
    let detectedSessions: [AgentSession]
    @Binding var anchorSessionId: String?
    let palette: AipaPalette

    var body: some View {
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
                    command: "grep NTFY_TOPIC ~/.aipa/.env ~/.koma/.env 2>/dev/null",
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
}

struct OnboardingLabeledField: View {
    let label: String
    let placeholder: String
    @Binding var text: String
    var secure: Bool = false
    let palette: AipaPalette

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(label)
                .font(.caption.weight(.semibold))
                .foregroundStyle(palette.textSecondary)
            Group {
                if secure {
                    SecureField(placeholder, text: $text)
                } else {
                    TextField(placeholder, text: $text)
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
}
