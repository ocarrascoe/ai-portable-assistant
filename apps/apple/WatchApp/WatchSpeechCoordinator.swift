import AVFAudio
import Foundation

func watchSanitizeSpeechText(_ raw: String, maxChars: Int = 240) -> String {
    guard maxChars > 0 else { return "" }
    var cleaned = raw

    cleaned = cleaned.replacingOccurrences(
        of: "```[\\s\\S]*?```",
        with: " codigo omitido ",
        options: .regularExpression
    )
    cleaned = cleaned.replacingOccurrences(
        of: "https?://\\S+",
        with: " enlace ",
        options: .regularExpression
    )
    for token in ["**", "__", "`", "#", ">", "|"] {
        cleaned = cleaned.replacingOccurrences(of: token, with: " ")
    }
    cleaned = cleaned.replacingOccurrences(
        of: "\\s+",
        with: " ",
        options: .regularExpression
    ).trimmingCharacters(in: .whitespacesAndNewlines)

    guard !cleaned.isEmpty else { return "" }
    guard cleaned.count > maxChars else { return cleaned }

    let prefixSlice = cleaned.prefix(maxChars)
    if let lastSpace = prefixSlice.lastIndex(of: " "),
       cleaned.distance(from: prefixSlice.startIndex, to: lastSpace) > maxChars / 2 {
        return String(prefixSlice[..<lastSpace]).trimmingCharacters(in: .whitespacesAndNewlines)
    }
    return String(prefixSlice).trimmingCharacters(in: .whitespacesAndNewlines)
}

@MainActor
final class WatchSpeechCoordinator: NSObject, ObservableObject {
    @Published private(set) var isSpeaking: Bool = false

    private let synthesizer = AVSpeechSynthesizer()

    override init() {
        super.init()
        synthesizer.delegate = self
    }

    func speak(_ rawText: String) {
        let message = watchSanitizeSpeechText(rawText)
        guard !message.isEmpty else { return }
        if synthesizer.isSpeaking {
            synthesizer.stopSpeaking(at: .immediate)
        }
        #if os(watchOS)
        let audioSession = AVAudioSession.sharedInstance()
        try? audioSession.setCategory(.playback, mode: .spokenAudio, options: [.duckOthers])
        try? audioSession.setActive(true)
        #endif
        let utterance = AVSpeechUtterance(string: message)
        utterance.voice = AVSpeechSynthesisVoice(language: "es-ES")
        utterance.rate = AVSpeechUtteranceDefaultSpeechRate * 1.04
        isSpeaking = true
        synthesizer.speak(utterance)
    }

    func stopSpeaking() {
        if synthesizer.isSpeaking {
            synthesizer.stopSpeaking(at: .immediate)
        }
        finishAudioSession()
    }

    private func finishAudioSession() {
        isSpeaking = false
        #if os(watchOS)
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        #endif
    }
}

extension WatchSpeechCoordinator: AVSpeechSynthesizerDelegate {
    nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        Task { @MainActor in
            self.finishAudioSession()
        }
    }

    nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
        Task { @MainActor in
            self.isSpeaking = false
        }
    }
}
