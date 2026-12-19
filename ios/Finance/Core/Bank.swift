import Foundation
import SwiftUI

// Read-only bank feeds (Enable Banking), served by `backend/src/routes/bank.ts`.
// The phone never talks to a bank: it reads what the server synced, imports
// or links inbox movements, and leaves consent to the web page.

struct BankSession: Codable, Identifiable, Hashable {
    let id: String
    let aspspName: String
    let aspspCountry: String
    let status: String
    let validUntil: String

    var expiry: Date? { BankDates.timestamp(validUntil) }
    var isValid: Bool { status == "AUTHORIZED" && (expiry ?? .distantPast) > .now }
}

struct BankAccount: Codable, Identifiable, Hashable {
    let id: String
    let sessionId: String?
    let aspspName: String
    let name: String?
    let iban: String?
    let currency: String?
    let enabled: Bool
    let balance: Double?
    let balanceAt: String?
    let lastSyncAt: String?
    let lastSyncError: String?

    var last4: String? { iban.map { String($0.filter { !$0.isWhitespace }.suffix(4)) } }
    var label: String { "\(Bank.short(aspspName))\(last4.map { " ·\($0)" } ?? "")" }
}

struct BankStatus: Codable, Hashable {
    var redirectUrl: String?
    var inbox: Int
    var sessions: [BankSession]
    var accounts: [BankAccount]

    /// Consent state per bank: the newest session with that name.
    func session(for aspspName: String) -> BankSession? { sessions.first { $0.aspspName == aspspName } }

    var banks: [String] {
        var seen = Set<String>()
        return accounts.map(\.aspspName).filter { seen.insert($0).inserted }
    }

    /// Banks whose consent lapsed or lapses within 14 days.
    var consentWarnings: [(bank: String, session: BankSession?)] {
        banks.compactMap { bank in
            let session = session(for: bank)
            guard let session, session.isValid else { return (bank, session) }
            let soon = (session.expiry ?? .distantFuture) < .now.addingTimeInterval(14 * 86_400)
            return soon ? (bank, session) : nil
        }
    }

    var euroBalance: Double {
        accounts.filter { $0.enabled && ($0.currency ?? "EUR") == "EUR" }.compactMap(\.balance).reduce(0, +)
    }

    var lastSync: Date? { accounts.compactMap { $0.lastSyncAt.flatMap(BankDates.timestamp) }.max() }
}

enum MovementStatus: String, Codable, Hashable { case new, imported, dismissed }

/// A row of `GET /bank/movements` (the month view).
struct BankMovement: Codable, Identifiable, Hashable {
    let id: String
    let accountId: String
    let aspspName: String
    let accountName: String?
    let iban: String?
    let date: String
    let amount: Double
    let currency: String
    let type: TransactionType
    let counterparty: String?
    let description: String
    var status: MovementStatus
    var transactionId: String?
    var category: String?

    var payee: String { (counterparty?.isEmpty == false ? counterparty : nil) ?? description }
    var signed: Double { type == .expense ? -amount : amount }
    var isEuro: Bool { currency == "EUR" }
}

struct MovementsPage: Codable, Hashable {
    struct Totals: Codable, Hashable { let `in`: Double; let out: Double }
    let month: String
    let totals: Totals
    var movements: [BankMovement]
}

/// A row of `GET /bank/transactions` (the inbox).
struct InboxMovement: Codable, Identifiable, Hashable {
    let id: String
    let accountId: String
    let aspspName: String
    let accountName: String?
    let date: String
    let amount: Double
    let currency: String
    let type: TransactionType
    let counterparty: String?
    let description: String
    let status: MovementStatus
    let transactionId: String?
    let suggestedCategory: String?
    let match: Transaction?

    var payee: String { (counterparty?.isEmpty == false ? counterparty : nil) ?? description }
}

enum BankDates {
    private static let fractional: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f
    }()
    private static let plain = ISO8601DateFormatter()

    static func timestamp(_ text: String) -> Date? { fractional.date(from: text) ?? plain.date(from: text) }
}

enum Bank {
    static func short(_ aspsp: String) -> String {
        let lower = aspsp.lowercased()
        if lower.contains("intesa") { return "Intesa" }
        if lower.contains("revolut") { return "Revolut" }
        if lower.contains("trade republic") { return "Trade Republic" }
        return aspsp
    }

    static func color(_ aspsp: String) -> Color {
        switch short(aspsp) {
        case "Intesa": return Color(hex: "#0b7a3e")
        case "Revolut": return Color(hex: "#0666eb")
        case "Trade Republic": return Color(hex: "#6b7280")
        default: return Theme.violet
        }
    }

    static func monthParam(_ month: MonthKey) -> String { String(format: "%04d-%02d", month.year, month.month) }
}

/// Bank state for the UI. Online only for actions (they hit the bank's data
/// on the server); the last status and month pages are cached on disk so the
/// screen still shows something offline.
@MainActor @Observable
final class BankStore {
    static let shared = BankStore()

    enum Availability: Codable { case unknown, off, on }

    private(set) var availability: Availability = .unknown
    private(set) var status: BankStatus?
    private(set) var pages: [String: MovementsPage] = [:]
    private(set) var inbox: [InboxMovement] = []
    private(set) var dismissed: [InboxMovement] = []
    private(set) var isSyncing = false
    private(set) var isLoading = false

    private let api = APIClient.shared
    private var demo = false

    init() { restore() }

    private var app: AppStore { AppStore.shared }

    // MARK: Cache

    private struct Cache: Codable {
        var availability: Availability
        var status: BankStatus?
        var pages: [String: MovementsPage]
        var inbox: [InboxMovement]?
    }

    private static var cacheURL: URL? {
        FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: SnapshotStore.appGroup)?
            .appendingPathComponent("Library/Application Support/bank.json")
    }

    private func restore() {
        guard let url = Self.cacheURL, let data = try? Data(contentsOf: url),
              let cache = try? JSONDecoder().decode(Cache.self, from: data) else { return }
        availability = cache.availability
        status = cache.status
        pages = cache.pages
        inbox = cache.inbox ?? []
    }

    private func persist() {
        guard !demo, let url = Self.cacheURL else { return }
        // Keep the last few months only.
        let recent = Dictionary(uniqueKeysWithValues: pages.keys.sorted().suffix(4).map { ($0, pages[$0]!) })
        let cache = Cache(availability: availability, status: status, pages: recent, inbox: inbox)
        Task.detached(priority: .utility) {
            guard let data = try? JSONEncoder().encode(cache) else { return }
            try? FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            try? data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        }
    }

    func wipe() {
        availability = .unknown
        status = nil
        pages = [:]
        inbox = []
        dismissed = []
        if let url = Self.cacheURL { try? FileManager.default.removeItem(at: url) }
    }

    // MARK: Reads

    /// 503 means the server has no Enable Banking keys: the feature is off.
    private func guarded<T>(_ work: () async throws -> T) async -> T? {
        guard !demo else { return nil }
        do {
            let value = try await work()
            if availability != .on { availability = .on }
            return value
        } catch let error as APIError where error.status == 503 {
            availability = .off
            persist()
            return nil
        } catch {
            if !AppStore.isNetwork(error), (error as? APIError)?.status != 401,
               !(error is CancellationError), (error as? URLError)?.code != .cancelled {
                app.show(.error(error.localizedDescription))
            }
            return nil
        }
    }

    func loadStatus() async {
        guard let fresh: BankStatus = await guarded({ try await api.get("/bank/status") }) else { return }
        status = fresh
        persist()
    }

    func loadMonth(_ month: MonthKey, account: String? = nil, query: String = "") async {
        var items = [URLQueryItem(name: "month", value: Bank.monthParam(month))]
        if let account { items.append(URLQueryItem(name: "account", value: account)) }
        let q = query.trimmingCharacters(in: .whitespaces)
        if !q.isEmpty { items.append(URLQueryItem(name: "q", value: q)) }
        var components = URLComponents()
        components.queryItems = items
        let path = "/bank/movements\(components.string ?? "")"
        isLoading = true
        defer { isLoading = false }
        guard let page: MovementsPage = await guarded({ try await api.get(path) }) else { return }
        pages[Self.key(month, account: account, query: q)] = page
        persist()
    }

    func page(_ month: MonthKey, account: String?, query: String) -> MovementsPage? {
        pages[Self.key(month, account: account, query: query.trimmingCharacters(in: .whitespaces))]
    }

    private static func key(_ month: MonthKey, account: String?, query: String) -> String {
        "\(Bank.monthParam(month))|\(account ?? "")|\(query.lowercased())"
    }

    func loadInbox() async {
        guard let rows: [InboxMovement] = await guarded({ try await api.get("/bank/transactions?status=new") }) else { return }
        inbox = rows
        if var current = status { current.inbox = rows.count; status = current }
        persist()
    }

    func loadDismissed() async {
        guard let rows: [InboxMovement] = await guarded({ try await api.get("/bank/transactions?status=dismissed") }) else { return }
        dismissed = rows
    }

    /// Everything the Bank screen shows; also the SSE "bank" handler.
    func refresh(month: MonthKey? = nil) async {
        await loadStatus()
        guard availability == .on else { return }
        async let inboxLoad: Void = loadInbox()
        if let month { await loadMonth(month) }
        _ = await inboxLoad
    }

    func changed() async {
        await loadStatus()
        guard availability == .on else { return }
        await loadInbox()
        let months = Set(pages.keys.compactMap { $0.split(separator: "|").first.map(String.init) })
        for key in months.sorted().suffix(2) {
            let parts = key.split(separator: "-").compactMap { Int($0) }
            if parts.count == 2 { await loadMonth(MonthKey(year: parts[0], month: parts[1])) }
        }
    }

    // MARK: Actions

    private var canAct: Bool {
        if demo { return true }
        guard app.isOnline else {
            app.show(.info("Bank actions need a connection"))
            Haptics.error()
            return false
        }
        return true
    }

    func sync() async {
        guard canAct, !isSyncing else { return }
        isSyncing = true
        defer { isSyncing = false }
        struct Result: Decodable { let accounts: Int; let added: Int }
        struct Empty: Encodable {}
        guard let result: Result = await guarded({ try await api.post("/bank/sync", Empty()) }) else { return }
        Haptics.success()
        app.show(.success(result.added == 0 ? "Up to date" : "\(result.added) new movement\(result.added == 1 ? "" : "s")"))
        await changed()
    }

    @discardableResult
    func importMovement(_ movement: InboxMovement, category: String, description: String, tag: String?) async -> Bool {
        guard canAct else { return false }
        struct Body: Encodable { let category: String; let description: String; let tag: String? }
        let body = Body(category: category, description: description, tag: tag)
        if demo { removeFromInbox(movement.id); return true }
        guard let saved: Transaction = await guarded({
            try await api.post("/bank/transactions/\(Self.escape(movement.id))/import", body)
        }) else { return false }
        removeFromInbox(movement.id)
        app.adoptExternal(saved)
        markImported(movement.id, transactionId: saved.id, category: category)
        Haptics.success()
        return true
    }

    @discardableResult
    func link(_ movement: InboxMovement, to transaction: Transaction) async -> Bool {
        guard canAct else { return false }
        struct Body: Encodable { let transactionId: String }
        struct OK: Decodable { let ok: Bool }
        if !demo {
            guard let _: OK = await guarded({
                try await api.post("/bank/transactions/\(Self.escape(movement.id))/link", Body(transactionId: transaction.id))
            }) else { return false }
        }
        removeFromInbox(movement.id)
        markImported(movement.id, transactionId: transaction.id, category: transaction.category)
        Haptics.success()
        return true
    }

    func setStatus(_ ids: [String], to status: MovementStatus) async {
        guard canAct, !ids.isEmpty else { return }
        struct Body: Encodable { let ids: [String]; let status: MovementStatus }
        struct Updated: Decodable { let updated: Int }
        if !demo {
            guard let _: Updated = await guarded({ try await api.post("/bank/transactions/status", Body(ids: ids, status: status)) }) else { return }
        }
        let set = Set(ids)
        withAnimation(.snappy) {
            if status == .dismissed {
                dismissed = inbox.filter { set.contains($0.id) } + dismissed
                inbox.removeAll { set.contains($0.id) }
            } else {
                inbox = dismissed.filter { set.contains($0.id) } + inbox
                dismissed.removeAll { set.contains($0.id) }
            }
            for key in pages.keys {
                for index in pages[key]!.movements.indices where set.contains(pages[key]!.movements[index].id) {
                    pages[key]!.movements[index].status = status
                }
            }
            if var current = self.status { current.inbox = inbox.count; self.status = current }
        }
        persist()
    }

    private func removeFromInbox(_ id: String) {
        withAnimation(.snappy) { inbox.removeAll { $0.id == id } }
        if var current = status { current.inbox = inbox.count; status = current }
    }

    private func markImported(_ id: String, transactionId: String, category: String) {
        for key in pages.keys {
            for index in pages[key]!.movements.indices where pages[key]!.movements[index].id == id {
                pages[key]!.movements[index].status = .imported
                pages[key]!.movements[index].transactionId = transactionId
                pages[key]!.movements[index].category = category
            }
        }
        persist()
    }

    private static func escape(_ id: String) -> String {
        id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed.subtracting(CharacterSet(charactersIn: "/"))) ?? id
    }

    /// Consent happens on the web page (the bank redirects to a fixed web URL).
    var connectURL: URL? { URL(string: "\(api.server)/bank") }

    #if DEBUG
    func loadDemo(categories: [Category]) {
        demo = true
        availability = .on
        let accounts = [
            BankAccount(id: "a1", sessionId: "s1", aspspName: "Intesa Sanpaolo", name: "Conto Famiglia", iban: "IT60X0542811101000000123456",
                        currency: "EUR", enabled: true, balance: 8_412.37, balanceAt: nil, lastSyncAt: BankDates.plainString(.now.addingTimeInterval(-3600 * 3)), lastSyncError: nil),
            BankAccount(id: "a2", sessionId: "s2", aspspName: "Revolut", name: "Main", iban: "LT123250012345678901",
                        currency: "EUR", enabled: true, balance: 1_204.10, balanceAt: nil, lastSyncAt: nil, lastSyncError: nil),
            BankAccount(id: "a3", sessionId: "s3", aspspName: "Trade Republic", name: "Cash", iban: "DE89370400440532013000",
                        currency: "EUR", enabled: true, balance: 15_030.00, balanceAt: nil, lastSyncAt: nil, lastSyncError: nil),
        ]
        let sessions = [
            BankSession(id: "s1", aspspName: "Intesa Sanpaolo", aspspCountry: "IT", status: "AUTHORIZED", validUntil: BankDates.plainString(.now.addingTimeInterval(86_400 * 120))),
            BankSession(id: "s2", aspspName: "Revolut", aspspCountry: "IT", status: "AUTHORIZED", validUntil: BankDates.plainString(.now.addingTimeInterval(86_400 * 90))),
            BankSession(id: "s3", aspspName: "Trade Republic", aspspCountry: "DE", status: "AUTHORIZED", validUntil: BankDates.plainString(.now.addingTimeInterval(86_400 * 9))),
        ]
        let today = Calendar.current.component(.day, from: .now)
        let month = MonthKey.current
        func day(_ d: Int) -> String { String(format: "%04d-%02d-%02d", month.year, month.month, max(1, today - d)) }
        let rows: [BankMovement] = [
            BankMovement(id: "m1", accountId: "a1", aspspName: "Intesa Sanpaolo", accountName: "Conto Famiglia", iban: accounts[0].iban, date: day(0), amount: 64.20, currency: "EUR", type: .expense, counterparty: "ESSELUNGA MILANO", description: "Pagamento POS", status: .new, transactionId: nil, category: nil),
            BankMovement(id: "m2", accountId: "a2", aspspName: "Revolut", accountName: "Main", iban: accounts[1].iban, date: day(0), amount: 13.99, currency: "EUR", type: .expense, counterparty: "Netflix", description: "Netflix.com", status: .imported, transactionId: "x", category: "c8"),
            BankMovement(id: "m3", accountId: "a1", aspspName: "Intesa Sanpaolo", accountName: "Conto Famiglia", iban: accounts[0].iban, date: day(1), amount: 2_475.00, currency: "EUR", type: .earning, counterparty: "BITROCK SRL", description: "Stipendio", status: .imported, transactionId: "y", category: "e1"),
            BankMovement(id: "m4", accountId: "a2", aspspName: "Revolut", accountName: "Main", iban: accounts[1].iban, date: day(1), amount: 42.50, currency: "EUR", type: .expense, counterparty: "Sushi Zen", description: "Card payment", status: .new, transactionId: nil, category: nil),
            BankMovement(id: "m5", accountId: "a1", aspspName: "Intesa Sanpaolo", accountName: "Conto Famiglia", iban: accounts[0].iban, date: day(3), amount: 950.00, currency: "EUR", type: .expense, counterparty: "Condominio Via Roma", description: "Bonifico affitto", status: .imported, transactionId: "z", category: "c3"),
            BankMovement(id: "m6", accountId: "a3", aspspName: "Trade Republic", accountName: "Cash", iban: accounts[2].iban, date: day(4), amount: 31.12, currency: "EUR", type: .earning, counterparty: nil, description: "Interest payment", status: .dismissed, transactionId: nil, category: nil),
            BankMovement(id: "m7", accountId: "a2", aspspName: "Revolut", accountName: "Main", iban: accounts[1].iban, date: day(5), amount: 18.00, currency: "USD", type: .expense, counterparty: "Steam", description: "Card payment", status: .new, transactionId: nil, category: nil),
        ]
        status = BankStatus(redirectUrl: nil, inbox: 3, sessions: sessions, accounts: accounts)
        pages[Self.key(month, account: nil, query: "")] = MovementsPage(month: Bank.monthParam(month), totals: .init(in: 2_506.12, out: 1_056.70), movements: rows)
        inbox = rows.filter { $0.status == .new }.map {
            InboxMovement(id: $0.id, accountId: $0.accountId, aspspName: $0.aspspName, accountName: $0.accountName, date: $0.date,
                          amount: $0.amount, currency: $0.currency, type: $0.type, counterparty: $0.counterparty, description: $0.description,
                          status: .new, transactionId: nil, suggestedCategory: $0.id == "m1" ? "c1" : $0.id == "m4" ? "c2" : nil, match: nil)
        }
    }
    #endif
}

extension BankDates {
    static func plainString(_ date: Date) -> String { ISO8601DateFormatter().string(from: date) }
}
