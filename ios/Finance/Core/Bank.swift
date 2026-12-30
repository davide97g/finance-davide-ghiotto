import Foundation
import SwiftUI

// Read-only bank feeds (Enable Banking), served by `backend/src/routes/bank.ts`.
// The phone never talks to a bank: it reads what the server synced, imports
// or links inbox movements, and leaves consent to the web page. Amounts in
// other currencies come with their euro value (`amountEur`, `balanceEur`).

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
    /// `balance` in euros; nil from an older server or while no rate is known.
    var balanceEur: Double? = nil
    let balanceAt: String?
    let lastSyncAt: String?
    let lastSyncError: String?
    /// The household member it belongs to; nil means shared.
    var ownerId: String? = nil

    var isEuro: Bool { (currency ?? "EUR") == "EUR" }
    /// What the account holds in euros, for totals.
    var euros: Double? { balanceEur ?? (isEuro ? balance : nil) }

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

    /// Every enabled account, foreign ones converted.
    var euroBalance: Double {
        accounts.filter(\.enabled).compactMap(\.euros).reduce(0, +)
    }

    var lastSync: Date? { accounts.compactMap { $0.lastSyncAt.flatMap(BankDates.timestamp) }.max() }
}

enum MovementStatus: String, Codable, Hashable { case new, imported, dismissed }

/// An amount in another currency, as paid ("$12.00").
struct ForeignAmount: Codable, Hashable {
    let amount: Double
    let currency: String

    var text: String { amount.formatted(.currency(code: currency).locale(Locale(identifier: "en_US"))) }
}

/// What every movement row shares (month view and inbox).
protocol BankAmounts {
    var amount: Double { get }
    var currency: String { get }
    var amountEur: Double? { get }
    var original: ForeignAmount? { get }
    var type: TransactionType { get }
}

extension BankAmounts {
    /// Euros for totals and display; nil while a foreign rate is unknown.
    var eur: Double? { amountEur ?? (currency == "EUR" ? amount : nil) }
    var isEuro: Bool { currency == "EUR" }
    /// Euro amount with sign, the bank's own figure when no rate is known yet.
    var signed: Double { type == .expense ? -(eur ?? amount) : (eur ?? amount) }
    /// "+€ 12,00", or "−12,00" in the account currency without a rate.
    var amountText: String {
        if eur != nil { return Money.format(signed, sign: true) }
        return "\(type == .expense ? "−" : "+")\(amount.formatted(.number.precision(.fractionLength(2))))"
    }
    /// Secondary text under the euro amount: what was paid abroad.
    var foreignText: String? {
        if eur == nil { return currency }
        return original?.text
    }
}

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
    var amountEur: Double? = nil
    var original: ForeignAmount? = nil
    /// `auto`, `manual`, `import`, `rule`, `transfer`, or `unlinked` after an undo.
    var matchedBy: String? = nil

    var payee: String { (counterparty?.isEmpty == false ? counterparty : nil) ?? description }
    /// The bank's text, when it says more than the title already does.
    var memo: String? {
        let text = description.trimmingCharacters(in: .whitespacesAndNewlines)
        return text.isEmpty || text.caseInsensitiveCompare(payee) == .orderedSame ? nil : text
    }
    /// A link a person can undo (their own import made the transaction, so it stays).
    var canUnlink: Bool { status == .imported && transactionId != nil && ["auto", "manual", "rule"].contains(matchedBy) }

    var asInbox: InboxMovement {
        InboxMovement(id: id, accountId: accountId, aspspName: aspspName, accountName: accountName, date: date, amount: amount,
                      currency: currency, type: type, counterparty: counterparty, description: description, status: .new,
                      transactionId: nil, suggestedCategory: nil, match: nil, amountEur: amountEur, original: original,
                      matchedBy: "unlinked")
    }
}

extension BankMovement: BankAmounts {}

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
    var status: MovementStatus
    var transactionId: String?
    let suggestedCategory: String?
    let match: Transaction?
    var amountEur: Double? = nil
    var original: ForeignAmount? = nil
    var matchedBy: String? = nil

    var payee: String { (counterparty?.isEmpty == false ? counterparty : nil) ?? description }
    /// The bank's text, when it says more than the title already does.
    var memo: String? {
        let text = description.trimmingCharacters(in: .whitespacesAndNewlines)
        return text.isEmpty || text.caseInsensitiveCompare(payee) == .orderedSame ? nil : text
    }
}

extension InboxMovement: BankAmounts {}

/// A bank action taken on the phone that the server has not seen yet.
/// Replayed in order, like the ledger's outbox (`PendingOp`).
struct BankOp: Codable, Identifiable, Hashable {
    enum Kind: String, Codable { case link, unlink, status }

    var id = UUID()
    var kind: Kind
    /// link / unlink: the movement.
    var movementId = ""
    /// link: the transaction; a `local-` id while the ledger has not synced it.
    var transactionId: String?
    /// link: finds the transaction again once the server gave it its id.
    var createdAt: Double?
    /// link: category the movement shows meanwhile.
    var category: String?
    /// link: the transaction was made from this movement (an offline import).
    var imported = false
    /// status: which movements, and where they go.
    var ids: [String] = []
    var status: MovementStatus?
    /// Rows that go back to a list (restore, unlink), for reads made meanwhile.
    var rows: [InboxMovement] = []
    var attempts = 0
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

/// Bank state for the UI, offline first like `AppStore`: the last status,
/// inbox and month pages are cached on disk, and import / link / unlink /
/// dismiss / restore apply at once and queue (`BankOp`) until the server is
/// reachable. An import made offline becomes a ledger create plus a queued
/// link, so the transaction shows up and syncs through the ledger's outbox.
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
    /// Actions waiting for the server, oldest first.
    private(set) var queue: [BankOp] = []
    private(set) var isFlushing = false

    private let api = APIClient.shared
    private var demo = false
    private let appOverride: AppStore?
    private let cacheURL: URL?
    private var retry: Task<Void, Never>?

    /// Tests pass their own ledger and cache file.
    init(app: AppStore? = nil, cacheURL: URL? = BankStore.defaultCacheURL) {
        appOverride = app
        self.cacheURL = cacheURL
        restore()
    }

    private var app: AppStore { appOverride ?? AppStore.shared }

    // MARK: Cache

    private struct Cache: Codable {
        var availability: Availability
        var status: BankStatus?
        var pages: [String: MovementsPage]
        var inbox: [InboxMovement]?
        var queue: [BankOp]?
    }

    nonisolated static var defaultCacheURL: URL? {
        FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: SnapshotStore.appGroup)?
            .appendingPathComponent("Library/Application Support/bank.json")
    }

    private func restore() {
        guard let url = cacheURL, let data = try? Data(contentsOf: url),
              let cache = try? JSONDecoder().decode(Cache.self, from: data) else { return }
        availability = cache.availability
        status = cache.status
        pages = cache.pages
        inbox = cache.inbox ?? []
        queue = cache.queue ?? []
    }

    private var lastWrite: Task<Void, Never>?

    private func persist() {
        guard !demo, let url = cacheURL else { return }
        // Keep the last few months only.
        let recent = Dictionary(uniqueKeysWithValues: pages.keys.sorted().suffix(4).map { ($0, pages[$0]!) })
        let cache = Cache(availability: availability, status: status, pages: recent, inbox: inbox, queue: queue)
        let previous = lastWrite
        // Chained, so an older snapshot never lands after a newer one.
        lastWrite = Task.detached(priority: .utility) {
            await previous?.value
            guard let data = try? JSONEncoder().encode(cache) else { return }
            try? FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            try? data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        }
    }

    /// Waits for the cache file to be written (tests).
    func persisted() async { await lastWrite?.value }

    func wipe() {
        availability = .unknown
        status = nil
        pages = [:]
        inbox = []
        dismissed = []
        queue = []
        retry?.cancel()
        if let url = cacheURL { try? FileManager.default.removeItem(at: url) }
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
        guard var fresh: BankStatus = await guarded({ try await api.get("/bank/status") }) else { return }
        // The server's count does not know about queued actions yet.
        if !queue.isEmpty { fresh.inbox = inbox.count }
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
        pages[Self.key(month, account: account, query: q)] = overlay(page)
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
        inbox = overlay(rows, list: .new)
        if var current = status { current.inbox = rows.count; status = current }
        persist()
    }

    func loadDismissed() async {
        guard let rows: [InboxMovement] = await guarded({ try await api.get("/bank/transactions?status=dismissed") }) else { return }
        dismissed = overlay(rows, list: .dismissed)
    }

    /// Server rows with the queued actions laid over them, so a refresh never
    /// undoes something done offline.
    private func overlay(_ rows: [InboxMovement], list: MovementStatus) -> [InboxMovement] {
        var result = rows
        func drop(_ ids: Set<String>) { result.removeAll { ids.contains($0.id) } }
        func add(_ extra: [InboxMovement]) {
            let present = Set(result.map(\.id))
            result = extra.filter { !present.contains($0.id) } + result
        }
        for op in queue {
            switch op.kind {
            case .link:
                drop([op.movementId])
            case .unlink:
                if list == .new { add(op.rows) } else { drop([op.movementId]) }
            case .status:
                if op.status == list { add(op.rows) } else { drop(Set(op.ids)) }
            }
        }
        return result
    }

    private func overlay(_ page: MovementsPage) -> MovementsPage {
        var page = page
        for op in queue { apply(op, to: &page) }
        return page
    }

    private func apply(_ op: BankOp, to page: inout MovementsPage) {
        for index in page.movements.indices {
            let id = page.movements[index].id
            switch op.kind {
            case .link where id == op.movementId:
                page.movements[index].status = .imported
                page.movements[index].transactionId = op.transactionId
                page.movements[index].category = op.category
                page.movements[index].matchedBy = op.imported ? "import" : "manual"
            case .unlink where id == op.movementId:
                page.movements[index].status = .new
                page.movements[index].transactionId = nil
                page.movements[index].category = nil
                page.movements[index].matchedBy = "unlinked"
            case .status where op.ids.contains(id):
                if let status = op.status { page.movements[index].status = status }
            default:
                break
            }
        }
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
        await flush()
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

    /// Sync asks the banks for news: that one needs the server.
    private var canSync: Bool {
        if demo { return true }
        guard app.isOnline else {
            app.show(.info("Syncing needs a connection"))
            Haptics.error()
            return false
        }
        return true
    }

    func sync() async {
        guard canSync, !isSyncing else { return }
        isSyncing = true
        defer { isSyncing = false }
        struct Result: Decodable { let accounts: Int; let added: Int }
        struct Empty: Encodable {}
        guard let result: Result = await guarded({ try await api.post("/bank/sync", Empty()) }) else { return }
        Haptics.success()
        app.show(.success(result.added == 0 ? "Up to date" : "\(result.added) new movement\(result.added == 1 ? "" : "s")"))
        await changed()
    }

    /// Online with nothing queued: the server's import (one atomic step).
    /// Otherwise the ledger creates the transaction offline and a link follows.
    @discardableResult
    func importMovement(_ movement: InboxMovement, category: String, description: String, tag: String?) async -> Bool {
        if demo { removeFromInbox(movement.id); markImported(movement.id, transactionId: "demo", category: category); return true }
        if queue.isEmpty, app.isOnline {
            struct Body: Encodable { let category: String; let description: String; let tag: String? }
            do {
                let saved: Transaction = try await api.post("/bank/transactions/\(Self.escape(movement.id))/import",
                                                            Body(category: category, description: description, tag: tag))
                removeFromInbox(movement.id)
                app.adoptExternal(saved)
                markImported(movement.id, transactionId: saved.id, category: category, via: "import")
                Haptics.success()
                return true
            } catch let error where AppStore.isNetwork(error) {
                _ = error
                // Fall through: do it offline.
            } catch {
                if (error as? APIError)?.status == 409 { await loadInbox() }
                app.show(.error(error.localizedDescription))
                return false
            }
        }
        let createdAt = (Date.now.timeIntervalSince1970 * 1000).rounded()
        let payload = TransactionPayload(date: DateFormatting.day(from: movement.date) ?? .now, amount: movement.eur ?? movement.amount,
                                         description: description, category: category, type: movement.type, tag: tag,
                                         createdAt: createdAt,
                                         // As the server's import does: the account's owner, or shared.
                                         paidBy: status?.accounts.first { $0.id == movement.accountId }?.ownerId ?? "")
        app.save(payload, editing: nil, repeatMonthly: false)
        let localId = app.outbox.last { $0.kind == .create && $0.payload?.createdAt == payload.createdAt }?.transactionId
            ?? app.allTransactions.first { $0.createdAt == createdAt }?.id
        guard let localId else { return false }
        enqueueLink(movement, transactionId: localId, createdAt: createdAt, category: category, imported: true)
        Haptics.success()
        return true
    }

    @discardableResult
    func link(_ movement: InboxMovement, to transaction: Transaction) async -> Bool {
        if demo { removeFromInbox(movement.id); markImported(movement.id, transactionId: transaction.id, category: transaction.category); return true }
        enqueueLink(movement, transactionId: transaction.id, createdAt: transaction.createdAt, category: transaction.category)
        Haptics.success()
        return true
    }

    private func enqueueLink(_ movement: InboxMovement, transactionId: String, createdAt: Double?, category: String, imported: Bool = false) {
        removeFromInbox(movement.id)
        markImported(movement.id, transactionId: transactionId, category: category, via: imported ? "import" : "manual")
        enqueue(BankOp(kind: .link, movementId: movement.id, transactionId: transactionId, createdAt: createdAt, category: category,
                       imported: imported))
    }

    /// Undoes a link (an automatic match that got it wrong): back to the inbox.
    func unlink(_ movement: BankMovement) {
        let row = movement.asInbox
        withAnimation(.snappy) {
            if !inbox.contains(where: { $0.id == row.id }) { inbox.insert(row, at: 0) }
            for key in pages.keys {
                var page = pages[key]!
                apply(BankOp(kind: .unlink, movementId: movement.id), to: &page)
                pages[key] = page
            }
            if var current = status { current.inbox = inbox.count; status = current }
        }
        Haptics.success()
        if demo { return }
        enqueue(BankOp(kind: .unlink, movementId: movement.id, rows: [row]))
    }

    func setStatus(_ ids: [String], to status: MovementStatus) async {
        guard !ids.isEmpty else { return }
        let set = Set(ids)
        let moved = (status == .dismissed ? inbox : dismissed).filter { set.contains($0.id) }
        withAnimation(.snappy) {
            if status == .dismissed {
                dismissed = moved + dismissed
                inbox.removeAll { set.contains($0.id) }
            } else {
                inbox = moved + inbox
                dismissed.removeAll { set.contains($0.id) }
            }
            for key in pages.keys {
                for index in pages[key]!.movements.indices where set.contains(pages[key]!.movements[index].id) {
                    pages[key]!.movements[index].status = status
                }
            }
            if var current = self.status { current.inbox = inbox.count; self.status = current }
        }
        if demo { return }
        enqueue(BankOp(kind: .status, ids: ids, status: status, rows: moved))
    }

    /// Whose account it is: imports from it name that payer. Needs a connection.
    func setOwner(_ account: BankAccount, to uid: String?) async {
        guard account.ownerId != uid else { return }
        if !demo {
            guard app.isOnline else {
                app.show(.info("Connect to the internet to change this."))
                return
            }
            struct Body: Encodable { let ownerId: String }
            struct OK: Decodable { let ok: Bool }
            // "" is shared; a missing key would mean no change.
            guard let _: OK = await guarded({
                try await api.patch("/bank/accounts/\(Self.escape(account.id))", Body(ownerId: uid ?? ""))
            }) else { return }
        }
        // Looked up after the wait: the status may have been re-read meanwhile.
        guard let index = status?.accounts.firstIndex(where: { $0.id == account.id }) else { return }
        status?.accounts[index].ownerId = uid
        persist()
    }

    /// Waits (a few seconds at most) for the queued actions to reach the server.
    func settled() async {
        for _ in 0..<50 where !queue.isEmpty {
            await flush()
            if queue.isEmpty { return }
            try? await Task.sleep(for: .milliseconds(100))
        }
    }

    private func enqueue(_ op: BankOp) {
        queue.append(op)
        persist()
        Task { await flush() }
    }

    private func removeFromInbox(_ id: String) {
        withAnimation(.snappy) { inbox.removeAll { $0.id == id } }
        if var current = status { current.inbox = inbox.count; status = current }
    }

    private func markImported(_ id: String, transactionId: String, category: String, via: String = "manual") {
        for key in pages.keys {
            for index in pages[key]!.movements.indices where pages[key]!.movements[index].id == id {
                pages[key]!.movements[index].status = .imported
                pages[key]!.movements[index].transactionId = transactionId
                pages[key]!.movements[index].category = category
                pages[key]!.movements[index].matchedBy = via
            }
        }
        persist()
    }

    // MARK: Replay

    private enum Target { case ready(String), wait, gone }

    /// A link to a transaction made offline waits for the ledger to sync it,
    /// then follows it to its server id (same `createdAt`).
    private func target(of op: BankOp) -> Target {
        guard let id = op.transactionId else { return .gone }
        guard id.hasPrefix(Transaction.localPrefix) else { return .ready(id) }
        if app.outbox.contains(where: { $0.transactionId == id }) { return .wait }
        if let createdAt = op.createdAt,
           let synced = app.allTransactions.first(where: { !$0.isLocal && $0.createdAt == createdAt }) {
            return .ready(synced.id)
        }
        if app.allTransactions.contains(where: { $0.id == id }) { return .wait }
        return .gone
    }

    /// Replays the queue in order. Stops at the first network failure; an
    /// action the server refuses because the movement moved on elsewhere
    /// (409/404) is dropped and the lists re-read.
    func flush() async {
        guard !demo, !isFlushing, !queue.isEmpty, !app.sessionExpired else { return }
        isFlushing = true
        var reread = false
        defer {
            isFlushing = false
            persist()
        }

        struct OK: Decodable { let ok: Bool }
        struct Updated: Decodable { let updated: Int }
        struct LinkBody: Encodable { let transactionId: String; let imported: Bool }
        struct StatusBody: Encodable { let ids: [String]; let status: MovementStatus }
        struct Empty: Encodable {}

        while let op = queue.first {
            do {
                switch op.kind {
                case .link:
                    switch target(of: op) {
                    case .wait:
                        scheduleRetry()
                        return
                    case .gone:
                        // The transaction was deleted before it ever synced.
                        queue.removeFirst()
                        reread = true
                        continue
                    case .ready(let id):
                        let _: OK = try await api.post("/bank/transactions/\(Self.escape(op.movementId))/link", LinkBody(transactionId: id, imported: op.imported))
                    }
                case .unlink:
                    let _: OK = try await api.post("/bank/transactions/\(Self.escape(op.movementId))/unlink", Empty())
                case .status:
                    guard let status = op.status else { break }
                    let _: Updated = try await api.post("/bank/transactions/status", StatusBody(ids: op.ids, status: status))
                }
                queue.removeAll { $0.id == op.id }
            } catch {
                if AppStore.isNetwork(error) || error is CancellationError { return }
                let status = (error as? APIError)?.status
                if status == 401 { return }
                if status == 409 || status == 404 {
                    queue.removeAll { $0.id == op.id }
                    reread = true
                    continue
                }
                if let index = queue.firstIndex(where: { $0.id == op.id }) {
                    queue[index].attempts += 1
                    if queue[index].attempts >= 3 {
                        queue.remove(at: index)
                        reread = true
                        app.show(.error("Couldn't sync a bank change: \(error.localizedDescription)"))
                        continue
                    }
                }
                return
            }
        }
        if reread {
            await loadInbox()
            await loadStatus()
        }
    }

    private func scheduleRetry() {
        guard retry == nil else { return }
        retry = Task {
            try? await Task.sleep(for: .seconds(2))
            retry = nil
            guard !Task.isCancelled else { return }
            await flush()
        }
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
                        currency: "EUR", enabled: true, balance: 8_412.37, balanceAt: nil, lastSyncAt: BankDates.plainString(.now.addingTimeInterval(-3600 * 3)), lastSyncError: nil, ownerId: "demo2"),
            BankAccount(id: "a2", sessionId: "s2", aspspName: "Revolut", name: "Main", iban: "LT123250012345678901",
                        currency: "EUR", enabled: true, balance: 1_204.10, balanceAt: nil, lastSyncAt: nil, lastSyncError: nil, ownerId: "demo"),
            BankAccount(id: "a3", sessionId: "s3", aspspName: "Trade Republic", name: "Cash", iban: "DE89370400440532013000",
                        currency: "EUR", enabled: true, balance: 15_030.00, balanceAt: nil, lastSyncAt: nil, lastSyncError: nil),
            BankAccount(id: "a4", sessionId: "s2", aspspName: "Revolut", name: "USD", iban: "LT123250012345678902",
                        currency: "USD", enabled: true, balance: 250.00, balanceEur: 238.10, balanceAt: nil, lastSyncAt: nil, lastSyncError: nil),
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
            BankMovement(id: "m2", accountId: "a2", aspspName: "Revolut", accountName: "Main", iban: accounts[1].iban, date: day(0), amount: 13.99, currency: "EUR", type: .expense, counterparty: "Netflix", description: "Netflix.com", status: .imported, transactionId: "x", category: "c8", matchedBy: "auto"),
            BankMovement(id: "m8", accountId: "a2", aspspName: "Revolut", accountName: "Main", iban: accounts[1].iban, date: day(2), amount: 11.10, currency: "EUR", type: .expense, counterparty: "Amazon US", description: "Card payment", status: .new, transactionId: nil, category: nil, original: ForeignAmount(amount: 12, currency: "USD")),
            BankMovement(id: "m3", accountId: "a1", aspspName: "Intesa Sanpaolo", accountName: "Conto Famiglia", iban: accounts[0].iban, date: day(1), amount: 2_475.00, currency: "EUR", type: .earning, counterparty: "BITROCK SRL", description: "Stipendio", status: .imported, transactionId: "y", category: "e1"),
            BankMovement(id: "m4", accountId: "a2", aspspName: "Revolut", accountName: "Main", iban: accounts[1].iban, date: day(1), amount: 42.50, currency: "EUR", type: .expense, counterparty: "Sushi Zen", description: "Card payment", status: .new, transactionId: nil, category: nil),
            BankMovement(id: "m5", accountId: "a1", aspspName: "Intesa Sanpaolo", accountName: "Conto Famiglia", iban: accounts[0].iban, date: day(3), amount: 950.00, currency: "EUR", type: .expense, counterparty: "Condominio Via Roma", description: "Bonifico affitto", status: .imported, transactionId: "z", category: "c3", matchedBy: "rule"),
            BankMovement(id: "m6", accountId: "a3", aspspName: "Trade Republic", accountName: "Cash", iban: accounts[2].iban, date: day(4), amount: 31.12, currency: "EUR", type: .earning, counterparty: nil, description: "Interest payment", status: .dismissed, transactionId: nil, category: nil, matchedBy: "transfer"),
            BankMovement(id: "m7", accountId: "a4", aspspName: "Revolut", accountName: "USD", iban: accounts[3].iban, date: day(5), amount: 18.00, currency: "USD", type: .expense, counterparty: "Steam", description: "Card payment", status: .new, transactionId: nil, category: nil, amountEur: 17.14, original: ForeignAmount(amount: 18, currency: "USD")),
        ]
        func total(_ type: TransactionType) -> Double { rows.filter { $0.type == type }.compactMap(\.eur).reduce(0, +) }
        status = BankStatus(redirectUrl: nil, inbox: rows.filter { $0.status == .new }.count, sessions: sessions, accounts: accounts)
        pages[Self.key(month, account: nil, query: "")] = MovementsPage(month: Bank.monthParam(month), totals: .init(in: total(.earning), out: total(.expense)), movements: rows)
        inbox = rows.filter { $0.status == .new }.map {
            InboxMovement(id: $0.id, accountId: $0.accountId, aspspName: $0.aspspName, accountName: $0.accountName, date: $0.date,
                          amount: $0.amount, currency: $0.currency, type: $0.type, counterparty: $0.counterparty, description: $0.description,
                          status: .new, transactionId: nil, suggestedCategory: $0.id == "m1" ? "c1" : $0.id == "m4" ? "c2" : nil, match: nil,
                          amountEur: $0.amountEur, original: $0.original)
        }
    }
    #endif
}

extension BankDates {
    static func plainString(_ date: Date) -> String { ISO8601DateFormatter().string(from: date) }
}
