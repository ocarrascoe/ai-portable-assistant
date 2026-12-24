import Foundation

struct WatchPendingInteractionItem: Identifiable, Decodable, Equatable {
    let id: String
    let kind: String
    let title: String
    let command: String?
    let filePath: String?
    let preview: String?
    let riskLevel: String

    enum CodingKeys: String, CodingKey {
        case id
        case kind
        case title
        case command
        case filePath = "file_path"
        case preview
        case riskLevel = "risk_level"
    }
}

struct WatchAlertInteraction: Identifiable, Equatable {
    let sessionId: String
    let sessionTitle: String
    let workspace: String
    let item: WatchPendingInteractionItem

    var id: String { "\(sessionId)#\(item.id)" }

    var shortSummary: String {
        let previewText = (item.preview ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let cmd = (item.command ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        return !previewText.isEmpty ? previewText : (!cmd.isEmpty ? cmd : item.title)
    }

    var requiresPhoneReview: Bool {
        item.kind.lowercased() == "file_edit" || shortSummary.count > 400
    }
}

enum WatchVoiceApprovalDecision: Equatable {
    case approve
    case reject(reason: String)
    case customInstruction(String)
}

func parseWatchVoiceApprovalDecision(_ transcript: String) -> WatchVoiceApprovalDecision {
    let trimmed = transcript.trimmingCharacters(in: .whitespacesAndNewlines)
    let normalized = trimmed
        .folding(options: .diacriticInsensitive, locale: .current)
        .lowercased()
    let words = normalized
        .components(separatedBy: CharacterSet.alphanumerics.inverted)
        .filter { !$0.isEmpty }

    let approveWords: Set<String> = [
        "aprobar", "aprueba", "aprobado", "si", "ok", "vale", "adelante",
        "acepto", "aceptar", "confirmar", "confirmo", "autorizar", "autorizo",
        "approve", "approved", "yes", "allow", "confirm",
    ]
    let rejectWords: Set<String> = [
        "rechazar", "rechaza", "rechazado", "denegar", "deniega", "no",
        "cancelar", "cancela", "abortar", "para", "detener", "stop",
        "deny", "reject", "rejected", "cancel",
    ]
    let conditionalModifiers: Set<String> = ["pero", "excepto", "sin", "cambia", "cambiando", "mejor"]

    guard let first = words.first else {
        return .customInstruction(trimmed)
    }

    if words.contains(where: { conditionalModifiers.contains($0) }) {
        return .customInstruction(trimmed)
    }

    if rejectWords.contains(first) || (words.count <= 3 && words.contains(where: { rejectWords.contains($0) })) {
        return .reject(reason: trimmed)
    }

    if words.count <= 4 && approveWords.contains(first) {
        return .approve
    }

    return .customInstruction(trimmed)
}
