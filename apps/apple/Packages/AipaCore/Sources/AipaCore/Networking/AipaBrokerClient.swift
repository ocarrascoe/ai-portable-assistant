import Foundation

public enum TrackerDispatchAction: String, Encodable, Sendable {
    case tests
    case rethink
    case breakdown
}

struct TrackerDispatchPayload: Encodable {
    let session_id: String?
    let action: TrackerDispatchAction?
}

public struct AipaBrokerClient: Sendable {
    public let baseURL: URL
    public let token: String
    public let deviceId: String
    private let session: URLSession

    public init(
        rawBaseURL: String,
        token: String,
        deviceId: String = "aipa-apple-native",
        session: URLSession? = nil
    ) throws {
        switch TransportSecurity.validateBrokerURL(rawBaseURL) {
        case .success(let url):
            self.baseURL = url
        case .failure(let err):
            throw err
        }
        self.token = token.trimmingCharacters(in: .whitespacesAndNewlines)
        self.deviceId = deviceId
        if let session {
            self.session = session
        } else {
            let config = URLSessionConfiguration.default
            config.timeoutIntervalForRequest = 15
            config.timeoutIntervalForResource = 60
            config.httpMaximumConnectionsPerHost = 6
            self.session = URLSession(configuration: config)
        }
    }

    private func makeURL(path: String, queryItems: [URLQueryItem]? = nil) throws -> URL {
        let cleanPath = path.hasPrefix("/") ? String(path.dropFirst()) : path
        guard var components = URLComponents(
            url: baseURL.appendingPathComponent(cleanPath),
            resolvingAgainstBaseURL: false
        ) else {
            throw AipaError.invalidURL(path)
        }
        if let queryItems, !queryItems.isEmpty {
            components.queryItems = queryItems
        }
        guard let url = components.url else {
            throw AipaError.invalidURL(path)
        }
        return url
    }

    private func authorizedRequest(
        url: URL,
        method: String = "GET",
        contentType: String? = nil,
        body: Data? = nil,
        includeAuth: Bool = true
    ) -> URLRequest {
        var req = URLRequest(url: url)
        req.httpMethod = method
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        req.setValue(deviceId, forHTTPHeaderField: "X-Device-Id")
        if includeAuth && !token.isEmpty {
            req.setValue(token, forHTTPHeaderField: "X-Aipa-Token")
        }
        if let contentType {
            req.setValue(contentType, forHTTPHeaderField: "Content-Type")
        }
        req.httpBody = body
        return req
    }

    private func performRaw(_ request: URLRequest) async throws -> Data {
        let (data, response) = try await session.data(for: request)
        if let http = response as? HTTPURLResponse, !(200...299).contains(http.statusCode) {
            let msg = extractErrorMessage(from: data) ?? HTTPURLResponse.localizedString(forStatusCode: http.statusCode)
            throw AipaError.httpError(statusCode: http.statusCode, message: msg)
        }
        return data
    }

    private func decodeJSON<T: Decodable>(_ type: T.Type, from data: Data) throws -> T {
        do {
            return try JSONDecoder().decode(type, from: data)
        } catch {
            throw AipaError.decodingError(error.localizedDescription)
        }
    }

    private func requestJSON<T: Decodable>(
        path: String,
        queryItems: [URLQueryItem]? = nil,
        method: String = "GET",
        body: (any Encodable)? = nil,
        includeAuth: Bool = true
    ) async throws -> T {
        let url = try makeURL(path: path, queryItems: queryItems)
        let bodyData = try body.map { try JSONEncoder().encode($0) }
        let req = authorizedRequest(
            url: url,
            method: method,
            contentType: bodyData != nil ? "application/json" : nil,
            body: bodyData,
            includeAuth: includeAuth
        )
        let data = try await performRaw(req)
        return try decodeJSON(T.self, from: data)
    }

    private func extractErrorMessage(from data: Data) -> String? {
        guard let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            return nil
        }
        return (obj["message"] as? String) ?? (obj["error"] as? String)
    }

    // MARK: - Core & Onboarding

    public func health() async throws -> Bool {
        struct Health: Decodable { let status: String }
        let resp: Health = try await requestJSON(path: "/health", includeAuth: false)
        return resp.status == "ok"
    }

    public func capabilities() async throws -> CapabilitiesResponse {
        try await requestJSON(path: "/v1/capabilities")
    }

    public func pairOnboarding(_ payload: OnboardingPairRequest) async throws -> OnboardingPairResponse {
        try await requestJSON(path: "/v1/onboarding/pair", method: "POST", body: payload)
    }

    // MARK: - Agents & Sessions

    public func listSessions() async throws -> [AgentSession] {
        let env: SessionsEnvelope = try await requestJSON(path: "/v1/agents/sessions")
        return env.sessions
    }

    public func createSession(
        workspace: String,
        title: String?,
        initialPrompt: String?,
        agent: String? = nil
    ) async throws -> AgentSession {
        struct Payload: Encodable {
            let workspace: String
            let title: String?
            let initial_prompt: String?
            let agent: String?
        }
        return try await requestJSON(
            path: "/v1/agents/sessions",
            method: "POST",
            body: Payload(workspace: workspace, title: title, initial_prompt: initialPrompt, agent: agent)
        )
    }

    public func listWorkspaces() async throws -> [WorkspaceEntry] {
        let url = try makeURL(path: "/v1/agents/workspaces")
        let data = try await performRaw(authorizedRequest(url: url))
        if let env = try? JSONDecoder().decode(WorkspacesEnvelope.self, from: data) {
            return env.workspaces
        }
        if let arr = try? JSONDecoder().decode([WorkspaceEntry].self, from: data) {
            return arr
        }
        return []
    }

    public func getTranscript(sessionId: String, limit: Int = 25, offset: Int = 0) async throws -> TranscriptResponse {
        let enc = encodePathSegment(sessionId)
        return try await requestJSON(
            path: "/v1/agents/sessions/\(enc)/transcript",
            queryItems: [
                URLQueryItem(name: "limit", value: String(limit)),
                URLQueryItem(name: "offset", value: String(offset)),
            ]
        )
    }

    @discardableResult
    public func sendMessage(sessionId: String, message: String, model: String? = nil, confirmUnattended: Bool = false) async throws -> SendMessageResponse {
        struct Payload: Encodable {
            let message: String
            let model: String?
            let confirm_unattended: Bool?
        }
        let enc = encodePathSegment(sessionId)
        return try await requestJSON(
            path: "/v1/agents/sessions/\(enc)/messages",
            method: "POST",
            body: Payload(message: message, model: model, confirm_unattended: confirmUnattended ? true : nil)
        )
    }

    public struct RouteMessageResponse: Decodable, Sendable {
        public let routed: Bool
        public let matchedAlias: String?
        public let targetSessionId: String
        public let targetTitle: String
        public let targetWorkspace: String
        public let forwardedMessage: String
        public let dispatched: Bool
        public let reason: String

        enum CodingKeys: String, CodingKey {
            case routed
            case matchedAlias = "matched_alias"
            case targetSessionId = "target_session_id"
            case targetTitle = "target_title"
            case targetWorkspace = "target_workspace"
            case forwardedMessage = "forwarded_message"
            case dispatched
            case reason
        }
    }

    @discardableResult
    public func routeMessage(
        message: String,
        anchorSessionId: String?,
        model: String? = nil,
        dryRun: Bool = false
    ) async throws -> RouteMessageResponse {
        struct Payload: Encodable {
            let message: String
            let anchorSessionId: String?
            let model: String?
            let dryRun: Bool

            enum CodingKeys: String, CodingKey {
                case message
                case anchorSessionId = "anchor_session_id"
                case model
                case dryRun = "dry_run"
            }
        }
        return try await requestJSON(
            path: "/v1/agents/route",
            method: "POST",
            body: Payload(message: message, anchorSessionId: anchorSessionId, model: model, dryRun: dryRun)
        )
    }

    public func stopSession(sessionId: String) async throws {
        let enc = encodePathSegment(sessionId)
        let url = try makeURL(path: "/v1/agents/sessions/\(enc)/stop")
        _ = try await performRaw(authorizedRequest(url: url, method: "POST"))
    }

    public func setSessionModel(sessionId: String, model: String) async throws {
        struct Payload: Encodable { let model: String }
        let enc = encodePathSegment(sessionId)
        let url = try makeURL(path: "/v1/agents/sessions/\(enc)/model")
        let body = try JSONEncoder().encode(Payload(model: model))
        _ = try await performRaw(authorizedRequest(url: url, method: "POST", contentType: "application/json", body: body))
    }

    public func patchAnnotations(
        sessionId: String,
        title: String? = nil,
        pinned: Bool? = nil,
        archived: Bool? = nil
    ) async throws {
        struct Payload: Encodable {
            let title: String?
            let pinned: Bool?
            let archived: Bool?
        }
        let enc = encodePathSegment(sessionId)
        let url = try makeURL(path: "/v1/agents/sessions/\(enc)/annotations")
        let body = try JSONEncoder().encode(Payload(title: title, pinned: pinned, archived: archived))
        _ = try await performRaw(authorizedRequest(url: url, method: "PATCH", contentType: "application/json", body: body))
    }

    public func respondInteraction(
        sessionId: String,
        interactionId: String,
        approved: Bool,
        denyReason: String? = nil,
        proof: ApprovalProof? = nil,
        responses: [QuestionResponseItem]? = nil
    ) async throws {
        struct Payload: Encodable {
            let interaction_id: String
            let approved: Bool
            let deny_reason: String?
            let approval_proof: ApprovalProof?
            let responses: [QuestionResponseItem]?
        }
        let enc = encodePathSegment(sessionId)
        let url = try makeURL(path: "/v1/agents/sessions/\(enc)/interactions/respond")
        let body = try JSONEncoder().encode(
            Payload(
                interaction_id: interactionId,
                approved: approved,
                deny_reason: denyReason,
                approval_proof: proof,
                responses: responses
            )
        )
        _ = try await performRaw(authorizedRequest(url: url, method: "POST", contentType: "application/json", body: body))
    }

    // MARK: - Attachments & Audio

    public func uploadAttachment(
        sessionId: String,
        filename: String,
        mimeType: String,
        data: Data
    ) async throws -> SavedAttachment {
        let enc = encodePathSegment(sessionId)
        let url = try makeURL(path: "/v1/agents/sessions/\(enc)/attachments")
        let boundary = "aipa-\(UUID().uuidString)"
        var body = Data()
        body.append(Data("--\(boundary)\r\n".utf8))
        body.append(Data("Content-Disposition: form-data; name=\"file\"; filename=\"\(filename)\"\r\n".utf8))
        body.append(Data("Content-Type: \(mimeType)\r\n\r\n".utf8))
        body.append(data)
        body.append(Data("\r\n--\(boundary)--\r\n".utf8))

        let req = authorizedRequest(
            url: url,
            method: "POST",
            contentType: "multipart/form-data; boundary=\(boundary)",
            body: body
        )
        let respData = try await performRaw(req)
        return try decodeJSON(SavedAttachment.self, from: respData)
    }

    public func transcribeAudio(fileURL: URL, language: String = "es") async throws -> TranscribeResponse {
        let audioData = try Data(contentsOf: fileURL)
        let url = try makeURL(path: "/v1/audio/transcribe")
        let boundary = "aipa-audio-\(UUID().uuidString)"
        let filename = fileURL.lastPathComponent.isEmpty ? "voice.m4a" : fileURL.lastPathComponent

        var body = Data()
        body.append(Data("--\(boundary)\r\n".utf8))
        body.append(Data("Content-Disposition: form-data; name=\"language\"\r\n\r\n".utf8))
        body.append(Data("\(language)\r\n".utf8))
        body.append(Data("--\(boundary)\r\n".utf8))
        body.append(Data("Content-Disposition: form-data; name=\"file\"; filename=\"\(filename)\"\r\n".utf8))
        body.append(Data("Content-Type: audio/mp4\r\n\r\n".utf8))
        body.append(audioData)
        body.append(Data("\r\n--\(boundary)--\r\n".utf8))

        var req = authorizedRequest(
            url: url,
            method: "POST",
            contentType: "multipart/form-data; boundary=\(boundary)",
            body: body
        )
        req.timeoutInterval = 300
        let respData = try await performRaw(req)
        return try decodeJSON(TranscribeResponse.self, from: respData)
    }

    // MARK: - Trackers

    public func listTrackerItems() async throws -> TrackerItemsResponse {
        try await requestJSON(path: "/v1/trackers/items")
    }

    public func dispatchTrackerItem(
        itemId: String,
        sessionId: String? = nil,
        action: TrackerDispatchAction? = nil
    ) async throws {
        let enc = encodePathSegment(itemId)
        let url = try makeURL(path: "/v1/trackers/items/\(enc)/dispatch")
        let body = try JSONEncoder().encode(TrackerDispatchPayload(session_id: sessionId, action: action))
        _ = try await performRaw(authorizedRequest(url: url, method: "POST", contentType: "application/json", body: body))
    }

    public func transitionTrackerItem(itemId: String, status: String) async throws -> TransitionResponse {
        struct Payload: Encodable { let status: String }
        let enc = encodePathSegment(itemId)
        return try await requestJSON(
            path: "/v1/trackers/items/\(enc)/transition",
            method: "POST",
            body: Payload(status: status)
        )
    }

    public func createTrackerItem(_ request: CreateTrackerItemRequest) async throws -> TransitionResponse {
        try await requestJSON(
            path: "/v1/trackers/items",
            method: "POST",
            body: request
        )
    }

    public func fetchTaskSpec(itemId: String) async throws -> TaskSpec {
        let enc = encodePathSegment(itemId)
        return try await requestJSON(path: "/v1/trackers/items/\(enc)/spec")
    }

    public func saveTaskSpec(itemId: String, notes: String, links: [TaskLink]) async throws -> TaskSpec {
        struct Payload: Encodable {
            let notes: String
            let links: [TaskLink]
        }
        let enc = encodePathSegment(itemId)
        return try await requestJSON(
            path: "/v1/trackers/items/\(enc)/spec",
            method: "PUT",
            body: Payload(notes: notes, links: links)
        )
    }

    public func uploadTaskAttachment(
        itemId: String,
        filename: String,
        mimeType: String,
        data: Data
    ) async throws -> TaskAttachment {
        let enc = encodePathSegment(itemId)
        let url = try makeURL(path: "/v1/trackers/items/\(enc)/attachments")
        let boundary = "aipa-task-\(UUID().uuidString)"
        var body = Data()
        body.append(Data("--\(boundary)\r\n".utf8))
        body.append(Data("Content-Disposition: form-data; name=\"file\"; filename=\"\(filename)\"\r\n".utf8))
        body.append(Data("Content-Type: \(mimeType)\r\n\r\n".utf8))
        body.append(data)
        body.append(Data("\r\n--\(boundary)--\r\n".utf8))

        let req = authorizedRequest(
            url: url,
            method: "POST",
            contentType: "multipart/form-data; boundary=\(boundary)",
            body: body
        )
        let respData = try await performRaw(req)
        return try decodeJSON(TaskAttachment.self, from: respData)
    }

    public func fetchTaskAttachmentData(itemId: String, filename: String) async throws -> Data {
        let encId = encodePathSegment(itemId)
        let encName = encodePathSegment(filename)
        let url = try makeURL(path: "/v1/trackers/items/\(encId)/attachments/\(encName)")
        return try await performRaw(authorizedRequest(url: url, method: "GET"))
    }

    public func deleteTaskAttachment(itemId: String, filename: String) async throws -> TaskSpec {
        let encId = encodePathSegment(itemId)
        let encName = encodePathSegment(filename)
        let url = try makeURL(path: "/v1/trackers/items/\(encId)/attachments/\(encName)")
        let respData = try await performRaw(authorizedRequest(url: url, method: "DELETE"))
        return try decodeJSON(TaskSpec.self, from: respData)
    }

    // MARK: - Notifications

    public func notificationHistory(limit: Int = 30) async throws -> NotificationHistoryResponse {
        try await requestJSON(
            path: "/v1/notifications/history",
            queryItems: [URLQueryItem(name: "limit", value: String(limit))]
        )
    }

    public func notificationStatus() async throws -> NotificationStatusResponse {
        try await requestJSON(path: "/v1/notifications/status")
    }

    public func sendTestPush() async throws -> TestPushResponse {
        let url = try makeURL(path: "/v1/notifications/test-push")
        let data = try await performRaw(authorizedRequest(url: url, method: "POST", contentType: "application/json", body: Data("{}".utf8)))
        return try decodeJSON(TestPushResponse.self, from: data)
    }

    public func markNotificationsRead(conversationId: String? = nil) async throws {
        struct Payload: Encodable { let conversation_id: String? }
        let url = try makeURL(path: "/v1/notifications/history/read")
        let body = try JSONEncoder().encode(Payload(conversation_id: conversationId))
        _ = try await performRaw(authorizedRequest(url: url, method: "POST", contentType: "application/json", body: body))
    }

    public func fetchSessionImageData(sessionId: String, source: String) async throws -> Data {
        let filename = (source as NSString).lastPathComponent
        let encodedId = sessionId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? sessionId
        let encodedName = filename.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? filename
        let path: String
        if source.contains("/attachments/") {
            path = "/v1/agents/sessions/\(encodedId)/attachments/\(encodedName)"
        } else {
            path = "/v1/agents/sessions/\(encodedId)/artifacts/image/\(encodedName)"
        }
        let url = try makeURL(path: path)
        return try await performRaw(authorizedRequest(url: url, method: "GET"))
    }

    // MARK: - Generic Modular Extensions

    public func getExtensionData(path: String) async throws -> Data {
        let url = try makeURL(path: path)
        return try await performRaw(authorizedRequest(url: url, method: "GET"))
    }

    public func postExtensionData(path: String, jsonBody: Data? = nil) async throws -> Data {
        let url = try makeURL(path: path)
        return try await performRaw(
            authorizedRequest(
                url: url,
                method: "POST",
                contentType: jsonBody != nil ? "application/json" : nil,
                body: jsonBody
            )
        )
    }

    public func deleteExtensionData(path: String) async throws -> Data {
        let url = try makeURL(path: path)
        return try await performRaw(authorizedRequest(url: url, method: "DELETE"))
    }

    // MARK: - SSE Stream

    public func stateStreamURL() throws -> URL {
        try makeURL(path: "/v1/state/stream")
    }

    private func encodePathSegment(_ raw: String) -> String {
        raw.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? raw
    }
}
