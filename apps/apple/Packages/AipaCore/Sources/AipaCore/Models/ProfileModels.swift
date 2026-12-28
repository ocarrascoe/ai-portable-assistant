import Foundation

public enum AipaError: LocalizedError, Sendable, Equatable {
    case invalidURL(String)
    case insecureTransport(String)
    case invalidPairingURI(String)
    case httpError(statusCode: Int, message: String)
    case decodingError(String)
    case keychainError(Int32)
    case biometricFailed(String)
    case cryptoError(String)

    public var errorDescription: String? {
        switch self {
        case .invalidURL(let msg): return "URL invalida: \(msg)"
        case .insecureTransport(let msg): return msg
        case .invalidPairingURI(let msg): return msg
        case .httpError(let code, let msg): return "HTTP \(code): \(msg)"
        case .decodingError(let msg): return "Respuesta inesperada: \(msg)"
        case .keychainError(let status): return "Error de Keychain (OSStatus \(status))"
        case .biometricFailed(let msg): return msg
        case .cryptoError(let msg): return msg
        }
    }
}

public enum TransportSecurity {
    public static func validateBrokerURL(_ raw: String) -> Result<URL, AipaError> {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            .trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        guard let url = URL(string: trimmed), let scheme = url.scheme?.lowercased(), let host = url.host?.lowercased(), !host.isEmpty else {
            return .failure(.invalidURL(raw))
        }
        if scheme == "https" {
            return .success(url)
        }
        if scheme == "http" && (host == "localhost" || host == "127.0.0.1" || host == "::1") {
            return .success(url)
        }
        return .failure(.insecureTransport("Transporte inseguro bloqueado: usa https:// para conexiones remotas (por ejemplo Tailscale Serve)."))
    }
}

public struct ParsedPairingURI: Sendable, Equatable {
    public let url: String
    public let token: String
    public let pairingCode: String?
    public let profile: SecurityProfile
    public let agentProvider: String
    public let trackerProvider: String
}

public enum PairingURIParser {
    public static func parse(_ raw: String) -> Result<ParsedPairingURI, AipaError> {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let components = URLComponents(string: trimmed),
              components.scheme?.lowercased() == "aipa",
              components.host?.lowercased() == "pair" else {
            return .failure(.invalidPairingURI("Esquema invalido: se esperaba aipa://pair?..."))
        }

        let items = components.queryItems ?? []
        func value(_ name: String) -> String? {
            items.first(where: { $0.name == name })?.value?.trimmingCharacters(in: .whitespacesAndNewlines)
        }

        guard let rawUrl = value("url"), !rawUrl.isEmpty else {
            return .failure(.invalidPairingURI("El URI no incluye el parametro url."))
        }
        guard case .success(let validatedUrl) = TransportSecurity.validateBrokerURL(rawUrl) else {
            return .failure(.insecureTransport("La URL del broker debe usar https:// (o http://localhost)."))
        }
        guard let token = value("token"), !token.isEmpty else {
            return .failure(.invalidPairingURI("El URI no incluye el parametro token."))
        }

        let profileRaw = value("profile") ?? "enterprise_safe"
        let profile = SecurityProfile(rawValue: profileRaw) ?? .enterpriseSafe
        let agentProvider = value("agent") ?? value("agent_provider") ?? "copilot"
        let trackerProvider = value("tracker") ?? value("tracker_provider") ?? "none"
        let pairingCode = value("pair_code") ?? value("pairing_code")

        return .success(
            ParsedPairingURI(
                url: validatedUrl.absoluteString,
                token: token,
                pairingCode: pairingCode?.isEmpty == false ? pairingCode : nil,
                profile: profile,
                agentProvider: agentProvider,
                trackerProvider: trackerProvider
            )
        )
    }
}

public struct SavedProfile: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public var label: String
    public var assistantName: String
    public var brokerUrl: String
    public var profile: SecurityProfile
    public var agentProvider: String
    public var trackerProvider: String
    public var anchorSessionId: String?
    public var targetDevices: [String]

    public init(
        id: String = UUID().uuidString.lowercased(),
        label: String,
        assistantName: String,
        brokerUrl: String,
        profile: SecurityProfile,
        agentProvider: String,
        trackerProvider: String,
        anchorSessionId: String? = nil,
        targetDevices: [String] = ["iphone", "watch"]
    ) {
        self.id = id
        self.label = label
        self.assistantName = assistantName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "AIPA" : assistantName.trimmingCharacters(in: .whitespacesAndNewlines)
        self.brokerUrl = brokerUrl
        self.profile = profile
        self.agentProvider = agentProvider
        self.trackerProvider = trackerProvider
        self.anchorSessionId = anchorSessionId
        self.targetDevices = targetDevices
    }
}

public struct QuickPromptChip: Codable, Sendable, Equatable, Identifiable {
    public enum Mode: String, Codable, Sendable, Equatable {
        case send
        case insert
    }

    public let id: String
    public var label: String
    public var prompt: String
    public var mode: Mode

    public init(id: String = UUID().uuidString.lowercased(), label: String, prompt: String, mode: Mode) {
        self.id = id
        self.label = label
        self.prompt = prompt
        self.mode = mode
    }

    public static let defaults: [QuickPromptChip] = [
        .init(id: "qp-status", label: "Estado actual", prompt: "Resumeme el estado actual y que falta para cerrar la tarea.", mode: .send),
        .init(id: "qp-tests", label: "Corre tests", prompt: "Ejecuta los tests y verifica que todo pase limpio.", mode: .send),
        .init(id: "qp-pr-comments", label: "Revisar PR", prompt: "Revisa los comentarios del PR actual, aplica el fix para cada comentario, responde explicando el cambio aplicado y haz push cuando pasen los tests.", mode: .insert),
        .init(id: "qp-jira-split", label: "Jira a Notion", prompt: "Toma la tarjeta actual de Jira, desglosala en subtareas atomicas en Notion y propone empezar por la primera.", mode: .insert),
        .init(id: "qp-jira-done", label: "Jira a Done", prompt: "Verifica que los tests pasen, resume los cambios y mueve la tarjeta de Jira correspondiente a Done.", mode: .insert),
        .init(id: "qp-audit", label: "Auditar diff", prompt: "Revisa el diff actual en busca de bugs, huecos de seguridad o duplicaciones antes de hacer commit.", mode: .send),
        .init(id: "qp-sync", label: "Cierra y Notion", prompt: "Verifica cambios, actualiza ROADMAP.md y sincroniza con Notion.", mode: .send),
    ]
}

public enum AvailableModels {
    public static let catalog: [(id: String, label: String)] = [
        ("helium", "Gemini Helium"),
        ("hydrogen", "Gemini Hydrogen"),
        ("neon", "Gemini Neon"),
        ("carbon", "Gemini Carbon"),
        ("orchestrator", "Orchestrator"),
        ("sonnet", "Claude Sonnet 5.5"),
        ("opus", "Claude Opus 5.5"),
    ]

    public static func icon(for id: String) -> String {
        switch id.lowercased() {
        case "helium": "wind"
        case "hydrogen": "bolt.fill"
        case "neon": "sparkles"
        case "carbon": "hexagon.fill"
        case "orchestrator": "point.3.connected.trianglepath.dotted"
        case "sonnet": "text.bubble.fill"
        case "opus": "crown.fill"
        default: "cpu"
        }
    }
}
