import Foundation
import Network
import Observation
import SwiftUI

/// Single source of truth, offline first.
///
/// - The last server state and the outbox live in a snapshot on disk, so the
///   app opens instantly and works with no network.
/// - Every write is applied locally at once and queued; the queue is replayed
///   in order whenever the server is reachable. Rows created offline carry a
///   `local-` id until the server assigns theirs.
/// - Server reads are overlaid with the queued writes, so a refresh never
///   undoes something the user did offline.
@MainActor
@Observable
final class AppStore {
    enum Phase { case launching, signedOut, signedIn }
    enum YearState { case loaded, loading, unavailable }

    var phase: Phase = .launching
    var user: AppUser?
    var categories: [Category] = [] {
        didSet { categoryIndex = Dictionary(categories.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a }) }
    }
    var tags: [Tag] = [] {
        didSet { tagIndex = Dictionary(tags.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a }) }
    }
    var usage: [String: Int] = [:]
    private(set) var byYear: [Int: [Transaction]] = [:] { didSet { rebuildIndexes() } }
    private(set) var outbox: [PendingOp] = [] { didSet { pendingIds = Set(outbox.map(\.transactionId)) } }

    /// Server reachable as of the last request.
    private(set) var isOnline = true
    private(set) var isSyncing = false
    private(set) var isRefreshing = false
    /// The server refused the session while we kept working from the cache.
    private(set) var sessionExpired = false
    /// Offered once after a password sign-in when Face ID is available.
    var biometricOffer: Biometrics.Credentials?
    var toast: Toast?

    private(set) var pendingIds: Set<String> = []
    private var categoryIndex: [String: Category] = [:]
    private var tagIndex: [String: Tag] = [:]
    private var byMonth: [MonthKey: [Transaction]] = [:]
    private(set) var allTransactions: [Transaction] = []

    private let api = APIClient.shared
    private var events: EventStream?
    private var pendingRefresh: Task<Void, Never>?
    private var persistTask: Task<Void, Never>?
    private var loadingYears: Set<Int> = []
    private var inFlightOp: UUID?
    /// local id -> server id, for edits made while a create was in flight.
    private var idMap: [String: String] = [:]
    private let monitor = NWPathMonitor()
    private var networkUp = true
    /// DEBUG `-demo` launch: sample data, no network.
    private var demo = false

    init() {
        monitor.pathUpdateHandler = { [weak self] path in
            let up = path.status == .satisfied
            Task { @MainActor in self?.networkChanged(up) }
        }
        monitor.start(queue: DispatchQueue(label: "finance.network"))
    }

    #if DEBUG
    func byYearForDemo(_ rows: [Int: [Transaction]]) {
        demo = true
        byYear = rows
    }
    #endif

    // MARK: Session

    /// Cache first: with a session on the device the app opens straight away,
    /// online or not, and reconciles in the background.
    func boot() async {
        #if DEBUG
        if Self.isDemo { loadDemo(); return }
        #endif
        if Biometrics.isEnabled || !api.hasToken {
            phase = .signedOut
            return
        }
        restoreSnapshot()
        phase = .signedIn
        Task { await connect() }
    }

    func login(email: String, password: String, offerBiometrics: Bool = true) async throws {
        let signedIn = try await api.login(email: email, password: password)
        adopt(signedIn)
        // Keep the Face ID copy in step after a password change.
        if Biometrics.isEnabled, Biometrics.savedEmail == email { try? Biometrics.save(email: email, password: password) }
        if offerBiometrics, Biometrics.isAvailable, !Biometrics.isEnabled,
           !UserDefaults.standard.bool(forKey: "biometricDeclined") {
            biometricOffer = .init(email: email, password: password)
        }
        Task { await connect() }
    }

    /// Face ID path. With a session on the device it opens from the cache,
    /// so it works offline; the saved password renews the session if the
    /// server turned it down.
    func signInWithBiometrics() async throws {
        let creds = try await Biometrics.credentials()
        if api.hasToken {
            restoreSnapshot()
            withAnimation(.smooth) { phase = .signedIn }
            Task { await connect(credentials: creds) }
            return
        }
        do {
            try await login(email: creds.email, password: creds.password, offerBiometrics: false)
        } catch let error as APIError where error.status == 401 {
            Biometrics.clear()
            throw APIError.http(401, "Your password changed. Sign in with it once more.")
        }
    }

    /// Takes the signed-in user, keeping the cache only if it is theirs.
    private func adopt(_ signedIn: AppUser) {
        let snapshot = SnapshotStore.load()
        if snapshot?.userId == signedIn.uid {
            if byYear.isEmpty { restoreSnapshot(snapshot) }
        } else {
            clearData()
            SnapshotStore.wipe()
        }
        user = signedIn
        sessionExpired = false
        withAnimation(.smooth) { phase = .signedIn }
        schedulePersist()
    }

    /// Re-authenticates without leaving the app when the session lapsed.
    func renewSession() async {
        if Biometrics.isEnabled, let creds = try? await Biometrics.credentials(reason: "Sign in again to sync") {
            do {
                user = try await api.login(email: creds.email, password: creds.password)
                sessionExpired = false
                await connect()
            } catch {
                handle(error)
            }
            return
        }
        // Password needed: show sign-in, keep the cache and the outbox.
        events?.stop()
        api.logout()
        withAnimation(.smooth) { phase = .signedOut }
    }

    func logout() {
        events?.stop()
        events = nil
        api.logout()
        clearData()
        SnapshotStore.wipe()
        withAnimation(.smooth) { phase = .signedOut }
    }

    private func clearData() {
        user = nil
        byYear = [:]
        outbox = []
        categories = []
        tags = []
        usage = [:]
        idMap = [:]
        sessionExpired = false
    }

    // MARK: Snapshot

    private func restoreSnapshot(_ snapshot: Snapshot? = SnapshotStore.load()) {
        guard let snapshot else { return }
        user = user ?? snapshot.user
        categories = snapshot.categories
        tags = snapshot.tags
        usage = snapshot.usage
        outbox = snapshot.outbox
        byYear = snapshot.byYear
    }

    private func snapshot() -> Snapshot {
        Snapshot(userId: user?.uid, user: user, categories: categories, tags: tags, usage: usage,
                 byYear: byYear, outbox: outbox)
    }

    private func schedulePersist() {
        guard !demo, user != nil else { return }
        persistTask?.cancel()
        persistTask = Task {
            try? await Task.sleep(for: .milliseconds(600))
            guard !Task.isCancelled else { return }
            await SnapshotStore.save(snapshot())
        }
    }

    func persistNow() async {
        guard !demo, user != nil else { return }
        persistTask?.cancel()
        await SnapshotStore.save(snapshot())
    }

    // MARK: Connectivity

    private func networkChanged(_ up: Bool) {
        let cameBack = up && !networkUp
        networkUp = up
        if !up {
            isOnline = false
            events?.stop()
        } else if cameBack, phase == .signedIn {
            Task { await connect() }
        }
    }

    /// Checks the session, pushes the outbox, then pulls fresh data.
    func connect(credentials: Biometrics.Credentials? = nil) async {
        guard !demo, phase == .signedIn, networkUp else {
            if !networkUp { isOnline = false }
            return
        }
        do {
            user = try await api.me()
            markOnline()
        } catch let error as APIError where error.status == 401 {
            if let credentials, let renewed = try? await api.login(email: credentials.email, password: credentials.password) {
                user = renewed
                sessionExpired = false
                markOnline()
            } else {
                sessionExpired = true
                return
            }
        } catch {
            if Self.isNetwork(error) { isOnline = false } else { handle(error) }
            return
        }
        await flush()
        await refresh()
        startEvents()
        await syncRecurring()
    }

    private func markOnline() {
        isOnline = true
        sessionExpired = false
    }

    // MARK: Loading

    func loadMeta() async {
        guard !demo, isOnline else { return }
        do {
            async let c: [Category] = api.get("/categories")
            async let t: [Tag] = api.get("/tags")
            async let u: CategoryUsage? = try? api.get("/settings/categoryUsage")
            let (cats, tgs, use) = try await (c, t, u)
            categories = cats.sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
            tags = tgs.sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
            if let counts = use?.counts { usage = counts }
            schedulePersist()
        } catch {
            handle(error)
        }
    }

    func loadYear(_ year: Int, force: Bool = false) async {
        guard !demo, isOnline, !sessionExpired, force || byYear[year] == nil, !loadingYears.contains(year) else { return }
        loadingYears.insert(year)
        defer { loadingYears.remove(year) }
        do {
            let rows: [Transaction] = try await api.get("/transactions?year=\(year)")
            byYear[year] = overlay(rows, year: year).sorted(by: Self.newestFirst)
            schedulePersist()
        } catch {
            handle(error)
        }
    }

    /// Server rows with the not-yet-synced writes laid over them.
    private func overlay(_ rows: [Transaction], year: Int) -> [Transaction] {
        var result = rows
        for op in outbox {
            switch op.kind {
            case .create, .update:
                guard let payload = op.payload else { continue }
                result.removeAll { $0.id == op.transactionId }
                let row = Transaction(id: op.transactionId, payload: payload)
                if row.yearValue == year { result.append(row) }
            case .delete:
                result.removeAll { $0.id == op.transactionId }
            case .recurring:
                break
            }
        }
        return result
    }

    /// Loads what a month screen needs: its year, plus the previous one in
    /// January so month-over-month comparisons work.
    func ensure(_ month: MonthKey) async {
        await loadYear(month.year)
        if month.month == 1 { await loadYear(month.year - 1) }
    }

    func refresh() async {
        guard !demo else { return }
        guard isOnline else {
            await connect()
            return
        }
        isRefreshing = true
        defer { isRefreshing = false }
        await flush()
        await loadMeta()
        var years = Set(byYear.keys)
        let now = MonthKey.current
        years.insert(now.year)
        if now.month == 1 { years.insert(now.year - 1) }
        await withTaskGroup(of: Void.self) { group in
            for year in years { group.addTask { await self.loadYear(year, force: true) } }
        }
    }

    func yearState(_ year: Int) -> YearState {
        if byYear[year] != nil { return .loaded }
        return isOnline && !sessionExpired ? .loading : .unavailable
    }

    // MARK: Realtime

    func startEvents() {
        guard !demo, isOnline else { return }
        guard events == nil else { events?.start(); return }
        let stream = EventStream { [weak self] collection in
            Task { @MainActor in self?.scheduleRefresh(collection) }
        }
        events = stream
        stream.start()
    }

    func pauseEvents() { events?.stop() }

    /// A burst of change events costs one re-read, and never while our own
    /// outbox is mid-flight (the overlay would briefly double a row).
    private func scheduleRefresh(_ collection: String) {
        pendingRefresh?.cancel()
        pendingRefresh = Task {
            try? await Task.sleep(for: .milliseconds(400))
            while isSyncing { try? await Task.sleep(for: .milliseconds(300)) }
            guard !Task.isCancelled else { return }
            switch collection {
            case "transactions":
                for year in byYear.keys { await loadYear(year, force: true) }
            case "categories", "tags", "settings":
                await loadMeta()
            default: break
            }
        }
    }

    // MARK: Queries

    private func rebuildIndexes() {
        var months: [MonthKey: [Transaction]] = [:]
        for (year, rows) in byYear {
            for row in rows {
                guard let index = DateFormatting.monthIndex[row.month] else { continue }
                months[MonthKey(year: year, month: index + 1), default: []].append(row)
            }
        }
        byMonth = months
        allTransactions = byYear.keys.sorted(by: >).flatMap { byYear[$0] ?? [] }
    }

    func transactions(in month: MonthKey) -> [Transaction] { byMonth[month] ?? [] }
    func transactions(year: Int) -> [Transaction] { byYear[year] ?? [] }
    func category(_ id: String) -> Category? { categoryIndex[id] }
    func tag(_ id: String?) -> Tag? { id.flatMap { tagIndex[$0] } }
    func isPending(_ id: String) -> Bool { pendingIds.contains(id) }
    func color(of categoryId: String) -> Color { Color.named(categoryIndex[categoryId]?.color) ?? Theme.ink2 }
    var pendingCount: Int { outbox.count }

    /// Categories of a type, most used first, as the web picker orders them.
    func categories(for type: TransactionType) -> [Category] {
        categories.filter { $0.type == type }.sorted {
            let a = usage[$0.id] ?? 0, b = usage[$1.id] ?? 0
            return a == b ? $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending : a > b
        }
    }

    func counts(toward budget: Transaction) -> Bool {
        !(categoryIndex[budget.category]?.excludeFromBudget ?? false)
    }

    func summary(_ month: MonthKey) -> MonthSummary {
        MonthSummary(transactions: transactions(in: month).filter(counts(toward:)))
    }

    func summary(year: Int) -> MonthSummary {
        MonthSummary(transactions: transactions(year: year).filter(counts(toward:)))
    }

    // MARK: Writes (optimistic, queued)

    func save(_ payload: TransactionPayload, editing original: Transaction?, repeatMonthly: Bool) {
        let id = original.map { idMap[$0.id] ?? $0.id } ?? Transaction.localPrefix + UUID().uuidString
        upsert(Transaction(id: id, payload: payload), replacing: original?.id)

        if original == nil {
            usage[payload.category, default: 0] += 1
            outbox.append(PendingOp(kind: .create, transactionId: id, payload: payload))
        } else if let index = outbox.firstIndex(where: {
            $0.transactionId == id && ($0.kind == .create || $0.kind == .update) && $0.id != inFlightOp
        }) {
            // Fold the edit into the queued create/update: one request, not two.
            outbox[index].payload = payload
        } else {
            outbox.append(PendingOp(kind: .update, transactionId: id, payload: payload))
        }

        if repeatMonthly, let date = DateFormatting.day(from: payload.date) {
            let template = RecurringPayload(
                description: payload.description, amount: payload.amount, category: payload.category,
                type: payload.type, tag: payload.tag, dayOfMonth: Calendar.current.component(.day, from: date),
                active: true, lastPeriod: DateFormatting.period(date),
                createdAt: Int64(Date.now.timeIntervalSince1970 * 1000))
            outbox.append(PendingOp(kind: .recurring, transactionId: "", recurring: template))
        }
        afterWrite()
    }

    func delete(_ transaction: Transaction) {
        let id = idMap[transaction.id] ?? transaction.id
        withAnimation(.smooth) {
            for year in byYear.keys { byYear[year]?.removeAll { $0.id == transaction.id || $0.id == id } }
        }
        let createQueued = outbox.contains { $0.transactionId == id && $0.kind == .create && $0.id != inFlightOp }
        outbox.removeAll { $0.transactionId == id && $0.kind != .delete && $0.id != inFlightOp }
        if !createQueued {
            outbox.append(PendingOp(kind: .delete, transactionId: id))
        }
        afterWrite()
    }

    private func afterWrite() {
        schedulePersist()
        Task { await flush() }
    }

    /// Replays the outbox in order. Stops at the first network failure and
    /// leaves the rest for the next chance.
    func flush() async {
        guard !demo, !isSyncing, !outbox.isEmpty, networkUp, !sessionExpired else { return }
        isSyncing = true
        defer { isSyncing = false; inFlightOp = nil; schedulePersist() }

        while let op = outbox.first {
            inFlightOp = op.id
            do {
                switch op.kind {
                case .create:
                    let saved: Transaction = try await api.post("/transactions", op.payload)
                    adoptServerId(local: op.transactionId, saved: saved)
                case .update:
                    let target = idMap[op.transactionId] ?? op.transactionId
                    let saved: Transaction = try await api.put("/transactions/\(target)", op.payload)
                    if !outbox.dropFirst().contains(where: { $0.transactionId == target }) {
                        upsert(saved, replacing: op.transactionId, animated: false)
                    }
                case .delete:
                    try await api.delete("/transactions/\(idMap[op.transactionId] ?? op.transactionId)")
                case .recurring:
                    let _: Recurring = try await api.post("/recurring", op.recurring)
                }
                outbox.removeAll { $0.id == op.id }
                markOnline()
            } catch {
                if Self.isNetwork(error) {
                    isOnline = false
                    return
                }
                if let api = error as? APIError {
                    if api.status == 401 { sessionExpired = true; return }
                    if api.status == 404, op.kind == .update || op.kind == .delete {
                        // Gone on the server (deleted elsewhere): nothing left to do.
                        outbox.removeAll { $0.id == op.id }
                        continue
                    }
                }
                if let index = outbox.firstIndex(where: { $0.id == op.id }) {
                    outbox[index].attempts += 1
                    if outbox[index].attempts >= 3 {
                        outbox.remove(at: index)
                        show(.error("Couldn't sync “\(op.payload?.description ?? "a change")”: \(error.localizedDescription)"))
                        continue
                    }
                }
                return
            }
        }
    }

    private func adoptServerId(local: String, saved: Transaction) {
        idMap[local] = saved.id
        for index in outbox.indices where outbox[index].transactionId == local {
            outbox[index].transactionId = saved.id
        }
        // A later queued edit still owns the row's content; only swap the id.
        if let queued = outbox.first(where: { $0.transactionId == saved.id && $0.kind == .update }), let payload = queued.payload {
            upsert(Transaction(id: saved.id, payload: payload), replacing: local, animated: false)
        } else if outbox.contains(where: { $0.transactionId == saved.id && $0.kind == .delete }) {
            for year in byYear.keys { byYear[year]?.removeAll { $0.id == local } }
        } else {
            upsert(saved, replacing: local, animated: false)
        }
    }

    private func upsert(_ transaction: Transaction, replacing oldId: String?, animated: Bool = true) {
        let apply = {
            if let oldId, oldId != transaction.id {
                for year in self.byYear.keys where self.byYear[year]?.contains(where: { $0.id == oldId }) == true {
                    self.byYear[year]?.removeAll { $0.id == oldId }
                }
            }
            for year in self.byYear.keys where year != transaction.yearValue
                && self.byYear[year]?.contains(where: { $0.id == transaction.id }) == true {
                self.byYear[year]?.removeAll { $0.id == transaction.id }
            }
            var rows = self.byYear[transaction.yearValue] ?? []
            rows.removeAll { $0.id == transaction.id || $0.id == oldId }
            let index = rows.firstIndex { Self.newestFirst(transaction, $0) } ?? rows.endIndex
            rows.insert(transaction, at: index)
            self.byYear[transaction.yearValue] = rows
        }
        if animated { withAnimation(.smooth, apply) } else { apply() }
    }

    // MARK: Recurring

    /// Port of `syncRecurring` in `src/services/recurring.ts`: creates the
    /// transactions due since each template's `lastPeriod`, up to this month.
    /// `lastPeriod` is the idempotency guard, so running it twice creates nothing.
    func syncRecurring() async {
        guard !demo, isOnline, !sessionExpired else { return }
        do {
            let templates: [Recurring] = try await api.get("/recurring")
            let now = Date.now
            let cal = Calendar.current
            let current = DateFormatting.period(now)
            var created = 0

            for var template in templates where template.active {
                var pending: [TransactionPayload] = []
                var period = Self.nextPeriod(template.lastPeriod)
                var last = template.lastPeriod
                while period <= current, pending.count < 24 {
                    let parts = period.split(separator: "-").compactMap { Int($0) }
                    guard parts.count == 2,
                          let first = cal.date(from: DateComponents(year: parts[0], month: parts[1], day: 1)),
                          let days = cal.range(of: .day, in: .month, for: first)?.count else { break }
                    let day = min(template.dayOfMonth, days)
                    if period == current, day > cal.component(.day, from: now) { break }
                    let date = cal.date(from: DateComponents(year: parts[0], month: parts[1], day: day))!
                    pending.append(TransactionPayload(date: date, amount: template.amount, description: template.description,
                                                      category: template.category, type: template.type, tag: template.tag,
                                                      recurringId: template.id,
                                                      createdAt: Date.now.timeIntervalSince1970 * 1000))
                    last = period
                    period = Self.nextPeriod(period)
                }
                guard !pending.isEmpty else { continue }
                let _: [Transaction] = try await api.post("/transactions/bulk", pending)
                template.lastPeriod = last
                let id = template.id
                let _: Recurring = try await api.put("/recurring/\(id)", template)
                created += pending.count
            }
            if created > 0 {
                for year in byYear.keys { await loadYear(year, force: true) }
                show(.success("\(created) recurring transaction\(created == 1 ? "" : "s") added"))
            }
        } catch {
            handle(error)
        }
    }

    private static func nextPeriod(_ period: String) -> String {
        let parts = period.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 2 else { return "9999-99" }
        return parts[1] == 12 ? String(format: "%04d-01", parts[0] + 1) : String(format: "%04d-%02d", parts[0], parts[1] + 1)
    }

    // MARK: Feedback

    func show(_ toast: Toast) {
        withAnimation(.snappy) { self.toast = toast }
        let id = toast.id
        Task {
            try? await Task.sleep(for: .seconds(2.6))
            if self.toast?.id == id { withAnimation(.snappy) { self.toast = nil } }
        }
    }

    /// Network trouble flips the app to offline quietly; a refused session
    /// keeps the cache and asks to sign in again; anything else is a toast.
    private func handle(_ error: Error) {
        if Self.isNetwork(error) {
            isOnline = false
            return
        }
        if let api = error as? APIError, api.status == 401 {
            sessionExpired = true
            return
        }
        if (error as? URLError)?.code == .cancelled || error is CancellationError { return }
        show(.error(error.localizedDescription))
    }

    static func isNetwork(_ error: Error) -> Bool {
        if case APIError.network = error { return true }
        guard let code = (error as? URLError)?.code else { return false }
        return [.notConnectedToInternet, .networkConnectionLost, .timedOut, .cannotConnectToHost,
                .cannotFindHost, .dnsLookupFailed, .internationalRoamingOff, .dataNotAllowed,
                .secureConnectionFailed].contains(code)
    }

    static func newestFirst(_ a: Transaction, _ b: Transaction) -> Bool {
        if a.date != b.date { return a.date > b.date }
        let ca = a.createdAt ?? 0, cb = b.createdAt ?? 0
        if ca != cb { return ca > cb }
        return a.id > b.id
    }
}

struct MonthSummary {
    let income: Double
    let expenses: Double
    var net: Double { income - expenses }
    var savingRate: Double? { income > 0 ? net / income : nil }

    init(transactions: [Transaction]) {
        var income = 0.0, expenses = 0.0
        for t in transactions {
            if t.type == .earning { income += t.amount } else { expenses += t.amount }
        }
        self.income = income
        self.expenses = expenses
    }
}

struct Toast: Identifiable, Equatable {
    enum Kind { case success, error, info }
    let id = UUID()
    let kind: Kind
    let message: String

    static func success(_ message: String) -> Toast { Toast(kind: .success, message: message) }
    static func error(_ message: String) -> Toast { Toast(kind: .error, message: message) }
    static func info(_ message: String) -> Toast { Toast(kind: .info, message: message) }
}
