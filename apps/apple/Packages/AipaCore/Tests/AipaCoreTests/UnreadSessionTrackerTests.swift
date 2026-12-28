import AipaCore
import Foundation
import XCTest

final class UnreadSessionTrackerTests: XCTestCase {
    func testMarksUnreadOnlyWhenSessionIsNotOpen() {
        var tracker = UnreadSessionTracker()

        XCTAssertTrue(tracker.markUnread("chat-a", currentlyOpenSessionId: nil))
        XCTAssertTrue(tracker.isUnread("chat-a"))
        XCTAssertEqual(tracker.count, 1)

        // Already open chat should never become unread
        XCTAssertFalse(tracker.markUnread("chat-b", currentlyOpenSessionId: "chat-b"))
        XCTAssertFalse(tracker.isUnread("chat-b"))
        XCTAssertEqual(tracker.count, 1)
    }

    func testOpeningOneChatDoesNotClearOthers() {
        var tracker = UnreadSessionTracker()
        tracker.markUnread("chat-a", currentlyOpenSessionId: nil)
        tracker.markUnread("chat-b", currentlyOpenSessionId: nil)
        XCTAssertEqual(tracker.count, 2)

        XCTAssertTrue(tracker.markRead("chat-a"))
        XCTAssertFalse(tracker.isUnread("chat-a"))
        XCTAssertTrue(tracker.isUnread("chat-b"))
        XCTAssertEqual(tracker.count, 1)

        // Idempotent second read
        XCTAssertFalse(tracker.markRead("chat-a"))
        XCTAssertEqual(tracker.count, 1)

        XCTAssertTrue(tracker.markRead("chat-b"))
        XCTAssertTrue(tracker.isEmpty)
    }

    func testPersistsAcrossCodableRoundTrip() throws {
        var tracker = UnreadSessionTracker()
        tracker.markUnread("chat-dc", currentlyOpenSessionId: "chat-kb")
        tracker.markUnread("chat-nj", currentlyOpenSessionId: "chat-kb")

        let data = try JSONEncoder().encode(tracker)
        let restored = try JSONDecoder().decode(UnreadSessionTracker.self, from: data)

        XCTAssertEqual(restored, tracker)
        XCTAssertTrue(restored.isUnread("chat-dc"))
        XCTAssertTrue(restored.isUnread("chat-nj"))
        XCTAssertFalse(restored.isUnread("chat-kb"))
    }

    func testPrunesDeletedOrArchivedSessions() {
        var tracker = UnreadSessionTracker()
        tracker.markUnread("visible-1", currentlyOpenSessionId: nil)
        tracker.markUnread("archived-2", currentlyOpenSessionId: nil)
        tracker.markUnread("deleted-3", currentlyOpenSessionId: nil)
        tracker.markUnread("test", currentlyOpenSessionId: nil)

        XCTAssertTrue(tracker.prune(keeping: ["visible-1"]))
        XCTAssertEqual(tracker.count, 1)
        XCTAssertTrue(tracker.isUnread("visible-1"))
        XCTAssertFalse(tracker.isUnread("archived-2"))
        XCTAssertFalse(tracker.isUnread("deleted-3"))
        XCTAssertFalse(tracker.isUnread("test"))
        // Idempotent second prune
        XCTAssertFalse(tracker.prune(keeping: ["visible-1"]))
    }
}
