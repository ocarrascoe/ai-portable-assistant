import Foundation

enum WatchBrokerError: LocalizedError {
    case missingCredentials
    case readOnlyLocked
    case serverError(String)

    var errorDescription: String? {
        switch self {
        case .missingCredentials:
            return "Abre AIPA en tu iPhone para sincronizar credenciales."
        case .readOnlyLocked:
            return "Modo solo lectura activo. Desactivalo en Ajustes para enviar comandos."
        case .serverError(let detail):
            return detail
        }
    }
}

final class WatchBrokerClient {
    private let session: URLSession = {
        let cfg = URLSessionConfiguration.default
        cfg.timeoutIntervalForRequest = 10
        cfg.timeoutIntervalForResource = 15
        return URLSession(configuration: cfg)
    }()

    private func cleanBase(_ url: String) -> String {
        url.trimmingCharacters(in: .whitespacesAndNewlines).trimmingCharacters(in: CharacterSet(charactersIn: "/"))
    }

    private func authorizedRequest(url: URL, method: String, token: String) -> URLRequest {
        var req = URLRequest(url: url)
        req.httpMethod = method
        req.setValue(token, forHTTPHeaderField: "X-Aipa-Token")
        req.setValue("Apple-Watch", forHTTPHeaderField: "X-Device-Id")
        return req
    }

    func fetchCapabilities(config: WatchBridgeConfig) async throws -> WatchCapabilitiesResponse {
        guard config.hasCredentials else { throw WatchBrokerError.missingCredentials }
        guard let url = URL(string: "\(cleanBase(config.brokerUrl))/v1/capabilities") else {
            throw WatchBrokerError.serverError("URL del broker invalida")
        }
        let req = authorizedRequest(url: url, method: "GET", token: config.aipaToken)
        let (data, resp) = try await session.data(for: req)
        if let http = resp as? HTTPURLResponse, !(200...299).contains(http.statusCode) {
            throw WatchBrokerError.serverError("HTTP \(http.statusCode)")
        }
        return try JSONDecoder().decode(WatchCapabilitiesResponse.self, from: data)
    }

    func fetchSessions(config: WatchBridgeConfig) async throws -> [WatchAgentSession] {
        guard config.hasCredentials else { throw WatchBrokerError.missingCredentials }
        guard let url = URL(string: "\(cleanBase(config.brokerUrl))/v1/agents/sessions") else {
            throw WatchBrokerError.serverError("URL del broker invalida")
        }
        let req = authorizedRequest(url: url, method: "GET", token: config.aipaToken)
        let (data, resp) = try await session.data(for: req)
        if let http = resp as? HTTPURLResponse, !(200...299).contains(http.statusCode) {
            throw WatchBrokerError.serverError("HTTP \(http.statusCode)")
        }
        let envelope = try JSONDecoder().decode(WatchSessionsEnvelope.self, from: data)
        return envelope.sessions
    }

    func fetchTranscript(config: WatchBridgeConfig, sessionId: String, limit: Int = 10) async throws -> WatchTranscriptPayload {
        guard config.hasCredentials else { throw WatchBrokerError.missingCredentials }
        let encodedId = sessionId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? sessionId
        guard let url = URL(string: "\(cleanBase(config.brokerUrl))/v1/agents/sessions/\(encodedId)/transcript?limit=\(limit)") else {
            throw WatchBrokerError.serverError("URL de sesion invalida")
        }
        let req = authorizedRequest(url: url, method: "GET", token: config.aipaToken)
        let (data, resp) = try await session.data(for: req)
        if let http = resp as? HTTPURLResponse, !(200...299).contains(http.statusCode) {
            throw WatchBrokerError.serverError("Error chat (HTTP \(http.statusCode))")
        }
        return try JSONDecoder().decode(WatchTranscriptPayload.self, from: data)
    }

    func stopSession(config: WatchBridgeConfig, sessionId: String) async throws {
        if config.safeReadOnlyMode { throw WatchBrokerError.readOnlyLocked }
        guard config.hasCredentials else { throw WatchBrokerError.missingCredentials }
        let encodedId = sessionId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? sessionId
        guard let url = URL(string: "\(cleanBase(config.brokerUrl))/v1/agents/sessions/\(encodedId)/stop") else {
            throw WatchBrokerError.serverError("URL invalida")
        }
        let req = authorizedRequest(url: url, method: "POST", token: config.aipaToken)
        let (_, resp) = try await session.data(for: req)
        if let http = resp as? HTTPURLResponse, !(200...299).contains(http.statusCode) {
            throw WatchBrokerError.serverError("Error al detener (HTTP \(http.statusCode))")
        }
    }

    func sendMessage(config: WatchBridgeConfig, sessionId: String, message: String) async throws {
        if config.safeReadOnlyMode { throw WatchBrokerError.readOnlyLocked }
        guard config.hasCredentials else { throw WatchBrokerError.missingCredentials }
        let encodedId = sessionId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? sessionId
        guard let url = URL(string: "\(cleanBase(config.brokerUrl))/v1/agents/sessions/\(encodedId)/messages") else {
            throw WatchBrokerError.serverError("URL de sesion invalida")
        }
        var req = authorizedRequest(url: url, method: "POST", token: config.aipaToken)
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try JSONSerialization.data(withJSONObject: ["message": message])
        let (_, resp) = try await session.data(for: req)
        if let http = resp as? HTTPURLResponse, !(200...299).contains(http.statusCode) {
            throw WatchBrokerError.serverError("Error al enviar (HTTP \(http.statusCode))")
        }
    }

    func respondToInteraction(
        config: WatchBridgeConfig,
        sessionId: String,
        interaction: WatchPendingInteractionItem,
        approved: Bool,
        denyReason: String? = nil
    ) async throws {
        if config.safeReadOnlyMode { throw WatchBrokerError.readOnlyLocked }
        guard config.hasCredentials else { throw WatchBrokerError.missingCredentials }
        let encodedId = sessionId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? sessionId
        guard let url = URL(string: "\(cleanBase(config.brokerUrl))/v1/agents/sessions/\(encodedId)/interactions/respond") else {
            throw WatchBrokerError.serverError("URL de respuesta invalida")
        }
        var req = authorizedRequest(url: url, method: "POST", token: config.aipaToken)
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        var payload: [String: Any] = [
            "interaction_id": interaction.id,
            "approved": approved,
        ]
        if let deny = denyReason, !deny.isEmpty {
            payload["deny_reason"] = deny
        }
        req.httpBody = try JSONSerialization.data(withJSONObject: payload)
        let (_, resp) = try await session.data(for: req)
        if let http = resp as? HTTPURLResponse, !(200...299).contains(http.statusCode) {
            throw WatchBrokerError.serverError("Error al responder permiso (HTTP \(http.statusCode))")
        }
    }

    func fetchTrackerItems(config: WatchBridgeConfig) async throws -> WatchTrackersResponse {
        guard config.hasCredentials else { throw WatchBrokerError.missingCredentials }
        guard let url = URL(string: "\(cleanBase(config.brokerUrl))/v1/trackers/items") else {
            throw WatchBrokerError.serverError("URL de tracker invalida")
        }
        let req = authorizedRequest(url: url, method: "GET", token: config.aipaToken)
        let (data, resp) = try await session.data(for: req)
        if let http = resp as? HTTPURLResponse, !(200...299).contains(http.statusCode) {
            throw WatchBrokerError.serverError("Error tracker (HTTP \(http.statusCode))")
        }
        return try JSONDecoder().decode(WatchTrackersResponse.self, from: data)
    }

    func dispatchTrackerItem(config: WatchBridgeConfig, itemId: String, sessionId: String? = nil) async throws -> WatchDispatchResult {
        if config.safeReadOnlyMode { throw WatchBrokerError.readOnlyLocked }
        guard config.hasCredentials else { throw WatchBrokerError.missingCredentials }
        let encodedId = itemId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? itemId
        guard let url = URL(string: "\(cleanBase(config.brokerUrl))/v1/trackers/items/\(encodedId)/dispatch") else {
            throw WatchBrokerError.serverError("URL de despacho invalida")
        }
        var req = authorizedRequest(url: url, method: "POST", token: config.aipaToken)
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        var body: [String: Any] = [:]
        if let sid = sessionId, !sid.isEmpty {
            body["session_id"] = sid
        }
        req.httpBody = try JSONSerialization.data(withJSONObject: body)
        let (data, resp) = try await session.data(for: req)
        if let http = resp as? HTTPURLResponse, !(200...299).contains(http.statusCode) {
            throw WatchBrokerError.serverError("Error al despachar (HTTP \(http.statusCode))")
        }
        return try JSONDecoder().decode(WatchDispatchResult.self, from: data)
    }

    func transcribeAudioFile(config: WatchBridgeConfig, fileURL: URL) async throws -> String {
        guard config.hasCredentials else { throw WatchBrokerError.missingCredentials }
        guard let url = URL(string: "\(cleanBase(config.brokerUrl))/v1/audio/transcribe") else {
            throw WatchBrokerError.serverError("URL de transcripcion invalida")
        }
        let boundary = "AipaWatch-\(UUID().uuidString)"
        var req = authorizedRequest(url: url, method: "POST", token: config.aipaToken)
        req.setValue("multipart/form-data; boundary=\(boundary)", forHTTPHeaderField: "Content-Type")

        let audioData = try Data(contentsOf: fileURL)
        var body = Data()
        body.append(Data("--\(boundary)\r\n".utf8))
        body.append(Data("Content-Disposition: form-data; name=\"language\"\r\n\r\n".utf8))
        body.append(Data("auto\r\n".utf8))
        body.append(Data("--\(boundary)\r\n".utf8))
        body.append(Data("Content-Disposition: form-data; name=\"file\"; filename=\"watch.m4a\"\r\n".utf8))
        body.append(Data("Content-Type: audio/m4a\r\n\r\n".utf8))
        body.append(audioData)
        body.append(Data("\r\n--\(boundary)--\r\n".utf8))
        req.httpBody = body

        let (data, resp) = try await session.data(for: req)
        if let http = resp as? HTTPURLResponse, !(200...299).contains(http.statusCode) {
            throw WatchBrokerError.serverError("Error de audio (HTTP \(http.statusCode))")
        }
        let json = try JSONSerialization.jsonObject(with: data) as? [String: Any]
        return ((json?["text"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    }

    func collectPendingAlerts(from sessions: [WatchAgentSession]) -> [WatchAlertInteraction] {
        var alerts: [WatchAlertInteraction] = []
        for s in sessions {
            for item in s.pendingInteractions {
                alerts.append(
                    WatchAlertInteraction(
                        sessionId: s.id,
                        sessionTitle: s.title,
                        workspace: s.workspace,
                        item: item
                    )
                )
            }
        }
        return alerts
    }
}
