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
                Section("Perfiles conectados") {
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

                Section("Tema visual") {
                    Picker("Paleta", selection: Binding(
                        get: { store.themeId },
                        set: { store.setTheme($0) }
                    )) {
                        ForEach(AipaThemeId.allCases) { id in
                            Text(id.displayName).tag(id)
                        }
                    }
                }

                Section("Voz y sintesis") {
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

                Section("Notificaciones y Watch") {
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
            .navigationTitle("Ajustes")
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
