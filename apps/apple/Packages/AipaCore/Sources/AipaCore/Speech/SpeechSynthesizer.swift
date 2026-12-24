import AVFoundation
import Foundation

@MainActor
public final class SpeechSynthesizer {
    public static let shared = SpeechSynthesizer()

    private let synthesizer = AVSpeechSynthesizer()
    private var cachedSpanishVoiceId: String?
    private var didResolveVoice = false

    public init() {}

    public func preferredSpanishVoice() -> AVSpeechSynthesisVoice? {
        if !didResolveVoice {
            didResolveVoice = true
            cachedSpanishVoiceId = Self.pickBestSpanishVoiceId(from: AVSpeechSynthesisVoice.speechVoices())
        }
        if let id = cachedSpanishVoiceId, let voice = AVSpeechSynthesisVoice(identifier: id) {
            return voice
        }
        return AVSpeechSynthesisVoice(language: "es-ES")
    }

    public func activeVoiceDescription() -> String {
        guard let voice = preferredSpanishVoice() else { return "Por defecto" }
        let tier: String
        switch voice.quality {
        case .premium: tier = "Premium"
        case .enhanced: tier = "Enhanced"
        default: tier = "Estandar"
        }
        return "\(voice.name) (\(voice.language), \(tier))"
    }

    public func speakConcise(_ markdown: String, maxChars: Int = 220, rate: Float = 0.51) {
        let brief = MarkdownSpeech.summarizeForSpeech(markdown, maxChars: maxChars)
        guard !brief.isEmpty else { return }
        stop()
        let utterance = AVSpeechUtterance(string: brief)
        utterance.voice = preferredSpanishVoice()
        utterance.rate = rate
        utterance.pitchMultiplier = 1.0
        synthesizer.speak(utterance)
    }

    public func stop() {
        if synthesizer.isSpeaking {
            synthesizer.stopSpeaking(at: .immediate)
        }
    }

    private static func pickBestSpanishVoiceId(from voices: [AVSpeechSynthesisVoice]) -> String? {
        var best: AVSpeechSynthesisVoice?
        var bestScore = -1
        for voice in voices {
            let lang = voice.language.lowercased()
            guard lang.hasPrefix("es") else { continue }
            var score = lang == "es-es" ? 20 : 10
            switch voice.quality {
            case .premium: score += 200
            case .enhanced: score += 100
            default: break
            }
            let lowerName = voice.name.lowercased()
            if lowerName.contains("monica") || lowerName.contains("jorge") || lowerName.contains("paulina") || lowerName.contains("siri") {
                score += 15
            }
            if score > bestScore {
                bestScore = score
                best = voice
            }
        }
        return best?.identifier
    }
}
