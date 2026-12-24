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

    var body: some View {
        NavigationStack {
            List {
                if let client = store.activeClient {
                    if !activeModules.isEmpty {
                        Section("Modulos activos") {
                            ForEach(activeModules) { mod in
                                NavigationLink {
                                    mod.destination(client, palette)
                                        .navigationTitle(mod.title)
                                        .navigationBarTitleDisplayMode(.inline)
                                } label: {
                                    HStack(spacing: 12) {
                                        Image(systemName: mod.icon)
                                            .font(.title3)
                                            .foregroundStyle(palette.accentPrimary)
                                            .frame(width: 28)
                                        VStack(alignment: .leading, spacing: 2) {
                                            Text(mod.title)
                                                .font(.subheadline.weight(.semibold))
                                                .foregroundStyle(palette.textPrimary)
                                            Text(mod.subtitle)
                                                .font(.caption)
                                                .foregroundStyle(palette.textSecondary)
                                        }
                                    }
                                    .padding(.vertical, 3)
                                }
                                .listRowBackground(palette.card)
                            }
                        }
                    }
                }

                Section("Extensiones modulares") {
                    VStack(alignment: .leading, spacing: 6) {
                        Text("Arquitectura de extensiones")
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(palette.textPrimary)
                        Text("Cada modulo vive aislado en Sources/Features/Modules/ y se registra en ExtensionRegistry.swift. En el broker se expone bajo /v1/ext/<id>/*.")
                            .font(.caption)
                            .foregroundStyle(palette.textSecondary)
                    }
                    .listRowBackground(palette.card)
                }
            }
            .listStyle(.insetGrouped)
            .scrollContentBackground(.hidden)
            .background(palette.background)
            .navigationTitle("Modulos")
            .refreshable { await store.refreshAll() }
            .overlay {
                if activeModules.isEmpty {
                    ContentUnavailableView(
                        "Sin modulos activos",
                        systemImage: "square.grid.2x2",
                        description: Text("Conecta un broker con extensiones habilitadas o pidele a tu agente crear un modulo nuevo.")
                    )
                }
            }
        }
    }
}
