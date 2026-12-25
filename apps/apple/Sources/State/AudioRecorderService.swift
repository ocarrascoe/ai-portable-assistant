import AVFoundation
import Foundation
import Observation
#if canImport(UIKit)
import UIKit
#endif

@Observable
@MainActor
public final class AudioRecorderService {
    public var isRecording = false
    public var isTranscribing = false
    public var transcriptionProgress: String?
    public var recordingStartedAt: Date?
    public var lastSavedRecordingURL: URL?
    public var errorText: String?

    @ObservationIgnored private var recorder: AVAudioRecorder?
    @ObservationIgnored private var currentURL: URL?
    @ObservationIgnored private var recordingGeneration = UUID()

    public init() {}

    public func startRecording() async -> Bool {
        let generation = UUID()
        recordingGeneration = generation
        errorText = nil
        #if os(iOS)
        let allowed = await AVAudioApplication.requestRecordPermission()
        guard recordingGeneration == generation else { return false }
        guard allowed else {
            errorText = "Activa el permiso de microfono en Ajustes."
            return false
        }
        do {
            let audioSession = AVAudioSession.sharedInstance()
            try audioSession.setCategory(
                .playAndRecord,
                mode: .default,
                options: [.defaultToSpeaker, .allowBluetoothHFP]
            )
            try audioSession.setActive(true)
        } catch {
            errorText = error.localizedDescription
            return false
        }
        #endif

        let url = makePersistentRecordingURL()
        let settings: [String: Any] = [
            AVFormatIDKey: Int(kAudioFormatMPEG4AAC),
            AVSampleRateKey: 16_000,
            AVNumberOfChannelsKey: 1,
            AVEncoderBitRateKey: 32_000,
            AVEncoderAudioQualityKey: AVAudioQuality.high.rawValue,
        ]
        do {
            let rec = try AVAudioRecorder(url: url, settings: settings)
            rec.prepareToRecord()
            guard rec.record() else {
                errorText = "No se pudo iniciar la grabacion."
                return false
            }
            recorder = rec
            currentURL = url
            recordingStartedAt = Date()
            isRecording = true
            updateIdleTimer()
            return true
        } catch {
            errorText = error.localizedDescription
            return false
        }
    }

    public func stopRecordingURL() -> URL? {
        recorder?.stop()
        recorder = nil
        isRecording = false
        recordingStartedAt = nil
        let url = currentURL
        currentURL = nil
        if let url {
            lastSavedRecordingURL = url
        }
        updateIdleTimer()
        return url
    }

    public func cancelRecording() {
        recordingGeneration = UUID()
        recorder?.stop()
        recorder = nil
        isRecording = false
        recordingStartedAt = nil
        transcriptionProgress = nil
        if let url = currentURL {
            try? FileManager.default.removeItem(at: url)
            currentURL = nil
        }
        updateIdleTimer()
    }

    public func setTranscribing(_ active: Bool, progress: String? = nil) {
        isTranscribing = active
        transcriptionProgress = active ? progress : nil
        updateIdleTimer()
    }

    public func deleteSavedRecording(_ url: URL) {
        try? FileManager.default.removeItem(at: url)
        if lastSavedRecordingURL == url {
            lastSavedRecordingURL = nil
        }
    }

    private func updateIdleTimer() {
        #if canImport(UIKit) && os(iOS)
        UIApplication.shared.isIdleTimerDisabled = isRecording || isTranscribing
        #endif
    }

    private func makePersistentRecordingURL() -> URL {
        let base = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first
            ?? FileManager.default.temporaryDirectory
        let dir = base.appendingPathComponent("aipa_pending_voice", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir.appendingPathComponent("aipa-voice-\(UUID().uuidString).m4a")
    }
}
