import Foundation

struct WatchCapabilitiesFeatures: Decodable, Equatable {
    let voice: Bool
    let trackers: Bool
    let enterpriseSafe: Bool

    enum CodingKeys: String, CodingKey {
        case voice
        case trackers
        case enterpriseSafe = "enterprise_safe"
    }
}

struct WatchCapabilitiesResponse: Decodable, Equatable {
    let profile: String
    let agentProvider: String
    let trackerProvider: String
    let agentConnected: Bool
    let features: WatchCapabilitiesFeatures

    enum CodingKeys: String, CodingKey {
        case profile
        case agentProvider = "agent_provider"
        case trackerProvider = "tracker_provider"
        case agentConnected = "agent_connected"
        case features
    }
}

struct WatchAgentSession: Identifiable, Decodable, Equatable {
    let id: String
    let title: String
    let workspace: String
    let status: String
    let provider: String
    let pendingInteractions: [WatchPendingInteractionItem]
    let updatedAt: String
    let readOnly: Bool?

    enum CodingKeys: String, CodingKey {
        case id
        case title
        case workspace
        case status
        case provider
        case pendingInteractions = "pending_interactions"
        case updatedAt = "updated_at"
        case readOnly = "read_only"
    }

    var isRunning: Bool { status.lowercased() == "running" }
    var isWaiting: Bool { status.lowercased() == "waiting" || !pendingInteractions.isEmpty }
    var isError: Bool { status.lowercased() == "error" }
    var isReadOnly: Bool { readOnly ?? false }
}

struct WatchSessionsEnvelope: Decodable {
    let sessions: [WatchAgentSession]
}

struct WatchTranscriptMessage: Identifiable, Decodable, Equatable {
    let id: String
    let role: String
    let content: String
    let timestamp: String

    var isUser: Bool {
        role.lowercased() == "user"
    }
}

struct WatchTranscriptPayload: Decodable {
    let sessionId: String
    let messages: [WatchTranscriptMessage]

    enum CodingKeys: String, CodingKey {
        case sessionId = "session_id"
        case messages
    }
}

struct WatchTrackerItem: Identifiable, Decodable, Equatable {
    let id: String
    let key: String
    let summary: String
    let status: String
    let priority: String
    let description: String?
    let url: String?
    let provider: String
}

struct WatchTrackersResponse: Decodable {
    let provider: String
    let items: [WatchTrackerItem]
}

struct WatchDispatchResult: Decodable {
    let itemId: String
    let session: WatchAgentSession
    let reply: String?

    enum CodingKeys: String, CodingKey {
        case itemId = "item_id"
        case session
        case reply
    }
}
