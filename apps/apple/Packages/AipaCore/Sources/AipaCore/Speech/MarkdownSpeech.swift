import Foundation

public enum MarkdownSpeech {
    /// Converts Markdown output into clean text safe for TTS and concise banners.
    public static func plainText(_ markdown: String, maxChars: Int = 1800) -> String {
        guard !markdown.isEmpty else { return "" }

        var cleaned = markdown
        cleaned = cleaned.replacingOccurrences(
            of: "```[\\s\\S]*?```",
            with: " (bloque de codigo en pantalla) ",
            options: .regularExpression
        )
        cleaned = cleaned.replacingOccurrences(
            of: "\\[([^\\]]+)\\]\\(([^)]+)\\)",
            with: "$1",
            options: .regularExpression
        )
        cleaned = cleaned.replacingOccurrences(of: "`([^`]+)`", with: "$1", options: .regularExpression)
        cleaned = cleaned.replacingOccurrences(of: "\\*\\*([^*]+)\\*\\*", with: "$1", options: .regularExpression)
        cleaned = cleaned.replacingOccurrences(of: "\\*([^*]+)\\*", with: "$1", options: .regularExpression)
        cleaned = cleaned.replacingOccurrences(of: "(?m)^\\s{0,3}(?:#{1,6}|>|[-*_]{3,})\\s?", with: "", options: .regularExpression)
        cleaned = cleaned.replacingOccurrences(of: "(?m)^\\s*(?:[-*]|\\d+\\.)\\s+", with: "", options: .regularExpression)
        cleaned = cleaned.replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
        cleaned = cleaned.trimmingCharacters(in: .whitespacesAndNewlines)

        if cleaned.count > maxChars {
            return String(cleaned.prefix(max(0, maxChars - 3))).trimmingCharacters(in: .whitespacesAndNewlines) + "..."
        }
        return cleaned
    }

    /// Brief spoken synthesis (1-2 key sentences) instead of reading long agent replies verbatim.
    public static func summarizeForSpeech(_ markdown: String, maxChars: Int = 220) -> String {
        let plain = plainText(markdown, maxChars: max(maxChars * 3, 600))
        guard !plain.isEmpty else { return "" }
        guard plain.count > maxChars else { return plain }

        let sentences = plain
            .replacingOccurrences(of: "([.!?])\\s+", with: "$1\n", options: .regularExpression)
            .split(separator: "\n")
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }

        guard let first = sentences.first else {
            return String(plain.prefix(max(0, maxChars - 3))).trimmingCharacters(in: .whitespacesAndNewlines) + "..."
        }

        var result = first
        if sentences.count > 1 {
            let candidate = "\(result) \(sentences[1])"
            if candidate.count <= maxChars {
                result = candidate
            }
        }
        if result.count > maxChars {
            return String(result.prefix(max(0, maxChars - 3))).trimmingCharacters(in: .whitespacesAndNewlines) + "..."
        }
        return result
    }
}
