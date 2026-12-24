import AipaCore
import SwiftUI
import WidgetKit

struct AipaStatusEntry: TimelineEntry {
    let date: Date
    let snapshot: AipaWidgetSnapshot
}

struct AipaStatusProvider: TimelineProvider {
    func placeholder(in context: Context) -> AipaStatusEntry {
        AipaStatusEntry(date: Date(), snapshot: .placeholder)
    }

    func getSnapshot(in context: Context, completion: @escaping (AipaStatusEntry) -> Void) {
        completion(AipaStatusEntry(date: Date(), snapshot: AipaWidgetSnapshot.load()))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<AipaStatusEntry>) -> Void) {
        let entry = AipaStatusEntry(date: Date(), snapshot: AipaWidgetSnapshot.load())
        let next = Calendar.current.date(byAdding: .minute, value: 15, to: Date()) ?? Date()
        completion(Timeline(entries: [entry], policy: .after(next)))
    }
}

struct AipaStatusWidget: Widget {
    let kind = "AipaStatusWidget"

    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: AipaStatusProvider()) { entry in
            AipaStatusWidgetView(entry: entry)
        }
        .configurationDisplayName("Estado del asistente")
        .description("Muestra el estado actual y accesos rapidos con tu tema activo.")
        .supportedFamilies([.systemSmall, .systemMedium])
    }
}

private struct AipaStatusWidgetView: View {
    let entry: AipaStatusEntry
    @Environment(\.widgetFamily) private var family

    private var palette: AipaPalette {
        AipaPalette.resolve(AipaThemeId(rawValue: entry.snapshot.themeId) ?? .bosque)
    }

    private var accent: Color {
        if entry.snapshot.isRecording { return palette.listening }
        if entry.snapshot.waitingCount > 0 { return palette.waiting }
        if entry.snapshot.runningCount > 0 { return palette.working }
        return palette.speaking
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Circle()
                    .fill(accent)
                    .frame(width: 9, height: 9)
                Text(entry.snapshot.assistantName)
                    .font(.subheadline.weight(.bold))
                    .foregroundStyle(palette.textPrimary)
                    .lineLimit(1)
                Spacer()
                Text(entry.snapshot.profileLabel)
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(palette.textSecondary)
            }

            Spacer(minLength: 2)

            Text(entry.snapshot.statusText)
                .font(family == .systemSmall ? .headline : .title3.weight(.semibold))
                .foregroundStyle(accent)
                .lineLimit(1)

            if family == .systemMedium {
                HStack(spacing: 8) {
                    Link(destination: URL(string: "aipa://home?action=voice")!) {
                        Label("Hablar", systemImage: "mic.fill")
                            .font(.caption.weight(.semibold))
                            .padding(.horizontal, 12)
                            .padding(.vertical, 6)
                            .background(accent.opacity(0.20), in: Capsule())
                            .foregroundStyle(accent)
                    }
                    Link(destination: URL(string: "aipa://home")!) {
                        Label("Abrir", systemImage: "sparkles")
                            .font(.caption.weight(.semibold))
                            .padding(.horizontal, 12)
                            .padding(.vertical, 6)
                            .background(palette.elevated, in: Capsule())
                            .foregroundStyle(palette.textPrimary)
                    }
                }
            }
        }
        .padding(14)
        .containerBackground(palette.background, for: .widget)
        .widgetURL(URL(string: "aipa://home"))
    }
}
