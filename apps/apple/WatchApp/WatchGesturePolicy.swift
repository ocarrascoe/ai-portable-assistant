import Foundation

func watchAllowsGestureApproval(
    riskLevel: String,
    safeReadOnlyMode: Bool,
    hasCredentials: Bool,
    busy: Bool
) -> Bool {
    guard hasCredentials, !safeReadOnlyMode, !busy else { return false }
    let normalized = riskLevel.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    return normalized != "high" && normalized != "critical"
}
