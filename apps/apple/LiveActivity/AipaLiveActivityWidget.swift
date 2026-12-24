import ActivityKit
import AipaCore
import SwiftUI
import WidgetKit

struct AipaLiveActivityWidget: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: AipaActivityAttributes.self) { context in
            let palette = resolvePalette(context.state.themeId)
            let accent = modeColor(context.state.mode, palette: palette)
            HStack(spacing: 12) {
                Circle()
                    .fill(accent)
                    .frame(width: 12, height: 12)
                VStack(alignment: .leading, spacing: 2) {
                    Text(context.attributes.assistantName)
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(palette.textPrimary)
                    Text("\(context.attributes.profileLabel) · \(context.state.statusText)")
                        .font(.caption)
                        .foregroundStyle(palette.textSecondary)
                }
                Spacer()
                if let startedAt = context.state.startedAt {
                    Text(startedAt, style: .timer)
                        .font(.subheadline.monospacedDigit().weight(.semibold))
                        .foregroundStyle(accent)
                } else {
                    Image(systemName: modeIcon(context.state.mode))
                        .font(.title3)
                        .foregroundStyle(accent)
                }
            }
            .padding(14)
            .activityBackgroundTint(palette.background)
            .activitySystemActionForegroundColor(palette.textPrimary)
            .widgetURL(URL(string: "aipa://home"))
        } dynamicIsland: { context in
            let palette = resolvePalette(context.state.themeId)
            let accent = modeColor(context.state.mode, palette: palette)
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    HStack(spacing: 6) {
                        Image(systemName: modeIcon(context.state.mode))
                            .foregroundStyle(accent)
                        Text(context.attributes.profileLabel)
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(palette.textSecondary)
                    }
                }
                DynamicIslandExpandedRegion(.trailing) {
                    if let startedAt = context.state.startedAt {
                        Text(startedAt, style: .timer)
                            .font(.caption.monospacedDigit().weight(.semibold))
                            .foregroundStyle(accent)
                    }
                }
                DynamicIslandExpandedRegion(.center) {
                    Text(context.attributes.assistantName)
                        .font(.headline)
                        .foregroundStyle(palette.textPrimary)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    HStack {
                        Text(context.state.statusText)
                            .font(.footnote.weight(.medium))
                            .foregroundStyle(accent)
                        Spacer()
                        Link(destination: URL(string: "aipa://home")!) {
                            Text("Abrir")
                                .font(.caption.weight(.semibold))
                                .padding(.horizontal, 12)
                                .padding(.vertical, 5)
                                .background(accent.opacity(0.22), in: Capsule())
                                .foregroundStyle(accent)
                        }
                    }
                    .padding(.top, 4)
                }
            } compactLeading: {
                Image(systemName: modeIcon(context.state.mode))
                    .foregroundStyle(accent)
            } compactTrailing: {
                if let startedAt = context.state.startedAt {
                    Text(startedAt, style: .timer)
                        .font(.caption2.monospacedDigit().weight(.semibold))
                        .foregroundStyle(accent)
                        .frame(maxWidth: 42)
                } else {
                    Text(max(context.state.waitingCount, context.state.runningCount), format: .number)
                        .font(.caption2.weight(.bold))
                        .foregroundStyle(accent)
                }
            } minimal: {
                Image(systemName: modeIcon(context.state.mode))
                    .foregroundStyle(accent)
            }
            .keylineTint(accent)
        }
    }

    private func resolvePalette(_ rawId: String) -> AipaPalette {
        AipaPalette.resolve(AipaThemeId(rawValue: rawId) ?? .bosque)
    }

    private func modeColor(_ mode: String, palette: AipaPalette) -> Color {
        switch mode {
        case "recording": return palette.listening
        case "waiting": return palette.waiting
        case "working": return palette.working
        default: return palette.speaking
        }
    }

    private func modeIcon(_ mode: String) -> String {
        switch mode {
        case "recording": return "mic.fill"
        case "waiting": return "shield.lefthalf.filled"
        case "working": return "sparkles"
        default: return "checkmark.circle.fill"
        }
    }
}
