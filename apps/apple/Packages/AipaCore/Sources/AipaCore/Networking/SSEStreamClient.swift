import Foundation

/// Resilient Server-Sent Events stream with exponential-backoff reconnection (`1.5s -> 10s`).
public enum SSEStreamClient {
    public static func events(for client: AipaBrokerClient) -> AsyncStream<StateStreamEvent> {
        AsyncStream { continuation in
            let task = Task {
                var retryNanoseconds: UInt64 = 1_500_000_000
                let maxRetryNanoseconds: UInt64 = 10_000_000_000

                let config = URLSessionConfiguration.default
                config.timeoutIntervalForRequest = 300
                config.timeoutIntervalForResource = 3_600
                let streamSession = URLSession(configuration: config)
                defer { streamSession.invalidateAndCancel() }

                while !Task.isCancelled {
                    do {
                        let url = try client.stateStreamURL()
                        var req = URLRequest(url: url)
                        req.httpMethod = "GET"
                        req.setValue("text/event-stream", forHTTPHeaderField: "Accept")
                        req.setValue(client.deviceId, forHTTPHeaderField: "X-Device-Id")
                        if !client.token.isEmpty {
                            req.setValue(client.token, forHTTPHeaderField: "X-Aipa-Token")
                        }

                        let (bytes, response) = try await streamSession.bytes(for: req)
                        if let http = response as? HTTPURLResponse, !(200...299).contains(http.statusCode) {
                            throw AipaError.httpError(statusCode: http.statusCode, message: "SSE failed")
                        }

                        retryNanoseconds = 1_500_000_000
                        var dataLines: [String] = []
                        let decoder = JSONDecoder()

                        for try await line in bytes.lines {
                            if Task.isCancelled { break }
                            if line.isEmpty {
                                if !dataLines.isEmpty {
                                    let joined = dataLines.joined(separator: "\n")
                                    dataLines.removeAll(keepingCapacity: true)
                                    if let data = joined.data(using: .utf8),
                                       let event = try? decoder.decode(StateStreamEvent.self, from: data) {
                                        continuation.yield(event)
                                    }
                                }
                                continue
                            }
                            if line.hasPrefix("data:") {
                                let payload = line.dropFirst(5).trimmingCharacters(in: .whitespaces)
                                if !payload.isEmpty {
                                    dataLines.append(payload)
                                }
                            }
                        }
                    } catch {
                        if Task.isCancelled { break }
                    }

                    try? await Task.sleep(nanoseconds: retryNanoseconds)
                    retryNanoseconds = min(retryNanoseconds * 2, maxRetryNanoseconds)
                }
                continuation.finish()
            }

            continuation.onTermination = { _ in
                task.cancel()
            }
        }
    }
}
