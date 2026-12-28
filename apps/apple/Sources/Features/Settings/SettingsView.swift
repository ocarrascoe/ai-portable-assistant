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
                                Label("Eliminar", systemImage: "trash")
                            }
                        }
                    }
                    Button {
                        store.showOnboarding = true
                    } label: {
                        Label("Anadir o reconfigurar perfil", systemImage: "plus.circle.fill")
                    }
                }

                Section(store.language.tr("Inicio y ancla", "Home & anchor")) {
                    if !store.primarySessions.isEmpty {
                        Picker("Conversacion ancla", selection: Binding(
                            get: { store.anchorSession?.id ?? "" },
                            set: { newId in
                                if !newId.isEmpty {
                                    store.setAnchorSession(newId)
                                    if let title = store.sessions.first(where: { $0.id == newId })?.title {
                                        store.showNotice("Ancla: \(title)")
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
                    Picker("Acceso directo superior", selection: Binding(
                        get: { store.homeShortcutModuleId },
                        set: { store.setHomeShortcutModuleId($0) }
                    )) {
                        Text("Ninguno").tag("")
                        ForEach(availableShortcuts) { mod in
                            Text(mod.title).tag(mod.id)
                        }
                    }
                }

                Section(store.language.tr("Tema visual", "Visual theme")) {
                    Picker("Ambiente", selection: Binding(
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
                                store.autoWeatherSummary ?? "Ajustando segun hora y clima...",
                                systemImage: "cloud.sun.fill"
                            )
                            .font(.caption)
                            .foregroundStyle(palette.textSecondary)
                            Spacer()
                            Button("Actualizar") {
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
                    Toggle("Leer resumen al terminar tarea", isOn: Binding(
                        get: { store.ttsEnabled },
                        set: { store.setTTSEnabled($0) }
                    ))
                    Toggle("Revisar transcripcion antes de enviar", isOn: Binding(
                        get: { store.reviewVoiceBeforeSend },
                        set: { store.setReviewVoiceBeforeSend($0) }
                    ))
                    HStack {
                        Text("Voz activa")
                        Spacer()
                        Text(SpeechSynthesizer.shared.activeVoiceDescription())
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                    Button("Probar voz") {
                        SpeechSynthesizer.shared.speakConcise("Hola. Soy \(store.assistantName). Esta es una prueba breve de sintesis.")
                    }
                }

                Section(store.language.tr("Notificaciones y Watch", "Notifications & Watch")) {
                    if let status = notifStatus {
                        HStack {
                            Text("ntfy configurado")
                            Spacer()
                            Text(status.ntfyConfigured ? "Si" : "No")
                                .foregroundStyle(status.ntfyConfigured ? palette.speaking : palette.waiting)
                        }
                        if let ok = status.lastOkAt {
                            HStack {
                                Text("Ultimo envio OK")
                                Spacer()
                                Text(String(ok.prefix(19)).replacingOccurrences(of: "T", with: " "))
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                            }
                        }
                    }
                    Button("Enviar push de prueba") {
                        Task { await runTestPush() }
                    }
                    if let testPushMessage {
                        Text(testPushMessage)
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                    Button("Sincronizar con Apple Watch") {
                        store.syncWatchContext()
                        store.showNotice("Contexto enviado al Watch")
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
            testPushMessage = "Estado: \(res.status) · ntfy enviado: \(res.ntfySent == true ? "si" : "no")"
            notifStatus = try? await client.notificationStatus()
        } catch {
            testPushMessage = error.localizedDescription
        }
    }
}
