import Foundation

public struct UnreadSessionTracker: Sendable, Equatable, Codable {
    public private(set) var unreadIds: Set<String>

    public init(unreadIds: Set<String> = []) {
        self.unreadIds = unreadIds
    }

    public var count: Int { unreadIds.count }

    public var isEmpty: Bool { unreadIds.isEmpty }

    public func isUnread(_ sessionId: String) -> Bool {
        unreadIds.contains(sessionId)
    }

    /// Marks a session unread unless the user is currently viewing that exact session.
    @discardableResult
    public mutating func markUnread(_ sessionId: String, currentlyOpenSessionId: String?) -> Bool {
        let trimmed = sessionId.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, currentlyOpenSessionId != trimmed else { return false }
        return unreadIds.insert(trimmed).inserted
    }

    /// Clears the unread flag only when the user opens that specific session.
    @discardableResult
    public mutating func markRead(_ sessionId: String) -> Bool {
        unreadIds.remove(sessionId) != nil
    }

    /// Removes IDs that no longer belong to visible primary sessions (e.g. archived, deleted, or subagent).
    @discardableResult
    public mutating func prune(keeping validIds: Set<String>) -> Bool {
        let next = unreadIds.intersection(validIds)
        guard next != unreadIds else { return false }
        unreadIds = next
        return true
    }

    public mutating func clearAll() {
        unreadIds.removeAll()
    }
}
