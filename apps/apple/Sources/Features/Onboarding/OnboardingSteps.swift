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
    let lang: AppLanguage
    var onScanQR: (() -> Void)? = nil
    var onPasteTransfer: (() -> Void)? = nil

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            if onScanQR != nil || onPasteTransfer != nil {
                VStack(alignment: .leading, spacing: 8) {
                    Label(
                        lang.tr("Ya configurado en otro dispositivo?", "Already set up on another device?"),
                        systemImage: "qrcode.viewfinder"
                    )
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(palette.accentPrimary)
                    Text(
                        lang.tr(
                            "Importa todos tus perfiles, tokens, tema e idioma al instante sin rellenar nada.",
                            "Import all your profiles, tokens, theme, and language instantly without filling this form."
                        )
                    )
                    .font(.caption)
                    .foregroundStyle(palette.textSecondary)
                    HStack(spacing: 8) {
                        if let onScanQR {
                            Button(action: onScanQR) {
                                Label(lang.tr("Escanear QR", "Scan QR"), systemImage: "camera.viewfinder")
                                    .font(.caption.weight(.bold))
                                    .frame(maxWidth: .infinity, minHeight: 40)
                            }
                            .buttonStyle(.borderedProminent)
                            .tint(palette.accentPrimary)
                            .foregroundStyle(.black)
                        }
                        if let onPasteTransfer {
                            Button(action: onPasteTransfer) {
                                Label(lang.tr("Pegar enlace", "Paste link"), systemImage: "doc.on.clipboard")
                                    .font(.caption.weight(.semibold))
                                    .frame(maxWidth: .infinity, minHeight: 40)
                            }
                            .buttonStyle(.bordered)
                            .tint(palette.accentPrimary)
                        }
                    }
                }
                .padding(12)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(palette.accentPrimary.opacity(0.10), in: .rect(cornerRadius: 14))
                .overlay(
                    RoundedRectangle(cornerRadius: 14)
                        .stroke(palette.accentPrimary.opacity(0.35), lineWidth: 1)
                )
            }

            Text(lang.tr("1. Identidad y entorno", "1. Identity & environment"))
                .font(.title2.bold())
                .foregroundStyle(palette.textPrimary)
            Text(lang.tr("Define el nombre de tu asistente, el perfil de seguridad y que agentes usaras.", "Set your assistant's name, security profile, and which agents to connect."))
                .font(.subheadline)
                .foregroundStyle(palette.textSecondary)

            VStack(alignment: .leading, spacing: 6) {
                Text(lang.tr("Nombre del asistente", "Assistant name"))
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(palette.textSecondary)
                TextField(lang.tr("Ej. YourNameBot o NicknameBot", "e.g. YourNameBot or NicknameBot"), text: $assistantName)
                    .textInputAutocapitalization(.words)
                    .autocorrectionDisabled()
                    .padding(12)
                    .background(palette.card, in: .rect(cornerRadius: 12))
                    .overlay(RoundedRectangle(cornerRadius: 12).stroke(palette.border, lineWidth: 1))
                    .foregroundStyle(palette.textPrimary)
            }

            VStack(alignment: .leading, spacing: 8) {
                Text(lang.tr("Perfil de seguridad", "Security profile"))
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(palette.textSecondary)
                Picker(lang.tr("Perfil", "Profile"), selection: $profileMode) {
                    Text(lang.tr("Personal", "Personal")).tag(SecurityProfile.personal)
                    Text(lang.tr("Empresa", "Enterprise")).tag(SecurityProfile.enterpriseSafe)
                }
                .pickerStyle(.segmented)
                Text(
                    profileMode == .enterpriseSafe
                        ? lang.tr("Exige aprobaciones firmadas y oculta detalles en notificaciones.", "Requires signed approvals and redacts details in push notifications.")
                        : lang.tr("Permite notificaciones con detalles. Ajustalo segun tus politicas de uso.", "Allows detailed notifications. Adjust to match your usage policies.")
                )
                .font(.caption)
                .foregroundStyle(palette.textSecondary)
                Text(lang.tr(
                    "Los perfiles no aislan procesos del mismo usuario de macOS. Agentes, trackers y notificaciones pueden enviar datos a sus proveedores. Para una separacion estricta usa cuentas o equipos separados.",
                    "Profiles do not isolate processes under the same macOS user. Agents, trackers, and notifications may send data to their providers. Use separate OS accounts or machines for strict isolation."
                ))
                    .font(.caption)
                    .foregroundStyle(palette.textSecondary)
            }

            VStack(alignment: .leading, spacing: 8) {
                Text(lang.tr("Agentes disponibles (seleccion multiple)", "Available agents (multi-select)"))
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
                Text(lang.tr("Dispositivos Apple", "Apple devices"))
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
    let lang: AppLanguage
    let onApplyURI: () -> Void
    var onScanQR: (() -> Void)? = nil

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text(lang.tr("2. Conecta tu broker", "2. Connect your broker"))
                .font(.title2.bold())
                .foregroundStyle(palette.textPrimary)
            Text(lang.tr("Pega el URI aipa://pair de tu Mac o introduce URL HTTPS y token manualmente.", "Paste the aipa://pair URI from your computer or enter the HTTPS URL and token manually."))
                .font(.subheadline)
                .foregroundStyle(palette.textSecondary)

            VStack(alignment: .leading, spacing: 6) {
                Label(lang.tr("Requisitos previos", "Prerequisites"), systemImage: "checklist")
                    .font(.caption.weight(.bold))
                    .foregroundStyle(palette.accentPrimary)
                Text(lang.tr("1. Un ordenador encendido ejecutando el broker local (aipa-broker).", "1. An always-on computer running the local broker (aipa-broker)."))
                    .font(.caption)
                    .foregroundStyle(palette.textSecondary)
                Text(lang.tr("2. Tailscale activo en ordenador y movil para conexion privada HTTPS.", "2. Tailscale active on computer and mobile for private HTTPS."))
                    .font(.caption)
                    .foregroundStyle(palette.textSecondary)
                Text(lang.tr("3. App ntfy en tu iPhone suscrita a tu topic para avisos push.", "3. ntfy app on your iPhone subscribed to your topic for push alerts."))
                    .font(.caption)
                    .foregroundStyle(palette.textSecondary)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(12)
            .background(palette.card, in: .rect(cornerRadius: 12))
            .overlay(RoundedRectangle(cornerRadius: 12).stroke(palette.border, lineWidth: 1))

            Text(lang.tr(
                "Otra conexion necesita broker, puerto, credenciales, cuentas y workspaces separados. La configuracion actual no comprueba todos estos recursos ni separa automaticamente el bridge.",
                "A separate connection requires its own broker, port, credentials, accounts, and workspaces. The current setup does not automatically verify or isolate every resource."
            ))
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
                Button(lang.tr("Pegar", "Paste")) {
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

            if let onScanQR {
                Button(action: onScanQR) {
                    Label(
                        lang.tr("Escanear QR desde otro dispositivo", "Scan QR from another device"),
                        systemImage: "qrcode.viewfinder"
                    )
                    .font(.subheadline.weight(.semibold))
                    .frame(maxWidth: .infinity, minHeight: 44)
                }
                .buttonStyle(.bordered)
                .tint(palette.accentPrimary)
            }

            if !pairingURI.isEmpty {
                Button(lang.tr("Aplicar URI", "Apply URI"), action: onApplyURI)
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(palette.accentPrimary)
            }

            VStack(alignment: .leading, spacing: 10) {
                OnboardingLabeledField(label: lang.tr("URL del broker (HTTPS)", "Broker URL (HTTPS)"), placeholder: "https://your-mac.tailnet.ts.net", text: $brokerURL, palette: palette)
                OnboardingLabeledField(label: lang.tr("Token X-Aipa-Token", "X-Aipa-Token"), placeholder: "aipa_...", text: $token, secure: true, palette: palette)
                OnboardingLabeledField(label: lang.tr("Codigo de emparejamiento (opcional)", "Pairing code (optional)"), placeholder: "123456", text: $pairingCode, palette: palette)
            }

            DisclosureGroup(lang.tr("Comandos de inicio en tu Mac", "Startup commands on your Mac"), isExpanded: $showMacCommands) {
                VStack(spacing: 10) {
                    CopyCommandCard(
                        title: lang.tr("Copiar URI de emparejamiento", "Copy pairing URI"),
                        command: "cat ~/.aipa/pairing.uri | pbcopy",
                        palette: palette
                    )
                    CopyCommandCard(
                        title: lang.tr("Publicar HTTPS con Tailscale Serve", "Expose HTTPS with Tailscale Serve"),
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
    let lang: AppLanguage

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text(lang.tr("3. Ancla y avisos", "3. Anchor & alerts"))
                .font(.title2.bold())
                .foregroundStyle(palette.textPrimary)
            Text(lang.tr("Elige la conversacion principal (ancla) y configura alertas push mediante ntfy.", "Pick your main anchor conversation and set up push alerts via ntfy."))
                .font(.subheadline)
                .foregroundStyle(palette.textSecondary)

            if !detectedSessions.isEmpty {
                VStack(alignment: .leading, spacing: 8) {
                    Text(lang.tr("Conversacion ancla", "Anchor conversation"))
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
                Label(lang.tr("Notificaciones push (ntfy)", "Push notifications (ntfy)"), systemImage: "bell.badge.fill")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(palette.textPrimary)
                Text(lang.tr(
                    "Con firma gratuita de Apple, los avisos push llegan por la app ntfy. Instala ntfy en tu iPhone y suscribete al topic configurado en tu Mac (AIPA_NTFY_TOPIC).",
                    "With free Apple signing, push alerts arrive through the ntfy app. Install ntfy on your iPhone and subscribe to the topic configured on your Mac (AIPA_NTFY_TOPIC)."
                ))
                    .font(.caption)
                    .foregroundStyle(palette.textSecondary)
                CopyCommandCard(
                    title: lang.tr("Ver topic actual en tu Mac", "View current topic on your Mac"),
                    command: "grep NTFY_TOPIC ~/.aipa/.env ~/.koma/.env 2>/dev/null",
                    palette: palette
                )
            }
            .aipaCard(palette: palette)

            let effectiveName = assistantName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "AIPA" : assistantName
            VStack(alignment: .leading, spacing: 6) {
                Label(lang.tr("Personalizar nombre en el icono", "Customize app icon label"), systemImage: "app.badge")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(palette.textPrimary)
                Text(lang.tr("Para mostrar \"\(effectiveName)\" bajo el icono de iOS, recompila desde tu Mac con:", "To display \"\(effectiveName)\" under the iOS icon, rebuild from your Mac with:"))
                    .font(.caption)
                    .foregroundStyle(palette.textSecondary)
                CopyCommandCard(
                    title: lang.tr("Compilar con nombre propio", "Build with custom name"),
                    command: "AIPA_APP_NAME=\"\(effectiveName)\" bash scripts/deploy_apple_native.sh --team-id YOUR_TEAM_ID",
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
