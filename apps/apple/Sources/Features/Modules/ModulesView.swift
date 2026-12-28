import AipaCore
import SwiftUI

struct ModulesView: View {
    @Bindable var store: AppStore

    private var palette: AipaPalette { store.palette }

    private var activeModules: [NativeExtensionModule] {
        guard let caps = store.capabilities else { return [] }
        let isEnterprise = caps.features.enterpriseSafe || caps.profile == .enterpriseSafe
        let enabled = Set(caps.extensions)
        return ExtensionRegistry.modules.filter { mod in
            enabled.contains(mod.id) && (!isEnterprise || mod.enterpriseSafe)
        }
    }

    private var publicModules: [NativeExtensionModule] {
        activeModules.filter { !$0.isPrivate }
    }

    private var privateModules: [NativeExtensionModule] {
        activeModules.filter(\.isPrivate)
    }

    var body: some View {
        NavigationStack {
            List {
                if let client = store.activeClient {
                    if !publicModules.isEmpty {
                        Section(store.language.tr("Modulos activos", "Active modules")) {
                            ForEach(publicModules) { mod in
                                moduleRow(mod, client: client)
                            }
                        }
                    }

                    if !privateModules.isEmpty {
                        Section {
                            ForEach(privateModules) { mod in
                                moduleRow(mod, client: client)
                            }
                        } header: {
                            Label(store.language.tr("Privados · Face ID", "Private · Face ID"), systemImage: "lock.shield.fill")
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(palette.accentPrimary)
                        }
                    }
                }

                Section(store.language.tr("Extensiones modulares", "Modular extensions")) {
                    VStack(alignment: .leading, spacing: 6) {
                        Text(store.language.tr("Arquitectura de extensiones", "Extension architecture"))
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(palette.textPrimary)
                        Text(store.language.tr(
                            "Cada modulo vive aislado en Sources/Features/Modules/ y se registra en ExtensionRegistry.swift. En el broker se expone bajo /v1/ext/<id>/*.",
                            "Each module lives isolated under Sources/Features/Modules/ and registers in ExtensionRegistry.swift. On the broker it is exposed under /v1/ext/<id>/*."
                        ))
                            .font(.caption)
                            .foregroundStyle(palette.textSecondary)
                    }
                    .listRowBackground(palette.card)
                }
            }
            .listStyle(.insetGrouped)
            .scrollContentBackground(.hidden)
            .background(palette.background)
            .navigationTitle(store.language.tr("Modulos", "Modules"))
            .refreshable { await store.refreshAll() }
            .overlay {
                if activeModules.isEmpty {
                    ContentUnavailableView(
                        store.language.tr("Sin modulos activos", "No active modules"),
                        systemImage: "square.grid.2x2",
                        description: Text(store.language.tr(
                            "Conecta un broker con extensiones habilitadas o pidele a tu agente crear un modulo nuevo.",
                            "Connect a broker with extensions enabled or ask your agent to build a new module."
                        ))
                    )
                }
            }
        }
    }

    private func moduleRow(_ mod: NativeExtensionModule, client: AipaBrokerClient) -> some View {
        NavigationLink {
            mod.destination(client, palette)
                .navigationTitle(mod.localizedTitle(store.language))
                .navigationBarTitleDisplayMode(.inline)
        } label: {
            HStack(spacing: 12) {
                Image(systemName: mod.icon)
                    .font(.title3)
                    .foregroundStyle(mod.isPrivate ? palette.accentWarm : palette.accentPrimary)
                    .frame(width: 28)
                VStack(alignment: .leading, spacing: 2) {
                    Text(mod.localizedTitle(store.language))
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(palette.textPrimary)
                    Text(mod.localizedSubtitle(store.language))
                        .font(.caption)
                        .foregroundStyle(palette.textSecondary)
                }
                Spacer()
                if mod.isPrivate {
                    Image(systemName: "faceid")
                        .font(.caption)
                        .foregroundStyle(palette.textSecondary)
                }
            }
            .padding(.vertical, 3)
        }
        .listRowBackground(palette.card)
    }
}
