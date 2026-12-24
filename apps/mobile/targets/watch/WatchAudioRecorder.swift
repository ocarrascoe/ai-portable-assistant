import AVFoundation
import Foundation
import WatchKit

@MainActor
final class WatchAudioRecorder: NSObject, ObservableObject {
    @Published var isRecording = false
    @Published var lastError: String?

    private var recorder: AVAudioRecorder?
    private var currentFileURL: URL?
    private var extendedSession: WKExtendedRuntimeSession?
    private var recordingGeneration = UUID()

    func toggleRecording() async -> URL? {
        if isRecording {
            return stopRecording()
        }
        await startRecording()
        return nil
    }

    func startRecording() async {
        let generation = UUID()
        recordingGeneration = generation
        lastError = nil
        let session = AVAudioSession.sharedInstance()
        do {
            try session.setCategory(.record, mode: .default)
            try session.setActive(true)
            let granted: Bool
            if #available(watchOS 10.0, *) {
                granted = await AVAudioApplication.requestRecordPermission()
            } else {
                granted = await withCheckedContinuation { cont in
                    session.requestRecordPermission { ok in cont.resume(returning: ok) }
                }
            }
            guard recordingGeneration == generation else { return }
            guard granted else {
                lastError = "Permiso de microfono denegado."
                return
            }

            let fileURL = FileManager.default.temporaryDirectory
                .appendingPathComponent("watch-note-\(Int(Date().timeIntervalSince1970)).m4a")
            let settings: [String: Any] = [
                AVFormatIDKey: Int(kAudioFormatMPEG4AAC),
                AVSampleRateKey: 16000,
                AVNumberOfChannelsKey: 1,
                AVEncoderAudioQualityKey: AVAudioQuality.medium.rawValue,
            ]
            let rec = try AVAudioRecorder(url: fileURL, settings: settings)
            rec.prepareToRecord()
            rec.record()
            recorder = rec
            currentFileURL = fileURL
            isRecording = true
            startExtendedSessionIfNeeded()
        } catch {
            stopExtendedSession()
            lastError = "No se pudo iniciar microfono: \(error.localizedDescription)"
            isRecording = false
        }
    }

    func stopRecording() -> URL? {
        recordingGeneration = UUID()
        recorder?.stop()
        recorder = nil
        isRecording = false
        stopExtendedSession()
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        let url = currentFileURL
        currentFileURL = nil
        return url
    }

    private func startExtendedSessionIfNeeded() {
        if let active = extendedSession, active.state == .running || active.state == .scheduled {
            return
        }
        let runtime = WKExtendedRuntimeSession()
        runtime.delegate = self
        runtime.start()
        extendedSession = runtime
    }

    private func stopExtendedSession() {
        guard let runtime = extendedSession else { return }
        if runtime.state == .running || runtime.state == .scheduled {
            runtime.invalidate()
        }
        extendedSession = nil
    }
}

extension WatchAudioRecorder: WKExtendedRuntimeSessionDelegate {
    nonisolated func extendedRuntimeSessionDidStart(_ extendedRuntimeSession: WKExtendedRuntimeSession) {}

    nonisolated func extendedRuntimeSessionWillExpire(_ extendedRuntimeSession: WKExtendedRuntimeSession) {
        Task { @MainActor in
            self.extendedSession = nil
        }
    }

    nonisolated func extendedRuntimeSession(
        _ extendedRuntimeSession: WKExtendedRuntimeSession,
        didInvalidateWith reason: WKExtendedRuntimeSessionInvalidationReason,
        error: Error?
    ) {
        Task { @MainActor in
            self.extendedSession = nil
        }
    }
}
