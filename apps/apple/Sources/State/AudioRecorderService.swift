import AVFoundation
import Foundation
import Observation

@Observable
@MainActor
public final class AudioRecorderService {
    public var isRecording = false
    public var isTranscribing = false
    public var recordingStartedAt: Date?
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
            try audioSession.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker])
            try audioSession.setActive(true)
        } catch {
            errorText = error.localizedDescription
            return false
        }
        #endif

        let url = FileManager.default.temporaryDirectory.appendingPathComponent("aipa-voice-\(UUID().uuidString).m4a")
        let settings: [String: Any] = [
            AVFormatIDKey: Int(kAudioFormatMPEG4AAC),
            AVSampleRateKey: 16_000,
            AVNumberOfChannelsKey: 1,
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
        return url
    }

    public func cancelRecording() {
        recordingGeneration = UUID()
        recorder?.stop()
        recorder = nil
        isRecording = false
        recordingStartedAt = nil
        if let url = currentURL {
            try? FileManager.default.removeItem(at: url)
            currentURL = nil
        }
    }
}
