import Foundation

public enum SecurityProfile: String, Codable, Sendable, Equatable, CaseIterable {
    case enterpriseSafe = "enterprise_safe"
    case personal

    public var displayLabel: String {
        switch self {
        case .enterpriseSafe: return "Empresa"
        case .personal: return "Personal"
        }
    }

    public var shortLabel: String {
        switch self {
        case .enterpriseSafe: return "Empresa"
        case .personal: return "Personal"
        }
    }

    public var isEnterpriseSafe: Bool { self == .enterpriseSafe }
}

public enum AgentProviderId: String, Codable, Sendable, Equatable, CaseIterable, Identifiable {
    case copilot
    case antigravity
    case claude
    case codex
    case custom

    public var id: String { rawValue }

    public var title: String {
        switch self {
        case .copilot: return "GitHub Copilot"
        case .antigravity: return "Antigravity"
        case .claude: return "Claude Code"
        case .codex: return "OpenAI Codex"
        case .custom: return "CLI propio"
        }
    }

    public var setupCommand: String {
        "aipa-broker setup --agent \(rawValue)"
    }
}

public struct CapabilitiesFeatures: Codable, Sendable, Equatable {
    public let voice: Bool
    public let trackers: Bool
    public let enterpriseSafe: Bool
    public let approvalSigningRequired: Bool

    enum CodingKeys: String, CodingKey {
        case voice
        case trackers
        case enterpriseSafe = "enterprise_safe"
        case approvalSigningRequired = "approval_signing_required"
    }

    public init(
        voice: Bool = true,
        trackers: Bool = false,
        enterpriseSafe: Bool = false,
        approvalSigningRequired: Bool = false
    ) {
        self.voice = voice
        self.trackers = trackers
        self.enterpriseSafe = enterpriseSafe
        self.approvalSigningRequired = approvalSigningRequired
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        voice = try c.decodeIfPresent(Bool.self, forKey: .voice) ?? true
        trackers = try c.decodeIfPresent(Bool.self, forKey: .trackers) ?? false
        enterpriseSafe = try c.decodeIfPresent(Bool.self, forKey: .enterpriseSafe) ?? false
        approvalSigningRequired = try c.decodeIfPresent(Bool.self, forKey: .approvalSigningRequired) ?? false
    }
}

public struct AgentStatus: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let connected: Bool
    public let isDefault: Bool

    enum CodingKeys: String, CodingKey {
        case id
        case connected
        case isDefault = "default"
    }

    public init(id: String, connected: Bool, isDefault: Bool) {
        self.id = id
        self.connected = connected
        self.isDefault = isDefault
    }
}

public struct CapabilitiesResponse: Codable, Sendable, Equatable {
    public let profile: SecurityProfile
    public let agentProvider: String
    public let trackerProvider: String
    public let agentConnected: Bool
    public let features: CapabilitiesFeatures
    public let extensions: [String]
    public let agents: [AgentStatus]

    enum CodingKeys: String, CodingKey {
        case profile
        case agentProvider = "agent_provider"
        case trackerProvider = "tracker_provider"
        case agentConnected = "agent_connected"
        case features
        case extensions
        case agents
    }

    public init(
        profile: SecurityProfile,
        agentProvider: String,
        trackerProvider: String,
        agentConnected: Bool,
        features: CapabilitiesFeatures,
        extensions: [String] = [],
        agents: [AgentStatus] = []
    ) {
        self.profile = profile
        self.agentProvider = agentProvider
        self.trackerProvider = trackerProvider
        self.agentConnected = agentConnected
        self.features = features
        self.extensions = extensions
        self.agents = agents
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        profile = try c.decode(SecurityProfile.self, forKey: .profile)
        agentProvider = try c.decode(String.self, forKey: .agentProvider)
        trackerProvider = try c.decode(String.self, forKey: .trackerProvider)
        agentConnected = try c.decode(Bool.self, forKey: .agentConnected)
        features = try c.decode(CapabilitiesFeatures.self, forKey: .features)
        extensions = try c.decodeIfPresent([String].self, forKey: .extensions) ?? []
        agents = try c.decodeIfPresent([AgentStatus].self, forKey: .agents) ?? []
    }
}

public struct PendingQuestion: Codable, Sendable, Equatable, Hashable {
    public let question: String
    public let options: [String]
    public let isMultiSelect: Bool

    enum CodingKeys: String, CodingKey {
        case question, options
        case isMultiSelect = "is_multi_select"
    }

    public init(question: String, options: [String] = [], isMultiSelect: Bool = false) {
        self.question = question
        self.options = options
        self.isMultiSelect = isMultiSelect
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        question = try c.decode(String.self, forKey: .question)
        options = try c.decodeIfPresent([String].self, forKey: .options) ?? []
        isMultiSelect = try c.decodeIfPresent(Bool.self, forKey: .isMultiSelect) ?? false
    }
}

public struct QuestionResponseItem: Codable, Sendable, Equatable {
    public let question: String
    public let selected_options: [String]?
    public let write_in: String?

    public init(question: String, selectedOptions: [String]? = nil, writeIn: String? = nil) {
        self.question = question
        self.selected_options = selectedOptions
        self.write_in = writeIn
    }
}

public struct PendingInteraction: Codable, Sendable, Equatable, Hashable, Identifiable {
    public let id: String
    public let kind: String
    public let title: String
    public let description: String?
    public let command: String?
    public let filePath: String?
    public let preview: String?
    public let truncated: Bool
    public let actionSha256: String?
    public let challengeNonce: String?
    public let challengeExpiresAt: String?
    public let options: [String]
    public let questions: [PendingQuestion]

    enum CodingKeys: String, CodingKey {
        case id, kind, title, description, command, preview, truncated, options, questions
        case filePath = "file_path"
        case actionSha256 = "action_sha256"
        case challengeNonce = "challenge_nonce"
        case challengeExpiresAt = "challenge_expires_at"
    }

    public init(
        id: String,
        kind: String,
        title: String,
        description: String? = nil,
        command: String? = nil,
        filePath: String? = nil,
        preview: String? = nil,
        truncated: Bool = false,
        actionSha256: String? = nil,
        challengeNonce: String? = nil,
        challengeExpiresAt: String? = nil,
        options: [String] = [],
        questions: [PendingQuestion] = []
    ) {
        self.id = id
        self.kind = kind
        self.title = title
        self.description = description
        self.command = command
        self.filePath = filePath
        self.preview = preview
        self.truncated = truncated
        self.actionSha256 = actionSha256
        self.challengeNonce = challengeNonce
        self.challengeExpiresAt = challengeExpiresAt
        self.options = options
        self.questions = questions
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        kind = try c.decode(String.self, forKey: .kind)
        title = try c.decode(String.self, forKey: .title)
        description = try c.decodeIfPresent(String.self, forKey: .description)
        command = try c.decodeIfPresent(String.self, forKey: .command)
        filePath = try c.decodeIfPresent(String.self, forKey: .filePath)
        preview = try c.decodeIfPresent(String.self, forKey: .preview)
        truncated = try c.decodeIfPresent(Bool.self, forKey: .truncated) ?? false
        actionSha256 = try c.decodeIfPresent(String.self, forKey: .actionSha256)
        challengeNonce = try c.decodeIfPresent(String.self, forKey: .challengeNonce)
        challengeExpiresAt = try c.decodeIfPresent(String.self, forKey: .challengeExpiresAt)
        options = try c.decodeIfPresent([String].self, forKey: .options) ?? []
        questions = try c.decodeIfPresent([PendingQuestion].self, forKey: .questions) ?? []
    }
}

public struct AgentSession: Codable, Sendable, Equatable, Hashable, Identifiable {
    public let id: String
    public let title: String
    public let workspace: String
    public let status: String
    public let provider: String
    public let pendingInteractions: [PendingInteraction]
    public let updatedAt: String
    public let isSubagent: Bool
    public let parentSessionId: String?
    public let stepCount: Int
    public let model: String?
    public let preview: String?
    public let pinned: Bool
    public let archived: Bool
    public let readOnly: Bool
    public let automationName: String?

    enum CodingKeys: String, CodingKey {
        case id, title, workspace, status, provider, model, preview, pinned, archived
        case pendingInteractions = "pending_interactions"
        case updatedAt = "updated_at"
        case isSubagent = "is_subagent"
        case parentSessionId = "parent_session_id"
        case stepCount = "step_count"
        case readOnly = "read_only"
        case automationName = "automation_name"
    }

    public var isAutomation: Bool {
        guard let name = automationName?.trimmingCharacters(in: .whitespacesAndNewlines) else {
            return false
        }
        return !name.isEmpty
    }

    public var isRunning: Bool { status.lowercased() == "running" }
    /// VS Code Agent Host chats: the model, pin and archive state are managed there.
    public var hostManaged: Bool { id.hasPrefix("ahp.") }
    public var canAnnotate: Bool { !readOnly && !hostManaged }
    public var isWaiting: Bool { status.lowercased() == "waiting" || !pendingInteractions.isEmpty }
    public var isError: Bool { status.lowercased() == "error" }
    public var workspaceName: String {
        URL(fileURLWithPath: workspace).lastPathComponent
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        title = try c.decode(String.self, forKey: .title)
        workspace = try c.decode(String.self, forKey: .workspace)
        status = try c.decode(String.self, forKey: .status)
        provider = try c.decodeIfPresent(String.self, forKey: .provider) ?? "agent"
        pendingInteractions = try c.decodeIfPresent([PendingInteraction].self, forKey: .pendingInteractions) ?? []
        updatedAt = try c.decodeIfPresent(String.self, forKey: .updatedAt) ?? ""
        isSubagent = try c.decodeIfPresent(Bool.self, forKey: .isSubagent) ?? false
        parentSessionId = try c.decodeIfPresent(String.self, forKey: .parentSessionId)
        stepCount = try c.decodeIfPresent(Int.self, forKey: .stepCount) ?? 0
        model = try c.decodeIfPresent(String.self, forKey: .model)
        preview = try c.decodeIfPresent(String.self, forKey: .preview)
        pinned = try c.decodeIfPresent(Bool.self, forKey: .pinned) ?? false
        archived = try c.decodeIfPresent(Bool.self, forKey: .archived) ?? false
        readOnly = try c.decodeIfPresent(Bool.self, forKey: .readOnly) ?? false
        automationName = try c.decodeIfPresent(String.self, forKey: .automationName)
    }
}

public struct SessionsEnvelope: Codable, Sendable, Equatable {
    public let sessions: [AgentSession]
}

public struct WorkspaceEntry: Codable, Sendable, Equatable, Identifiable {
    public let name: String
    public let path: String
    public var id: String { path }

    public init(name: String, path: String) {
        self.name = name
        self.path = path
    }
}

public struct WorkspacesEnvelope: Codable, Sendable, Equatable {
    public let workspaces: [WorkspaceEntry]
}

public struct TranscriptMessage: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let role: String
    public let content: String
    public let timestamp: String

    public var isUser: Bool { role.lowercased() == "user" }

    public init(id: String, role: String, content: String, timestamp: String = "") {
        self.id = id
        self.role = role
        self.content = content
        self.timestamp = timestamp
    }
}

public struct TranscriptResponse: Codable, Sendable, Equatable {
    public let sessionId: String
    public let messages: [TranscriptMessage]
    public let totalCount: Int
    public let hasMore: Bool
    public let isLiveRunning: Bool
    public let currentAction: String?

    enum CodingKeys: String, CodingKey {
        case sessionId = "session_id"
        case messages
        case totalCount = "total_count"
        case hasMore = "has_more"
        case isLiveRunning = "is_live_running"
        case currentAction = "current_action"
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        sessionId = try c.decode(String.self, forKey: .sessionId)
        messages = try c.decodeIfPresent([TranscriptMessage].self, forKey: .messages) ?? []
        totalCount = try c.decodeIfPresent(Int.self, forKey: .totalCount) ?? messages.count
        hasMore = try c.decodeIfPresent(Bool.self, forKey: .hasMore) ?? false
        isLiveRunning = try c.decodeIfPresent(Bool.self, forKey: .isLiveRunning) ?? false
        currentAction = try c.decodeIfPresent(String.self, forKey: .currentAction)
    }
}

public struct TrackerItem: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let key: String
    public let summary: String
    public let status: String
    public let priority: String
    public let description: String?
    public let url: String?
    public let provider: String
    public let hasNotes: Bool
    public let linkCount: Int
    public let attachmentCount: Int

    enum CodingKeys: String, CodingKey {
        case id, key, summary, status, priority, description, url, provider
        case hasNotes = "has_notes"
        case linkCount = "link_count"
        case attachmentCount = "attachment_count"
    }

    public init(
        id: String,
        key: String,
        summary: String,
        status: String,
        priority: String,
        description: String? = nil,
        url: String? = nil,
        provider: String,
        hasNotes: Bool = false,
        linkCount: Int = 0,
        attachmentCount: Int = 0
    ) {
        self.id = id
        self.key = key
        self.summary = summary
        self.status = status
        self.priority = priority
        self.description = description
        self.url = url
        self.provider = provider
        self.hasNotes = hasNotes
        self.linkCount = linkCount
        self.attachmentCount = attachmentCount
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        key = try c.decode(String.self, forKey: .key)
        summary = try c.decode(String.self, forKey: .summary)
        status = try c.decode(String.self, forKey: .status)
        priority = try c.decode(String.self, forKey: .priority)
        description = try c.decodeIfPresent(String.self, forKey: .description)
        url = try c.decodeIfPresent(String.self, forKey: .url)
        provider = try c.decode(String.self, forKey: .provider)
        hasNotes = try c.decodeIfPresent(Bool.self, forKey: .hasNotes) ?? false
        linkCount = try c.decodeIfPresent(Int.self, forKey: .linkCount) ?? 0
        attachmentCount = try c.decodeIfPresent(Int.self, forKey: .attachmentCount) ?? 0
    }

    public var projectGroup: String {
        let prefix = key.split(separator: "-").first.map(String.init)?.trimmingCharacters(in: .whitespaces)
        return (prefix?.isEmpty == false) ? prefix! : "General"
    }

    public enum StatusBucket: Sendable, Equatable {
        case pending
        case inProgress
        case done
    }

    public var bucket: StatusBucket {
        let low = status.lowercased()
        if low.contains("done") || low.contains("hech") || low.contains("complet") || low.contains("closed") || low.contains("descart") {
            return .done
        }
        if low.contains("progress") || low.contains("progres") || low.contains("curso") || low.contains("doing") {
            return .inProgress
        }
        return .pending
    }
}

public struct TaskLink: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public var url: String
    public var label: String

    public init(id: String = "lnk-\(UUID().uuidString)", url: String, label: String = "") {
        self.id = id
        self.url = url
        self.label = label
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decodeIfPresent(String.self, forKey: .id) ?? "lnk-\(UUID().uuidString)"
        url = try c.decode(String.self, forKey: .url)
        label = try c.decodeIfPresent(String.self, forKey: .label) ?? ""
    }
}

public struct TaskAttachment: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let filename: String
    public let mimeType: String
    public let sizeBytes: Int
    public let createdAt: String
    public let filePath: String

    enum CodingKeys: String, CodingKey {
        case id, filename
        case mimeType = "mime_type"
        case sizeBytes = "size_bytes"
        case createdAt = "created_at"
        case filePath = "file_path"
    }

    public init(
        id: String,
        filename: String,
        mimeType: String,
        sizeBytes: Int,
        createdAt: String,
        filePath: String = ""
    ) {
        self.id = id
        self.filename = filename
        self.mimeType = mimeType
        self.sizeBytes = sizeBytes
        self.createdAt = createdAt
        self.filePath = filePath
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        filename = try c.decode(String.self, forKey: .filename)
        mimeType = try c.decodeIfPresent(String.self, forKey: .mimeType) ?? "application/octet-stream"
        sizeBytes = try c.decodeIfPresent(Int.self, forKey: .sizeBytes) ?? 0
        createdAt = try c.decodeIfPresent(String.self, forKey: .createdAt) ?? ""
        filePath = try c.decodeIfPresent(String.self, forKey: .filePath) ?? ""
    }

    public var isImage: Bool {
        mimeType.lowercased().hasPrefix("image/")
    }

    public var isVideo: Bool {
        mimeType.lowercased().hasPrefix("video/")
    }

    /// Strips the leading numeric timestamp prefix added by the broker for display.
    public var displayName: String {
        if let dash = filename.firstIndex(of: "-"),
           filename[..<dash].allSatisfy(\.isNumber),
           filename.index(after: dash) < filename.endIndex {
            return String(filename[filename.index(after: dash)...])
        }
        return filename
    }
}

public struct TaskSpec: Codable, Sendable, Equatable {
    public var notes: String
    public var links: [TaskLink]
    public var attachments: [TaskAttachment]
    public var updatedAt: String

    enum CodingKeys: String, CodingKey {
        case notes, links, attachments
        case updatedAt = "updated_at"
    }

    public init(
        notes: String = "",
        links: [TaskLink] = [],
        attachments: [TaskAttachment] = [],
        updatedAt: String = ""
    ) {
        self.notes = notes
        self.links = links
        self.attachments = attachments
        self.updatedAt = updatedAt
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        notes = try c.decodeIfPresent(String.self, forKey: .notes) ?? ""
        links = try c.decodeIfPresent([TaskLink].self, forKey: .links) ?? []
        attachments = try c.decodeIfPresent([TaskAttachment].self, forKey: .attachments) ?? []
        updatedAt = try c.decodeIfPresent(String.self, forKey: .updatedAt) ?? ""
    }

    public var isEmpty: Bool {
        notes.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            && links.isEmpty
            && attachments.isEmpty
    }

    public func formatContextForPrompt() -> String {
        var sections: [String] = []
        let cleanNotes = notes.trimmingCharacters(in: .whitespacesAndNewlines)
        if !cleanNotes.isEmpty {
            sections.append("Detailed prompt / notes:\n\(cleanNotes)")
        }
        if !links.isEmpty {
            var lines = ["Reference links:"]
            for link in links {
                let lbl = link.label.trimmingCharacters(in: .whitespacesAndNewlines)
                lines.append(lbl.isEmpty ? "- \(link.url)" : "- \(lbl): \(link.url)")
            }
            sections.append(lines.joined(separator: "\n"))
        }
        if !attachments.isEmpty {
            var lines = ["Attached files (local paths for inspection):"]
            for att in attachments {
                lines.append("- \(att.filename) (\(att.mimeType)): \(att.filePath)")
            }
            sections.append(lines.joined(separator: "\n"))
        }
        return sections.joined(separator: "\n\n")
    }
}

public struct CreateTrackerItemRequest: Encodable, Sendable, Equatable {
    public let projectPrefix: String
    public let summary: String
    public let priority: String?
    public let phase: String?
    public let criteria: String?
    public let notes: String?
    public let links: [TaskLink]

    enum CodingKeys: String, CodingKey {
        case projectPrefix = "project_prefix"
        case summary, priority, phase, criteria, notes, links
    }

    public init(
        projectPrefix: String,
        summary: String,
        priority: String? = nil,
        phase: String? = nil,
        criteria: String? = nil,
        notes: String? = nil,
        links: [TaskLink] = []
    ) {
        self.projectPrefix = projectPrefix
        self.summary = summary
        self.priority = priority
        self.phase = phase
        self.criteria = criteria
        self.notes = notes
        self.links = links
    }
}

public struct TrackerItemsResponse: Codable, Sendable, Equatable {
    public let provider: String
    public let items: [TrackerItem]
}

public struct TransitionResponse: Codable, Sendable, Equatable {
    public let item: TrackerItem
}

public struct SavedAttachment: Codable, Sendable, Equatable {
    public let filename: String
    public let path: String
    public let url: String
    public let sizeBytes: Int
    public let kind: String

    enum CodingKeys: String, CodingKey {
        case filename, path, url, kind
        case sizeBytes = "size_bytes"
    }
}

public struct ApprovalProof: Codable, Sendable, Equatable {
    public let deviceId: String
    public let nonce: String
    public let signature: String

    enum CodingKeys: String, CodingKey {
        case deviceId = "device_id"
        case nonce
        case signature
    }

    public init(deviceId: String, nonce: String, signature: String) {
        self.deviceId = deviceId
        self.nonce = nonce
        self.signature = signature
    }
}

public struct OnboardingPairRequest: Codable, Sendable, Equatable {
    public let deviceId: String?
    public let deviceName: String?
    public let devicePublicKey: String?
    public let pairingCode: String?

    enum CodingKeys: String, CodingKey {
        case deviceId = "device_id"
        case deviceName = "device_name"
        case devicePublicKey = "device_public_key"
        case pairingCode = "pairing_code"
    }

    public init(deviceId: String?, deviceName: String?, devicePublicKey: String?, pairingCode: String?) {
        self.deviceId = deviceId
        self.deviceName = deviceName
        self.devicePublicKey = devicePublicKey
        self.pairingCode = pairingCode
    }
}

public struct OnboardingPairResponse: Codable, Sendable, Equatable {
    public let paired: Bool
    public let deviceId: String
    public let deviceKeyRegistered: Bool
    public let profile: SecurityProfile
    public let agentProvider: String
    public let trackerProvider: String
    public let agentConnected: Bool
    public let features: CapabilitiesFeatures
    public let pairedAt: String

    enum CodingKeys: String, CodingKey {
        case paired, profile, features
        case deviceId = "device_id"
        case deviceKeyRegistered = "device_key_registered"
        case agentProvider = "agent_provider"
        case trackerProvider = "tracker_provider"
        case agentConnected = "agent_connected"
        case pairedAt = "paired_at"
    }
}

public struct NotificationHistoryEntry: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let conversationId: String
    public let title: String
    public let workspace: String
    public let kind: String
    public let summary: String
    public let createdAt: String
    public var read: Bool

    enum CodingKeys: String, CodingKey {
        case id, title, workspace, kind, summary, read
        case conversationId = "conversation_id"
        case createdAt = "created_at"
    }
}

public struct NotificationHistoryResponse: Codable, Sendable, Equatable {
    public let items: [NotificationHistoryEntry]
    public let unreadCount: Int

    enum CodingKeys: String, CodingKey {
        case items
        case unreadCount = "unread_count"
    }
}

public struct NotificationStatusResponse: Codable, Sendable, Equatable {
    public let tokenCount: Int
    public let ntfyConfigured: Bool
    public let lastError: String?
    public let lastOkAt: String?

    enum CodingKeys: String, CodingKey {
        case tokenCount = "token_count"
        case ntfyConfigured = "ntfy_configured"
        case lastError = "last_error"
        case lastOkAt = "last_ok_at"
    }
}

public struct TestPushResponse: Codable, Sendable, Equatable {
    public let status: String
    public let recipients: Int
    public let ntfySent: Bool?
    public let ntfyError: String?

    enum CodingKeys: String, CodingKey {
        case status, recipients
        case ntfySent = "ntfy_sent"
        case ntfyError = "ntfy_error"
    }
}

public struct StateStreamEvent: Codable, Sendable, Equatable {
    public let eventType: String?
    public let sessionId: String?
    public let status: String?
    public let detail: String?
    public let timestamp: String?

    enum CodingKeys: String, CodingKey {
        case status, detail, timestamp
        case eventType = "event_type"
        case sessionId = "session_id"
    }
}

public struct TranscribeResponse: Codable, Sendable, Equatable {
    public let text: String
    public let language: String
    public let engine: String
    public let offline: Bool
}

public struct SendMessageResponse: Codable, Sendable, Equatable {
    public let id: String
    public let status: String
}

public struct EmptyResponse: Codable, Sendable, Equatable {
    public init() {}
}
