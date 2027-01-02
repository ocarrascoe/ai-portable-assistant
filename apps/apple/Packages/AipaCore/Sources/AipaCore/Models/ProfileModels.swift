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

public enum ReasoningEffort: String, Codable, Sendable, Equatable, CaseIterable, Identifiable {
    case low
    case medium
    case high
    case xhigh

    public var id: String { rawValue }

    public var displayLabel: String {
        switch self {
        case .low: return "Light"
        case .medium: return "Medium"
        case .high: return "High"
        case .xhigh: return "Extra High"
        }
    }

    public var shortLabel: String {
        switch self {
        case .low: return "Light"
        case .medium: return "Medium"
        case .high: return "High"
        case .xhigh: return "X-High"
        }
    }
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

    public static let codexCatalog: [(id: String, label: String)] = [
        ("gpt-6.3-astra", "GPT-6.3 Astra"),
        ("gpt-6.2-astra", "GPT-6.2 Astra"),
        ("gpt-6.2-sol", "GPT-6.2 Sol"),
        ("gpt-6.1-terra", "GPT-6.1 Terra"),
        ("gpt-6.1-sol", "GPT-6.1 Sol"),
        ("gpt-6-astra", "GPT-6 Astra"),
        ("gpt-6-sol", "GPT-6 Sol"),
        ("gpt-6-luna", "GPT-6 Luna"),
        ("gpt-5.6-luna", "GPT-5.6 Luna"),
    ]

    public static let orchestratorModels: [(id: String, label: String, shortLabel: String)] = [
        ("orchestrator:neon", "Orchestrator (Neon)", "Orch · Neon"),
        ("orchestrator:carbon", "Orchestrator (Carbon)", "Orch · Carbon"),
        ("orchestrator:opus", "Orchestrator (Opus)", "Orch · Opus"),
    ]

    public static func catalog(forProvider raw: String) -> [(id: String, label: String)] {
        if raw.lowercased() == "codex" {
            return codexCatalog
        }
        return catalog
    }

    public static func parseSpec(_ raw: String) -> (modelId: String, effort: ReasoningEffort?) {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if let atIdx = trimmed.firstIndex(of: "@") {
            let modelPart = String(trimmed[..<atIdx]).trimmingCharacters(in: .whitespaces)
            let effPart = String(trimmed[trimmed.index(after: atIdx)...]).trimmingCharacters(in: .whitespaces)
            return (modelPart, ReasoningEffort(rawValue: effPart))
        }
        return (trimmed, nil)
    }

    public static func encodeSpec(modelId: String, effort: ReasoningEffort?) -> String {
        let clean = modelId.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard let effort else { return clean }
        return "\(clean)@\(effort.rawValue)"
    }

    public static func isValid(_ modelSpec: String, forProvider raw: String) -> Bool {
        let (base, _) = parseSpec(modelSpec)
        guard !base.isEmpty else { return false }
        if raw.lowercased() != "codex" && orchestratorModels.contains(where: { $0.id == base }) {
            return true
        }
        return catalog(forProvider: raw).contains { $0.id.lowercased() == base }
    }

    public static func label(for modelSpec: String, provider raw: String) -> String {
        let (base, effort) = parseSpec(modelSpec)
        let baseName: String
        if let orch = orchestratorModels.first(where: { $0.id == base }) {
            baseName = orch.label
        } else {
            baseName = catalog(forProvider: raw).first(where: { $0.id.lowercased() == base })?.label ?? base
        }
        if let effort {
            return "\(baseName) · \(effort.displayLabel)"
        }
        return baseName
    }

    public static func compactLabel(for modelSpec: String, provider raw: String) -> String {
        let (base, effort) = parseSpec(modelSpec)
        let baseName: String
        if let orch = orchestratorModels.first(where: { $0.id == base }) {
            baseName = orch.shortLabel
        } else {
            baseName = catalog(forProvider: raw).first(where: { $0.id.lowercased() == base })?.label ?? base
        }
        if let effort {
            return "\(baseName) · \(effort.shortLabel)"
        }
        return baseName
    }

    public static func icon(for id: String) -> String {
        let lower = id.lowercased()
        if lower.hasPrefix("orchestrator") { return "point.3.connected.trianglepath.dotted" }
        switch lower {
        case "helium": return "wind"
        case "hydrogen": return "bolt.fill"
        case "neon": return "sparkles"
        case "carbon": return "hexagon.fill"
        case "sonnet": return "text.bubble.fill"
        case "opus": return "crown.fill"
        default:
            if lower.contains("astra") { return "sparkles.rectangle.stack.fill" }
            if lower.contains("sol") { return "sun.max.fill" }
            if lower.contains("terra") { return "globe.americas.fill" }
            if lower.contains("luna") { return "moon.stars.fill" }
            return "cpu"
        }
    }
}
