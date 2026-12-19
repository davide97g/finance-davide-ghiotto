import Foundation

/// Reads `/api/events` (SSE). The server only says *which* collection changed;
/// the store re-reads it. Reconnects with backoff until stopped.
final class EventStream: @unchecked Sendable {
    private let onChange: @Sendable (String) -> Void
    private var task: Task<Void, Never>?

    init(onChange: @escaping @Sendable (String) -> Void) {
        self.onChange = onChange
    }

    func start() {
        guard task == nil else { return }
        task = Task.detached(priority: .utility) { [onChange] in
            var delay: UInt64 = 1
            let config = URLSessionConfiguration.default
            config.httpCookieStorage = nil
            config.httpShouldSetCookies = false
            config.timeoutIntervalForRequest = 90   // server pings every 25s
            config.timeoutIntervalForResource = .infinity
            let session = URLSession(configuration: config)

            while !Task.isCancelled {
                do {
                    var request = APIClient.shared.request("GET", "/events")
                    request.setValue("text/event-stream", forHTTPHeaderField: "Accept")
                    let (bytes, response) = try await session.bytes(for: request)
                    guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw APIError.network }
                    delay = 1

                    var event = ""
                    for try await line in bytes.lines {
                        if line.hasPrefix("event:") {
                            event = line.dropFirst(6).trimmingCharacters(in: .whitespaces)
                        } else if line.hasPrefix("data:"), event == "change" {
                            let json = Data(line.dropFirst(5).utf8)
                            if let payload = try? JSONDecoder().decode(Payload.self, from: json),
                               payload.origin != APIClient.shared.clientId {
                                onChange(payload.collection)
                            }
                        }
                    }
                } catch {
                    if Task.isCancelled { break }
                }
                try? await Task.sleep(nanoseconds: delay * 1_000_000_000)
                delay = min(delay * 2, 30)
            }
            session.invalidateAndCancel()
        }
    }

    func stop() {
        task?.cancel()
        task = nil
    }

    private struct Payload: Decodable {
        let collection: String
        let origin: String?
    }
}
