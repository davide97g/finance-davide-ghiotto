import Foundation
import Security

/// Talks to the same Hono API the web app uses.
///
/// The web app rides on the httpOnly `fin_session` cookie. Natively we read
/// that cookie once at login, keep the JWT in the Keychain and send it as
/// `Authorization: Bearer`, which `readSession` in `backend/src/lib/auth.ts`
/// already accepts. No cookie jar, so nothing goes stale behind our back.
final class APIClient: @unchecked Sendable {
    static let shared = APIClient()
    static let defaultServer = "https://finance.davideghiotto.it"
    static let serverKey = "serverURL"

    /// Rides on writes so the server stamps change events with our origin
    /// and the SSE echo of our own write can be skipped.
    let clientId = UUID().uuidString

    private var session: URLSession
    private let decoder = JSONDecoder()
    private let encoder = JSONEncoder()

    private init() {
        let config = URLSessionConfiguration.default
        config.httpCookieStorage = nil
        config.httpShouldSetCookies = false
        // Fail fast offline: the outbox retries, a request must not hang for minutes.
        config.timeoutIntervalForRequest = 15
        config.waitsForConnectivity = false
        session = URLSession(configuration: config)
    }

    #if DEBUG
    /// Unit tests route every request through a stub protocol.
    func installTestProtocol(_ protocolClass: AnyClass) {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [protocolClass]
        config.httpCookieStorage = nil
        config.httpShouldSetCookies = false
        session = URLSession(configuration: config)
    }
    #endif

    var server: String {
        let value = UserDefaults.standard.string(forKey: Self.serverKey)?.trimmingCharacters(in: .whitespaces) ?? ""
        return value.isEmpty ? Self.defaultServer : value.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
    }

    var token: String? { Keychain.read() }
    var hasToken: Bool { token != nil }

    func url(_ path: String) -> URL {
        URL(string: "\(server)/api\(path)")!
    }

    func request(_ method: String, _ path: String, body: Data? = nil) -> URLRequest {
        var request = URLRequest(url: url(path))
        request.httpMethod = method
        request.setValue(clientId, forHTTPHeaderField: "X-Client-Id")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        if let token { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        if let body {
            request.httpBody = body
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        return request
    }

    @discardableResult
    private func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        let (data, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse else { throw APIError.network }
        guard (200..<300).contains(http.statusCode) else {
            let message = (try? JSONDecoder().decode([String: AnyDecodable].self, from: data))?["error"]?.string
            throw APIError.http(http.statusCode, message)
        }
        return (data, http)
    }

    func get<T: Decodable>(_ path: String) async throws -> T {
        let (data, _) = try await send(request("GET", path))
        return try decoder.decode(T.self, from: data)
    }

    func post<T: Decodable, B: Encodable>(_ path: String, _ body: B) async throws -> T {
        let (data, _) = try await send(request("POST", path, body: try encoder.encode(body)))
        return try decoder.decode(T.self, from: data)
    }

    func put<T: Decodable, B: Encodable>(_ path: String, _ body: B) async throws -> T {
        let (data, _) = try await send(request("PUT", path, body: try encoder.encode(body)))
        return try decoder.decode(T.self, from: data)
    }

    func patch<T: Decodable, B: Encodable>(_ path: String, _ body: B) async throws -> T {
        let (data, _) = try await send(request("PATCH", path, body: try encoder.encode(body)))
        return try decoder.decode(T.self, from: data)
    }

    func delete(_ path: String) async throws {
        try await send(request("DELETE", path))
    }

    // MARK: Auth

    func login(email: String, password: String) async throws -> AppUser {
        struct Credentials: Encodable { let email: String; let password: String }
        let body = try encoder.encode(Credentials(email: email, password: password))
        var req = request("POST", "/auth/login", body: body)
        req.setValue(nil, forHTTPHeaderField: "Authorization")
        let (data, http) = try await send(req)

        let headers = http.allHeaderFields.reduce(into: [String: String]()) { acc, pair in
            if let key = pair.key as? String, let value = pair.value as? String { acc[key] = value }
        }
        let cookies = HTTPCookie.cookies(withResponseHeaderFields: headers, for: http.url ?? url("/auth/login"))
        guard let jwt = cookies.first(where: { $0.name == "fin_session" })?.value else {
            throw APIError.http(500, "The server did not return a session")
        }
        Keychain.save(jwt)
        return try decoder.decode(AppUser.self, from: data)
    }

    func me() async throws -> AppUser { try await get("/auth/me") }

    func logout() {
        Keychain.delete()
    }
}

enum APIError: LocalizedError {
    case network
    case http(Int, String?)

    var status: Int? { if case let .http(code, _) = self { return code }; return nil }

    var errorDescription: String? {
        switch self {
        case .network: return "Can't reach the server."
        case .http(401, _): return "Wrong email or password."
        case let .http(429, message): return message.map { $0.prefix(1).uppercased() + $0.dropFirst() + "." } ?? "Too many attempts. Try again later."
        case let .http(code, message): return message ?? "Request failed (\(code))."
        }
    }
}

/// Just enough JSON to read `{ "error": "…" }` bodies.
struct AnyDecodable: Decodable {
    let string: String?
    init(from decoder: Decoder) throws {
        string = try? decoder.singleValueContainer().decode(String.self)
    }
}

enum Keychain {
    private static let service = "it.davideghiotto.finance"
    private static let account = "session"

    private static var query: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: service,
         kSecAttrAccount as String: account]
    }

    static func save(_ value: String) {
        delete()
        var attributes = query
        attributes[kSecValueData as String] = Data(value.utf8)
        attributes[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(attributes as CFDictionary, nil)
    }

    static func read() -> String? {
        var q = query
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var item: CFTypeRef?
        guard SecItemCopyMatching(q as CFDictionary, &item) == errSecSuccess,
              let data = item as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }

    static func delete() {
        SecItemDelete(query as CFDictionary)
    }
}
