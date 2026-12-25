import AipaCore
import AVFoundation
import Foundation

/// Transcribes recordings of any length (up to 30+ minutes) reliably by splitting
/// long `.m4a` files into 90-second segments so each segment finishes well within
/// the broker's local Whisper timeout.
enum AudioTranscriptionHelper {
    private static let chunkDurationSeconds: Double = 90
    private static let splitThresholdSeconds: Double = 105

    static func transcribeLongAudio(
        fileURL: URL,
        client: AipaBrokerClient,
        language: String = "es",
        onProgress: @MainActor @escaping (String) -> Void
    ) async throws -> String {
        let asset = AVURLAsset(url: fileURL)
        let duration = try await asset.load(.duration).seconds
        guard duration.isFinite && duration > splitThresholdSeconds else {
            await onProgress("Transcribiendo audio...")
            let res = try await client.transcribeAudio(fileURL: fileURL, language: language)
            return res.text.trimmingCharacters(in: .whitespacesAndNewlines)
        }

        let totalChunks = Int(ceil(duration / chunkDurationSeconds))
        var parts: [String] = []
        parts.reserveCapacity(totalChunks)

        for idx in 0..<totalChunks {
            let startSec = Double(idx) * chunkDurationSeconds
            let endSec = min(duration, startSec + chunkDurationSeconds)
            await onProgress("Transcribiendo parte \(idx + 1)/\(totalChunks)...")

            guard let chunkURL = await exportChunk(
                asset: asset,
                startSeconds: startSec,
                endSeconds: endSec
            ) else {
                throw AipaError.decodingError("No se pudo preparar la parte \(idx + 1)/\(totalChunks) del audio.")
            }
            defer { try? FileManager.default.removeItem(at: chunkURL) }

            let res = try await client.transcribeAudio(fileURL: chunkURL, language: language)
            let cleaned = res.text.trimmingCharacters(in: .whitespacesAndNewlines)
            if !cleaned.isEmpty {
                parts.append(cleaned)
            }
        }

        return parts.joined(separator: " ")
    }

    private static func exportChunk(
        asset: AVURLAsset,
        startSeconds: Double,
        endSeconds: Double
    ) async -> URL? {
        guard let exporter = AVAssetExportSession(asset: asset, presetName: AVAssetExportPresetAppleM4A) else {
            return nil
        }
        let outputURL = FileManager.default.temporaryDirectory
            .appendingPathComponent("aipa-chunk-\(UUID().uuidString).m4a")
        let start = CMTime(seconds: startSeconds, preferredTimescale: 600)
        let duration = CMTime(seconds: max(0.5, endSeconds - startSeconds), preferredTimescale: 600)
        exporter.outputURL = outputURL
        exporter.outputFileType = .m4a
        exporter.timeRange = CMTimeRange(start: start, duration: duration)
        await exporter.export()
        return exporter.status == .completed ? outputURL : nil
    }
}
