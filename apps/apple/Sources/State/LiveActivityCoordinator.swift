import AipaCore
import Foundation
#if canImport(WidgetKit)
import WidgetKit
#endif
#if canImport(ActivityKit) && os(iOS)
import ActivityKit
#endif

@MainActor
public final class LiveActivityCoordinator {
    public static let shared = LiveActivityCoordinator()

    #if canImport(ActivityKit) && os(iOS)
    private var activeActivityId: String?
    private var activeAssistantName: String?
    private var activeProfileLabel: String?
    #endif

    public init() {}

    public func syncState(
        assistantName: String,
        profileLabel: String,
        themeId: AipaThemeId,
        runningCount: Int,
        waitingCount: Int,
        isRecording: Bool,
        recordingStartedAt: Date?
    ) {
        let mode: String
        let statusText: String
        let timerStart: Date?

        if isRecording {
            mode = "recording"
            statusText = "Escuchando"
            timerStart = recordingStartedAt ?? Date()
        } else if waitingCount > 0 {
            mode = "waiting"
            statusText = "\(waitingCount) aprobacion(es)"
            timerStart = nil
        } else if runningCount > 0 {
            mode = "working"
            statusText = "\(runningCount) activo(s)"
            timerStart = Date()
        } else {
            mode = "idle"
            statusText = "Listo"
            timerStart = nil
        }

        let snapshot = AipaWidgetSnapshot(
            assistantName: assistantName,
            profileLabel: profileLabel,
            themeId: themeId.rawValue,
            runningCount: runningCount,
            waitingCount: waitingCount,
            isRecording: isRecording,
            statusText: statusText
        )
        AipaWidgetSnapshot.save(snapshot)
        #if canImport(WidgetKit)
        WidgetCenter.shared.reloadTimelines(ofKind: "AipaStatusWidget")
        #endif

        #if canImport(ActivityKit) && os(iOS)
        guard ActivityAuthorizationInfo().areActivitiesEnabled else { return }

        if mode == "idle" {
            endAll()
            return
        }

        let state = AipaActivityAttributes.ContentState(
            statusText: statusText,
            mode: mode,
            runningCount: runningCount,
            waitingCount: waitingCount,
            themeId: themeId.rawValue,
            startedAt: timerStart
        )

        if let existingId = activeActivityId,
           activeAssistantName == assistantName,
           activeProfileLabel == profileLabel {
            let content = ActivityContent(state: state, staleDate: nil)
            Task {
                for activity in Activity<AipaActivityAttributes>.activities where activity.id == existingId {
                    await activity.update(content)
                }
            }
            return
        }

        endAll()
        let attrs = AipaActivityAttributes(assistantName: assistantName, profileLabel: profileLabel)
        let content = ActivityContent(state: state, staleDate: nil)
        do {
            let created = try Activity.request(
                attributes: attrs,
                content: content,
                pushType: nil
            )
            activeActivityId = created.id
            activeAssistantName = assistantName
            activeProfileLabel = profileLabel
        } catch {
            activeActivityId = nil
        }
        #endif
    }

    public func endAll() {
        #if canImport(ActivityKit) && os(iOS)
        activeActivityId = nil
        activeAssistantName = nil
        activeProfileLabel = nil
        Task {
            for activity in Activity<AipaActivityAttributes>.activities {
                await activity.end(nil, dismissalPolicy: .immediate)
            }
        }
        #endif
    }
}
