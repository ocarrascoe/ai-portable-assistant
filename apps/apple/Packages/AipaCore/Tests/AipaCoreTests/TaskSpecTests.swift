import AipaCore
import Foundation
import Testing

struct TaskSpecTests {
    @Test func decodesLegacyTrackerItemWithoutSpecCounts() throws {
        let json = """
        {
          "id": "APP-10",
          "key": "APP-10",
          "summary": "Legacy task",
          "status": "Todo",
          "priority": "P1 - High",
          "provider": "local_markdown"
        }
        """
        let item = try JSONDecoder().decode(TrackerItem.self, from: Data(json.utf8))
        #expect(item.id == "APP-10")
        #expect(item.hasNotes == false)
        #expect(item.linkCount == 0)
        #expect(item.attachmentCount == 0)
    }

    @Test func decodesTrackerItemWithSpecCounts() throws {
        let json = """
        {
          "id": "WEB-19",
          "key": "WEB-19",
          "summary": "Rich task",
          "status": "Todo",
          "priority": "P0 - Critical",
          "provider": "local_markdown",
          "has_notes": true,
          "link_count": 2,
          "attachment_count": 3
        }
        """
        let item = try JSONDecoder().decode(TrackerItem.self, from: Data(json.utf8))
        #expect(item.hasNotes == true)
        #expect(item.linkCount == 2)
        #expect(item.attachmentCount == 3)
    }

    @Test func formatsTaskSpecForAgentPrompt() throws {
        let json = """
        {
          "notes": "Update dashboard spacing and empty state copy.",
          "links": [
            { "id": "lnk-1", "url": "https://example.com/spec", "label": "Ref" }
          ],
          "attachments": [
            {
              "id": "att-1",
              "filename": "1700000-mockup.png",
              "mime_type": "image/png",
              "size_bytes": 1024,
              "created_at": "2027-01-01T00:00:00Z",
              "file_path": "/tmp/task_specs/WEB-19/files/1700000-mockup.png"
            }
          ]
        }
        """
        let spec = try JSONDecoder().decode(TaskSpec.self, from: Data(json.utf8))
        #expect(spec.attachments.first?.displayName == "mockup.png")
        let ctx = spec.formatContextForPrompt()
        #expect(ctx.contains("Update dashboard spacing"))
        #expect(ctx.contains("https://example.com/spec"))
        #expect(ctx.contains("1700000-mockup.png"))
    }
}
