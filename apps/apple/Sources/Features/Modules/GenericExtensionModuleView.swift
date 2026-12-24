import AipaCore
import SwiftUI

struct GenericExtensionModuleView: View {
    let client: AipaBrokerClient
    let palette: AipaPalette
    let endpoint: String
    let emptyText: String

    @State private var rawJSON: String?
    @State private var errorText: String?
    @State private var loading = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                if loading && rawJSON == nil {
                    ProgressView()
                        .frame(maxWidth: .infinity)
                        .padding(.top, 24)
                } else if let errorText {
                    Text(errorText)
                        .font(.footnote)
                        .foregroundStyle(palette.error)
                        .aipaCard(palette: palette)
                } else if let rawJSON {
                    Text(rawJSON)
                        .font(.caption.monospaced())
                        .foregroundStyle(palette.textPrimary)
                        .textSelection(.enabled)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .aipaCard(palette: palette)
                } else {
                    Text(emptyText)
                        .font(.subheadline)
                        .foregroundStyle(palette.textSecondary)
                        .aipaCard(palette: palette)
                }
            }
            .padding(16)
        }
        .background(palette.background)
        .refreshable { await load() }
        .task { await load() }
    }

    private func load() async {
        loading = true
        errorText = nil
        defer { loading = false }
        do {
            let data = try await client.getExtensionData(path: endpoint)
            if let obj = try? JSONSerialization.jsonObject(with: data),
               let pretty = try? JSONSerialization.data(withJSONObject: obj, options: [.prettyPrinted, .sortedKeys]),
               let text = String(data: pretty, encoding: .utf8) {
                rawJSON = text
            } else {
                rawJSON = String(data: data, encoding: .utf8)
            }
        } catch {
            errorText = error.localizedDescription
        }
    }
}
