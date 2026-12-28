import AipaCore
import SwiftUI

struct SettingsView: View {
    @Bindable var store: AppStore
    @State private var notifStatus: NotificationStatusResponse?
    @State private var testPushMessage: String?

    private var palette: AipaPalette { store.palette }

    var body: some View {
        NavigationStack {
            Form {
                Section(store.language.tr("Idioma", "Language")) {
                    Picker(store.language.tr("Idioma de la app", "App language"), selection: Binding(
                        get: { store.language },
                        set: { store.setLanguage($0) }
                    )) {
                        ForEach(AppLanguage.allCases) { lang in
                            Text(lang.displayName).tag(lang)
                        }
                    }
                    .pickerStyle(.segmented)
                }

                Section(store.language.tr("Perfiles conectados", "Connected profiles")) {
                    ForEach(store.profiles) { profile in
                        Button {
                            store.selectProfile(profile.id)
                        } label: {
                            HStack {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(profile.assistantName)
                                        .font(.subheadline.weight(.semibold))
                                        .foregroundStyle(palette.textPrimary)
                                    Text("\(profile.profile.displayLabel) · \(profile.agentProvider.capitalized)")
                                        .font(.caption)
                                        .foregroundStyle(palette.textSecondary)
                                }
                                Spacer()
                                if profile.id == store.activeProfile?.id {
                                    Image(systemName: "checkmark.circle.fill")
                                        .foregroundStyle(palette.accentPrimary)
                                }
                            }
                        }
                        .swipeActions {
                            Button(role: .destructive) {
                                store.removeProfile(profile.id)
                            } label: {
                                Label(store.language.tr("Eliminar", "Delete"), systemImage: "trash")
                            }
                        }
                    }
                    Button {
                        store.showOnboarding = true
                    } label: {
                        Label(store.language.tr("Anadir o reconfigurar perfil", "Add or reconfigure profile"), systemImage: "plus.circle.fill")
                    }
                }

                Section(store.language.tr("Inicio y ancla", "Home & anchor")) {
                    if !store.primarySessions.isEmpty {
                        Picker(store.language.tr("Conversacion ancla", "Anchor conversation"), selection: Binding(
                            get: { store.anchorSession?.id ?? "" },
                            set: { newId in
                                if !newId.isEmpty {
                                    store.setAnchorSession(newId)
                                    if let title = store.sessions.first(where: { $0.id == newId })?.title {
                                        store.showNotice(store.language.tr("Ancla: \(title)", "Anchor: \(title)"))
                                    }
                                }
                            }
                        )) {
                            ForEach(store.primarySessions) { session in
                                Text(session.title).tag(session.id)
                            }
                        }
                    }

                    let isEnterprise = store.activeProfile?.profile.isEnterpriseSafe == true
                    let availableShortcuts = ExtensionRegistry.modules.filter { !isEnterprise || $0.enterpriseSafe }
                    Picker(store.language.tr("Acceso directo superior", "Top shortcut"), selection: Binding(
                        get: { store.homeShortcutModuleId },
                        set: { store.setHomeShortcutModuleId($0) }
                    )) {
                        Text(store.language.tr("Ninguno", "None")).tag("")
                        ForEach(availableShortcuts) { mod in
                            Text(mod.title).tag(mod.id)
                        }
                    }
                }

                Section(store.language.tr("Tema visual", "Visual theme")) {
                    Picker(store.language.tr("Ambiente", "Atmosphere"), selection: Binding(
                        get: { store.themePreference },
                        set: { store.setThemePreference($0) }
                    )) {
                        ForEach(AipaThemePreference.allCases) { pref in
                            Text(pref.displayName).tag(pref)
                        }
                    }

                    if store.themePreference == .auto {
                        HStack {
                            Label(
                                store.autoWeatherSummary ?? store.language.tr("Ajustando segun hora y clima...", "Adjusting by time & weather..."),
                                systemImage: "cloud.sun.fill"
                            )
                            .font(.caption)
                            .foregroundStyle(palette.textSecondary)
                            Spacer()
                            Button(store.language.tr("Actualizar", "Refresh")) {
                                Task { await store.refreshAutoTheme(force: true) }
                            }
                            .font(.caption.weight(.semibold))
                        }
                    }

                    ScrollView(.horizontal) {
                        HStack(spacing: 10) {
                            ForEach(AipaThemeId.allCases) { id in
                                let selected = store.themeId == id
                                Button {
                                    store.setTheme(id)
                                } label: {
                                    ZStack(alignment: .bottomLeading) {
                                        Image(id.wallpaperAssetName)
                                            .resizable()
                                            .scaledToFill()
                                            .frame(width: 92, height: 62)
                                            .clipShape(.rect(cornerRadius: 12))
                                        LinearGradient(
                                            colors: [.clear, .black.opacity(0.65)],
                                            startPoint: .top,
                                            endPoint: .bottom
                                        )
                                        .clipShape(.rect(cornerRadius: 12))
                                        Text(id.displayName)
                                            .font(.caption2.weight(.semibold))
                                            .foregroundStyle(.white)
                                            .padding(6)
                                    }
                                    .overlay(
                                        RoundedRectangle(cornerRadius: 12)
                                            .stroke(selected ? palette.accentPrimary : .clear, lineWidth: 2)
                                    )
                                }
                                .buttonStyle(.plain)
                            }
                        }
                        .padding(.vertical, 4)
                    }
                    .scrollIndicators(.hidden)
                }

                Section(store.language.tr("Voz y sintesis", "Voice & speech")) {
                    Toggle(store.language.tr("Leer resumen al terminar tarea", "Read summary when task finishes"), isOn: Binding(
                        get: { store.ttsEnabled },
                        set: { store.setTTSEnabled($0) }
                    ))
                    Toggle(store.language.tr("Revisar transcripcion antes de enviar", "Review transcription before sending"), isOn: Binding(
                        get: { store.reviewVoiceBeforeSend },
                        set: { store.setReviewVoiceBeforeSend($0) }
                    ))
                    HStack {
                        Text(store.language.tr("Voz activa", "Active voice"))
                        Spacer()
                        Text(SpeechSynthesizer.shared.activeVoiceDescription())
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                    Button(store.language.tr("Probar voz", "Test voice")) {
                        SpeechSynthesizer.shared.speakConcise(store.language.tr(
                            "Hola. Soy \(store.assistantName). Esta es una prueba breve de sintesis.",
                            "Hello. I am \(store.assistantName). This is a short speech test."
                        ))
                    }
                }

                Section(store.language.tr("Notificaciones y Watch", "Notifications & Watch")) {
                    if let status = notifStatus {
                        HStack {
                            Text(store.language.tr("ntfy configurado", "ntfy configured"))
                            Spacer()
                            Text(status.ntfyConfigured ? store.language.tr("Si", "Yes") : store.language.tr("No", "No"))
                                .foregroundStyle(status.ntfyConfigured ? palette.speaking : palette.waiting)
                        }
                        if let ok = status.lastOkAt {
                            HStack {
                                Text(store.language.tr("Ultimo envio OK", "Last successful send"))
                                Spacer()
                                Text(String(ok.prefix(19)).replacingOccurrences(of: "T", with: " "))
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                            }
                        }
                    }
                    Button(store.language.tr("Enviar push de prueba", "Send test push")) {
                        Task { await runTestPush() }
                    }
                    if let testPushMessage {
                        Text(testPushMessage)
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                    Button(store.language.tr("Sincronizar con Apple Watch", "Sync with Apple Watch")) {
                        store.syncWatchContext()
                        store.showNotice(store.language.tr("Contexto enviado al Watch", "Context sent to Watch"))
                    }
                }
            }
            .scrollContentBackground(.hidden)
            .background(palette.background)
            .navigationTitle(store.language.tr("Ajustes", "Settings"))
            .task {
                if let client = store.activeClient {
                    notifStatus = try? await client.notificationStatus()
                }
            }
        }
    }

    private func runTestPush() async {
        guard let client = store.activeClient else { return }
        do {
            let res = try await client.sendTestPush()
            testPushMessage = store.language.tr(
                "Estado: \(res.status) · ntfy enviado: \(res.ntfySent == true ? "si" : "no")",
                "Status: \(res.status) · ntfy sent: \(res.ntfySent == true ? "yes" : "no")"
            )
            notifStatus = try? await client.notificationStatus()
        } catch {
            testPushMessage = error.localizedDescription
        }
    }
}
