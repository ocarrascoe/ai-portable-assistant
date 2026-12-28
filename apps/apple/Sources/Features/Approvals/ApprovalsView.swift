import AipaCore
import SwiftUI

struct ApprovalsView: View {
    @Bindable var store: AppStore
    @Environment(\.dismiss) private var dismiss

    private var palette: AipaPalette { store.palette }

    var body: some View {
        NavigationStack {
            List {
                ForEach(store.pendingApprovals, id: \.interaction.id) { entry in
                    VStack(alignment: .leading, spacing: 10) {
                        HStack {
                            Image(systemName: "shield.lefthalf.filled")
                                .foregroundStyle(palette.waiting)
                            Text(entry.session.title)
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(palette.textSecondary)
                            Spacer()
                            Text(entry.interaction.kind.uppercased())
                                .font(.caption2.bold())
                                .padding(.horizontal, 6)
                                .padding(.vertical, 2)
                                .background(palette.waiting.opacity(0.2), in: Capsule())
                                .foregroundStyle(palette.waiting)
                        }

                        Text(entry.interaction.title)
                            .font(.headline)
                            .foregroundStyle(palette.textPrimary)

                        if let cmd = entry.interaction.command, !cmd.isEmpty {
                            Text(cmd)
                                .font(.caption.monospaced())
                                .foregroundStyle(palette.textPrimary)
                                .textSelection(.enabled)
                                .padding(10)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .background(palette.background, in: .rect(cornerRadius: 8))
                        }

                        if let path = entry.interaction.filePath, !path.isEmpty {
                            Label(path, systemImage: "doc.text")
                                .font(.caption)
                                .foregroundStyle(palette.textSecondary)
                        }

                        if let preview = entry.interaction.preview, !preview.isEmpty {
                            ScrollView {
                                Text(preview)
                                    .font(.caption.monospaced())
                                    .foregroundStyle(palette.textPrimary)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                            }
                            .frame(maxHeight: 160)
                            .padding(8)
                            .background(palette.background, in: .rect(cornerRadius: 8))
                        }

                        if entry.interaction.truncated {
                            Label(store.language.tr("Vista previa truncada: verifica el cambio completo en tu Mac antes de aprobar.", "Preview truncated: verify the full change on your computer before approving."), systemImage: "exclamationmark.triangle.fill")
                                .font(.caption2.weight(.semibold))
                                .foregroundStyle(palette.waiting)
                        }

                        HStack(spacing: 10) {
                            Button(role: .destructive) {
                                Task {
                                    await store.respondToInteraction(
                                        sessionId: entry.session.id,
                                        interaction: entry.interaction,
                                        approved: false
                                    )
                                }
                            } label: {
                                Text(store.language.tr("Rechazar", "Deny"))
                                    .frame(maxWidth: .infinity, minHeight: 44)
                            }
                            .buttonStyle(.bordered)

                            Button {
                                Task {
                                    await store.respondToInteraction(
                                        sessionId: entry.session.id,
                                        interaction: entry.interaction,
                                        approved: true
                                    )
                                }
                            } label: {
                                Label(store.language.tr("Aprobar", "Approve"), systemImage: "faceid")
                                    .frame(maxWidth: .infinity, minHeight: 44)
                            }
                            .buttonStyle(.borderedProminent)
                            .tint(palette.accentPrimary)
                            .foregroundStyle(.black)
                        }
                    }
                    .padding(.vertical, 6)
                    .listRowBackground(palette.card)
                }
            }
            .listStyle(.insetGrouped)
            .scrollContentBackground(.hidden)
            .background(palette.background)
            .navigationTitle(store.language.tr("Aprobaciones", "Approvals"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button(store.language.tr("Cerrar", "Close")) { dismiss() }
                }
            }
            .overlay {
                if store.pendingApprovals.isEmpty {
                    ContentUnavailableView(
                        store.language.tr("Todo al dia", "All caught up"),
                        systemImage: "checkmark.shield.fill",
                        description: Text(store.language.tr("No hay acciones esperando aprobacion.", "No actions waiting for approval."))
                    )
                }
            }
        }
    }
}
