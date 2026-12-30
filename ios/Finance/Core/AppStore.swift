import Foundation
import Network
import Observation
import SwiftUI
import WidgetKit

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
    /// One store for the app, its App Intents and the widget refreshes.
    static let shared = AppStore()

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
    private(set) var groceries: [ChecklistItem] = []
    private(set) var todos: [ChecklistItem] = []
    private(set) var budgets = Budgets()
    /// Members and settle-up; cached, so payers have names offline.
    private(set) var household: Household?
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
    private var changedCollections: Set<String> = []
    private var persistTask: Task<Void, Never>?
    private var loadingYears: Set<Int> = []
    private var inFlightOp: UUID?
    /// local id -> server id, for edits made while a create was in flight.
    private var idMap: [String: String] = [:]
    private let monitor = NWPathMonitor()
    private var networkUp = true
    /// DEBUG `-demo` launch: sample data, no network.
    private var demo = false
    var isDemo: Bool { demo }

    init() {
        monitor.pathUpdateHandler = { [weak self] path in
            let up = path.status == .satisfied
            Task { @MainActor in self?.networkChanged(up) }
        }
        monitor.start(queue: DispatchQueue(label: "finance.network"))
    }

    #if DEBUG
    func byYearForDemo(_ rows: [Int: [Transaction]], groceries: [ChecklistItem], todos: [ChecklistItem], budgets: Budgets, household: Household) {
        demo = true
        byYear = rows
        self.groceries = groceries
        self.todos = todos
        self.budgets = budgets
        self.household = household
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

    /// For App Intents, which may run before (or without) the UI: load the
    /// cached data so writes land in the outbox. Never changes `phase`, so a
    /// Face ID sign-in screen is not skipped.
    func prepareForIntent() {
        guard user == nil, !demo, api.hasToken else { return }
        restoreSnapshot()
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
        PushStore.shared.forgetOnServer()
        api.logout()
        clearData()
        SnapshotStore.wipe()
        BankStore.shared.wipe()
        NetWorthStore.shared.wipe()
        InvestmentsStore.shared.wipe()
        ForecastStore.shared.wipe()
        PhotoCache.shared.wipe()
        withAnimation(.smooth) { phase = .signedOut }
    }

    private func clearData() {
        user = nil
        byYear = [:]
        outbox = []
        categories = []
        tags = []
        usage = [:]
        groceries = []
        todos = []
        budgets = Budgets()
        household = nil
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
        groceries = snapshot.groceries ?? []
        todos = snapshot.todos ?? []
        budgets = snapshot.budgets ?? Budgets()
        household = snapshot.household
        // Photos still waiting to upload exist only in the outbox.
        for op in outbox where op.kind == .listPhoto {
            if let path = op.localPhotoURL, let image = op.photo.flatMap(UIImage.init(data:)) {
                PhotoCache.shared.hold(image, for: path)
            }
        }
    }

    private func snapshot() -> Snapshot {
        Snapshot(userId: user?.uid, user: user, categories: categories, tags: tags, usage: usage,
                 byYear: byYear, outbox: outbox, groceries: groceries, todos: todos, budgets: budgets, household: household)
    }

    func schedulePersist() {
        guard !demo, user != nil else { return }
        persistTask?.cancel()
        persistTask = Task {
            try? await Task.sleep(for: .milliseconds(600))
            guard !Task.isCancelled else { return }
            await SnapshotStore.save(snapshot())
            WidgetCenter.shared.reloadAllTimelines()
        }
    }

    func persistNow() async {
        guard !demo, user != nil else { return }
        persistTask?.cancel()
        await SnapshotStore.save(snapshot())
        WidgetCenter.shared.reloadAllTimelines()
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
        async let bank: Void = BankStore.shared.changed()
        async let push: Void = PushStore.shared.upload()
        await syncRecurring()
        _ = await (bank, push)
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
            async let b: Budgets? = try? api.get("/settings/budgets")
            let (cats, tgs, use, budget) = try await (c, t, u, b)
            // A budget change still in the outbox wins over the server copy.
            if !outbox.contains(where: { $0.kind == .budgets }) { budgets = budget ?? Budgets() }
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
                result.removeAll { $0.id == op.transactionId || $0.id == op.serverId }
                let row = Transaction(id: op.transactionId, payload: payload)
                if row.yearValue == year { result.append(row) }
            case .delete:
                result.removeAll { $0.id == op.transactionId }
            case .recurring, .listCreate, .listUpdate, .listDelete, .listPhoto, .budgets:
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
        async let lists: Void = loadLists()
        async let people: Void = loadHousehold()
        await loadMeta()
        _ = await (lists, people)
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
        if ["transactions", "recurring", "settings", "categories", "bank"].contains(collection) { ForecastStore.shared.markStale() }
        // One change can announce two collections: keep both.
        changedCollections.insert(collection)
        pendingRefresh?.cancel()
        pendingRefresh = Task {
            try? await Task.sleep(for: .milliseconds(400))
            while isSyncing { try? await Task.sleep(for: .milliseconds(300)) }
            for collection in changedCollections {
                guard !Task.isCancelled else { return }
                await reread(collection)
                // Cut short by a newer event: leave it for that round.
                if !Task.isCancelled { changedCollections.remove(collection) }
            }
        }
    }

    private func reread(_ collection: String) async {
        switch collection {
        case "transactions":
            await reloadTransactions()
            // What was paid since the last settle-up moved too.
            if household?.settleUp == true { await loadHousehold() }
        case "categories", "tags":
            await loadMeta()
        case "settings":
            await loadMeta()
            await NetWorthStore.shared.loadPots()
        case "household":
            await loadHousehold()
        case "groceries":
            await loadList(.groceries)
        case "todo":
            await loadList(.todo)
        case "bank":
            await BankStore.shared.changed()
        case "investments":
            await InvestmentsStore.shared.changed()
        case "profile":
            await reloadUser()
        default: break
        }
    }

    /// Every year on the phone, again (a bank rule just added some).
    func reloadTransactions() async {
        for year in byYear.keys { await loadYear(year, force: true) }
    }

    // MARK: Household

    var members: [HouseholdMember] { household?.members ?? [] }
    func member(_ uid: String?) -> HouseholdMember? { uid.flatMap { id in members.first { $0.uid == id } } }

    /// The payer's name on a row, when it is somebody else.
    func otherPayer(_ transaction: Transaction) -> String? {
        guard let uid = transaction.paidBy, uid != user?.uid else { return nil }
        return member(uid)?.name
    }

    func loadHousehold() async {
        guard !demo, isOnline, !sessionExpired else { return }
        // Older servers have no such route: keep what we know.
        guard let fresh: Household = try? await api.get("/household") else { return }
        if fresh != household { household = fresh }
        schedulePersist()
    }

    /// Splitting expenses evenly, on or off. Counts from the moment it's on.
    func setSettleUp(_ on: Bool) async {
        struct Body: Encodable { let settleUp: Bool }
        await changeHousehold { try await self.api.put("/household", Body(settleUp: on)) } demo: { $0.settleUp = on }
    }

    /// "We're even": the count starts again from now.
    func markSettled() async {
        struct Empty: Encodable {}
        await changeHousehold { try await self.api.post("/household/settle", Empty()) } demo: {
            $0.transfers = []
            $0.paid = $0.paid.mapValues { _ in 0 }
        }
    }

    private func changeHousehold(_ send: () async throws -> Household, demo change: (inout Household) -> Void) async {
        if demo {
            withAnimation(.snappy) { if household != nil { change(&household!) } }
            return
        }
        guard isOnline else {
            show(.info("Connect to the internet to change this."))
            Haptics.error()
            return
        }
        do {
            // Expenses still queued belong to the count.
            await flush()
            let fresh = try await send()
            withAnimation(.snappy) { household = fresh }
            schedulePersist()
            Haptics.success()
        } catch {
            handle(error)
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

    @discardableResult
    func save(_ payload: TransactionPayload, editing original: Transaction?, repeatMonthly: Bool) -> BudgetAlert? {
        var payload = payload
        // Spell out what the server would assume, so the row reads the same before it syncs.
        if payload.paidBy == nil { payload.paidBy = original.map { $0.paidBy ?? "" } ?? user?.uid }
        if payload.splitId == nil { payload.splitId = original?.splitId }
        let month = DateFormatting.day(from: payload.date).map(MonthKey.init(date:))
        let before = month.map { budgetUsage(in: $0) } ?? [:]
        let id = original.map { idMap[$0.id] ?? $0.id } ?? Transaction.localPrefix + UUID().uuidString
        upsert(Transaction(id: id, payload: payload), replacing: original?.id)

        if original == nil {
            usage[payload.category, default: 0] += 1
            outbox.append(PendingOp(kind: .create, transactionId: id, payload: payload))
        } else if let index = outbox.firstIndex(where: {
            $0.transactionId == id && ($0.kind == .update || ($0.kind == .create && $0.maybeSent != true)) && $0.id != inFlightOp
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
                createdAt: Int64(Date.now.timeIntervalSince1970 * 1000), paidBy: payload.paidBy)
            outbox.append(PendingOp(kind: .recurring, transactionId: "", recurring: template))
        }
        afterWrite()
        guard payload.type == .expense, let month else { return nil }
        return BudgetAlert.crossed(before: before, after: budgetUsage(in: month), limits: budgets.limits,
                                   category: payload.category, store: self)
    }

    /// One payment across several categories: the first part replaces the row
    /// being edited (or is new), the others are created. Every part goes
    /// through the outbox on its own, tied by `splitId`.
    @discardableResult
    func saveSplit(_ parts: [TransactionPayload], editing original: Transaction?) -> BudgetAlert? {
        var alert: BudgetAlert?
        for (index, part) in parts.enumerated() {
            let crossed = save(part, editing: index == 0 ? original : nil, repeatMonthly: false)
            // Over a limit matters more than close to one.
            if let crossed, alert == nil || (crossed.over && alert?.over == false) { alert = crossed }
        }
        return alert
    }

    func delete(_ transaction: Transaction) {
        let id = idMap[transaction.id] ?? transaction.id
        withAnimation(.smooth) {
            for year in byYear.keys { byYear[year]?.removeAll { $0.id == transaction.id || $0.id == id } }
        }
        // A create that may have reached the server stays, and the delete follows it.
        let settled = { (op: PendingOp) in op.id == self.inFlightOp || (op.kind == .create && op.maybeSent == true) }
        let createQueued = outbox.contains { $0.transactionId == id && $0.kind == .create && !settled($0) }
        outbox.removeAll { $0.transactionId == id && $0.kind != .delete && !settled($0) }
        if !createQueued {
            outbox.append(PendingOp(kind: .delete, transactionId: id, notBefore: .now.addingTimeInterval(Self.undoWindow)))
        }
        afterWrite()
        Haptics.success()
        show(Toast(kind: .info, message: "Deleted “\(transaction.description.isEmpty ? (category(transaction.category)?.title ?? "transaction") : transaction.description)”",
                   actionTitle: "Undo") { [weak self] in self?.undoDelete(transaction) })
    }

    /// Seconds a delete waits before it is sent (tests set 0).
    static var undoWindow: TimeInterval = 4.5

    /// Puts a deleted row back: drops the queued delete if it hasn't gone
    /// out yet, otherwise re-creates the row.
    func undoDelete(_ transaction: Transaction) {
        Haptics.tap()
        let id = idMap[transaction.id] ?? transaction.id
        if let index = outbox.firstIndex(where: { $0.kind == .delete && $0.transactionId == id && $0.id != inFlightOp }) {
            outbox.remove(at: index)
            upsert(Transaction(id: id, payload: TransactionPayload(transaction)), replacing: nil)
        } else {
            let localId = Transaction.localPrefix + UUID().uuidString
            let payload = TransactionPayload(transaction)
            upsert(Transaction(id: localId, payload: payload), replacing: nil)
            outbox.append(PendingOp(kind: .create, transactionId: localId, payload: payload))
        }
        withAnimation(.snappy) { toast = nil }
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
        var sent = false
        defer {
            isSyncing = false
            inFlightOp = nil
            schedulePersist()
            // The server doesn't echo our own writes back as events.
            if sent {
                ForecastStore.shared.markStale()
                if household?.settleUp == true { Task { await loadHousehold() } }
            }
        }

        while let op = outbox.first {
            if let notBefore = op.notBefore, notBefore > .now {
                // Undo window still open: everything behind it waits too, in order.
                let wait = notBefore.timeIntervalSinceNow + 0.1
                Task {
                    try? await Task.sleep(for: .seconds(wait))
                    await self.flush()
                }
                return
            }
            inFlightOp = op.id
            if op.kind == .create, op.maybeSent != true, let index = outbox.firstIndex(where: { $0.id == op.id }) {
                outbox[index].maybeSent = true
                schedulePersist()
            }
            do {
                switch op.kind {
                case .create:
                    guard let payload = op.payload else { break }
                    let saved: Transaction = try await api.post("/transactions", CreateBody(id: op.serverId, payload: payload))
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
                    guard let template = op.recurring else { break }
                    let _: Recurring = try await api.post("/recurring", CreateBody(id: op.serverId, payload: template))
                case .listCreate:
                    guard let list = op.list else { break }
                    let saved: ChecklistItem = try await api.post("/\(list.rawValue)", op.item)
                    adoptServerItemId(list, local: op.transactionId, saved: saved)
                case .listUpdate:
                    guard let list = op.list else { break }
                    let target = idMap[op.transactionId] ?? op.transactionId
                    let _: ChecklistItem = try await api.patch("/\(list.rawValue)/\(target)", op.item)
                case .listDelete:
                    guard let list = op.list else { break }
                    try await api.delete("/\(list.rawValue)/\(idMap[op.transactionId] ?? op.transactionId)")
                case .listPhoto:
                    guard let list = op.list else { break }
                    try await sendPhoto(list, op)
                case .budgets:
                    let _: Budgets = try await api.put("/settings/budgets", op.budgets)
                }
                outbox.removeAll { $0.id == op.id }
                if [.create, .update, .delete, .recurring, .budgets].contains(op.kind) { sent = true }
                markOnline()
            } catch {
                // Never left the phone this time, and no earlier try did: still ours to edit.
                if op.maybeSent != true, Self.neverSent(error), let index = outbox.firstIndex(where: { $0.id == op.id }) {
                    outbox[index].maybeSent = nil
                }
                if Self.isNetwork(error) {
                    isOnline = false
                    return
                }
                if let api = error as? APIError {
                    if api.status == 401 { sessionExpired = true; return }
                    if api.status == 404, [.update, .delete, .listUpdate, .listDelete, .listPhoto].contains(op.kind) {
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

    /// No connection was ever made, so the server cannot have the write.
    private static func neverSent(_ error: Error) -> Bool {
        guard let code = (error as? URLError)?.code else { return false }
        return [.notConnectedToInternet, .cannotFindHost, .cannotConnectToHost, .dnsLookupFailed, .dataNotAllowed].contains(code)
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

    /// A transaction the server created on our behalf (a bank import): SSE
    /// skips our own origin, so it goes in here.
    func adoptExternal(_ transaction: Transaction) {
        upsert(transaction, replacing: nil)
        schedulePersist()
        ForecastStore.shared.markStale()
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

    // MARK: Budgets

    /// Spent per budget key (category id, plus `total`) in a month.
    func budgetUsage(in month: MonthKey) -> [String: Double] {
        var spent: [String: Double] = [:]
        for t in transactions(in: month) where t.type == .expense && counts(toward: t) {
            spent[t.category, default: 0] += t.amount
            spent[Budgets.totalKey, default: 0] += t.amount
        }
        return spent
    }

    func setBudgets(_ limits: [String: Double]) {
        budgets = Budgets(limits: limits.filter { $0.value > 0 })
        outbox.removeAll { $0.kind == .budgets && $0.id != inFlightOp }
        outbox.append(PendingOp(kind: .budgets, transactionId: "", budgets: budgets))
        afterWrite()
    }

    // MARK: Lists

    func items(_ list: ChecklistKind) -> [ChecklistItem] { list == .groceries ? groceries : todos }

    private func setItems(_ list: ChecklistKind, _ items: [ChecklistItem]) {
        if list == .groceries { groceries = items } else { todos = items }
    }

    func loadLists() async {
        async let g: Void = loadList(.groceries)
        async let t: Void = loadList(.todo)
        _ = await (g, t)
    }

    func loadList(_ list: ChecklistKind) async {
        guard !demo, isOnline, !sessionExpired else { return }
        do {
            var rows: [ChecklistItem] = try await api.get("/\(list.rawValue)")
            for op in outbox where op.list == list {
                switch op.kind {
                case .listCreate, .listUpdate:
                    guard let item = op.item else { continue }
                    var row = rows.first { $0.id == op.transactionId }
                        ?? ChecklistItem(id: op.transactionId, label: item.label, checked: item.checked)
                    row.label = item.label
                    row.checked = item.checked
                    row.category = item.category
                    if let note = item.note { row.note = note.isEmpty ? nil : note }
                    if let index = rows.firstIndex(where: { $0.id == row.id }) { rows[index] = row } else { rows.append(row) }
                case .listPhoto:
                    if let index = rows.firstIndex(where: { $0.id == op.transactionId }) { rows[index].photoURL = op.localPhotoURL }
                case .listDelete:
                    rows.removeAll { $0.id == op.transactionId }
                default: break
                }
            }
            // Keep the on-screen order for rows we already had; new ones go last.
            let order = Dictionary(items(list).enumerated().map { ($1.id, $0) }, uniquingKeysWith: { a, _ in a })
            rows.sort { (order[$0.id] ?? Int.max, $0.label) < (order[$1.id] ?? Int.max, $1.label) }
            setItems(list, rows)
            schedulePersist()
        } catch {
            handle(error)
        }
    }

    func addItem(_ list: ChecklistKind, label: String, category: String? = nil) {
        let text = label.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        let item = ChecklistItem(id: Transaction.localPrefix + UUID().uuidString, label: text, checked: false, category: category)
        withAnimation(.snappy) { setItems(list, [item] + items(list)) }
        outbox.append(PendingOp(kind: .listCreate, transactionId: item.id, list: list,
                                item: ChecklistPayload(label: text, checked: false, category: category)))
        afterWrite()
    }

    /// The row as it is now, also when it got its server id in the meantime.
    func current(_ list: ChecklistKind, _ id: String) -> ChecklistItem? {
        let resolved = idMap[id] ?? id
        return items(list).first { $0.id == resolved || $0.id == id }
    }

    func updateItem(_ list: ChecklistKind, _ item: ChecklistItem) {
        let id = idMap[item.id] ?? item.id
        var updated = item
        updated.id = id
        let noteChanged = current(list, id)?.note != item.note
        var payload = ChecklistPayload(label: item.label, checked: item.checked, category: item.category,
                                       note: noteChanged ? item.note ?? "" : nil)
        withAnimation(.snappy) {
            setItems(list, items(list).map { $0.id == item.id || $0.id == id ? updated : $0 })
        }
        if let index = outbox.firstIndex(where: {
            $0.transactionId == id && ($0.kind == .listCreate || $0.kind == .listUpdate) && $0.id != inFlightOp
        }) {
            payload.note = payload.note ?? outbox[index].item?.note
            outbox[index].item = payload
        } else {
            outbox.append(PendingOp(kind: .listUpdate, transactionId: id, list: list, item: payload))
        }
        afterWrite()
    }

    /// Shows a compressed photo at once and queues its upload; nil removes it.
    func setPhoto(_ list: ChecklistKind, _ item: ChecklistItem, _ photo: (data: Data, image: UIImage)?) {
        guard var updated = current(list, item.id) else { return }
        let id = updated.id
        let op = PendingOp(kind: .listPhoto, transactionId: id, list: list, photo: photo?.data)
        if let path = op.localPhotoURL, let photo { PhotoCache.shared.hold(photo.image, for: path) }
        updated.photoURL = op.localPhotoURL
        withAnimation(.snappy) { setItems(list, items(list).map { $0.id == id ? updated : $0 }) }
        // Only the last photo matters.
        for old in outbox where old.kind == .listPhoto && old.transactionId == id && old.id != inFlightOp {
            if let path = old.localPhotoURL { PhotoCache.shared.drop(path) }
        }
        outbox.removeAll { $0.kind == .listPhoto && $0.transactionId == id && $0.id != inFlightOp }
        outbox.append(op)
        afterWrite()
    }

    private func sendPhoto(_ list: ChecklistKind, _ op: PendingOp) async throws {
        struct Body: Encodable { let image: String }
        let path = "/\(list.rawValue)/photo/\(idMap[op.transactionId] ?? op.transactionId)"
        guard let data = op.photo, let local = op.localPhotoURL else {
            try await api.delete(path)
            return
        }
        let saved: ChecklistItem = try await api.put(path, Body(image: "data:image/jpeg;base64," + data.base64EncodedString()))
        if let url = saved.photoURL, let image = PhotoCache.shared.image(for: local) ?? UIImage(data: data) {
            PhotoCache.shared.store(data, image: image, for: url)
        }
        // A newer photo picked meanwhile keeps its own stand-in.
        setItems(list, items(list).map { row in
            guard row.photoURL == local else { return row }
            var swapped = row
            swapped.photoURL = saved.photoURL
            return swapped
        })
        PhotoCache.shared.drop(local)
    }

    func toggle(_ list: ChecklistKind, _ item: ChecklistItem) {
        Haptics.select()
        var flipped = item
        flipped.checked.toggle()
        updateItem(list, flipped)
    }

    func deleteItems(_ list: ChecklistKind, _ doomed: [ChecklistItem]) {
        let ids = Set(doomed.map { idMap[$0.id] ?? $0.id })
        withAnimation(.snappy) { setItems(list, items(list).filter { !ids.contains($0.id) }) }
        for id in ids {
            let createQueued = outbox.contains { $0.transactionId == id && $0.kind == .listCreate && $0.id != inFlightOp }
            outbox.removeAll { $0.transactionId == id && $0.kind != .listDelete && $0.id != inFlightOp }
            if !createQueued { outbox.append(PendingOp(kind: .listDelete, transactionId: id, list: list)) }
        }
        afterWrite()
    }

    private func adoptServerItemId(_ list: ChecklistKind, local: String, saved: ChecklistItem) {
        idMap[local] = saved.id
        for index in outbox.indices where outbox[index].transactionId == local {
            outbox[index].transactionId = saved.id
        }
        setItems(list, items(list).map { row in
            guard row.id == local else { return row }
            var swapped = row
            swapped.id = saved.id
            return swapped
        })
    }

    // MARK: Suggestions

    struct Suggestion: Identifiable, Hashable {
        var id: String { text }
        let text: String
        let category: String
        let amount: Double
    }

    /// Past descriptions matching what's typed, most used first; each brings
    /// the category it usually goes with and its last amount.
    func suggestions(for query: String, type: TransactionType, limit: Int = 4) -> [Suggestion] {
        let needle = query.trimmingCharacters(in: .whitespaces).lowercased()
        guard needle.count >= 1 else { return [] }
        var seen: [String: (count: Int, categories: [String: Int], last: Transaction)] = [:]
        for t in allTransactions where t.type == type && !t.description.isEmpty {
            let key = t.description.trimmingCharacters(in: .whitespaces)
            let lower = key.lowercased()
            guard lower.contains(needle), lower != needle else { continue }
            var entry = seen[lower] ?? (0, [:], t)
            entry.count += 1
            entry.categories[t.category, default: 0] += 1
            seen[lower] = entry   // allTransactions is newest first, so `last` stays the newest
        }
        return seen.values
            .sorted {
                let aPrefix = $0.last.description.lowercased().hasPrefix(needle)
                let bPrefix = $1.last.description.lowercased().hasPrefix(needle)
                return aPrefix != bPrefix ? aPrefix : $0.count > $1.count
            }
            .prefix(limit)
            .map { entry in
                Suggestion(text: entry.last.description,
                           category: entry.categories.max { $0.value < $1.value }?.key ?? entry.last.category,
                           amount: entry.last.amount)
            }
    }

    // MARK: Recurring

    /// Asks the server to generate the recurring transactions due
    /// (`POST /recurring/sync`, row-locked, so concurrent clients can't double
    /// a month). Older servers lack the route: fall back to doing it here.
    func syncRecurring() async {
        guard !demo, isOnline, !sessionExpired else { return }
        struct Result: Decodable { let created: Int }
        struct Empty: Encodable {}
        do {
            let result: Result = try await api.post("/recurring/sync", Empty())
            if result.created > 0 { await recurringCreated(result.created) }
        } catch let error as APIError where error.status == 404 {
            await syncRecurringLocally()
        } catch {
            handle(error)
        }
    }

    private func recurringCreated(_ created: Int) async {
        for year in byYear.keys { await loadYear(year, force: true) }
        show(.success("\(created) recurring transaction\(created == 1 ? "" : "s") added"))
    }

    /// Port of `syncRecurring` in `src/services/recurring.ts`, for servers
    /// without the sync route. `lastPeriod` is the idempotency guard.
    private func syncRecurringLocally() async {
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
                                                      createdAt: Date.now.timeIntervalSince1970 * 1000,
                                                      paidBy: template.paidBy ?? ""))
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
            if created > 0 { await recurringCreated(created) }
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
            try? await Task.sleep(for: .seconds(toast.action == nil ? 2.6 : Self.undoWindow))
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
    var actionTitle: String? = nil
    var action: (() -> Void)? = nil

    static func == (a: Toast, b: Toast) -> Bool { a.id == b.id }

    static func success(_ message: String) -> Toast { Toast(kind: .success, message: message) }
    static func error(_ message: String) -> Toast { Toast(kind: .error, message: message) }
    static func info(_ message: String) -> Toast { Toast(kind: .info, message: message) }
}

/// A save that pushed a budget past 80% or 100% this month.
struct BudgetAlert {
    let message: String
    let over: Bool

    @MainActor
    static func crossed(before: [String: Double], after: [String: Double], limits: [String: Double],
                        category: String, store: AppStore) -> BudgetAlert? {
        for key in [category, Budgets.totalKey] {
            guard let limit = limits[key], limit > 0 else { continue }
            let was = (before[key] ?? 0) / limit, now = (after[key] ?? 0) / limit
            let name = key == Budgets.totalKey ? "Monthly budget" : (store.category(key)?.title ?? "Budget")
            if was < 1, now >= 1 {
                return BudgetAlert(message: "\(name) is over by \(Money.compact((after[key] ?? 0) - limit))", over: true)
            }
            if was < 0.8, now >= 0.8 {
                return BudgetAlert(message: "\(name) at \(Money.percent(now)) · \(Money.compact(limit - (after[key] ?? 0))) left", over: false)
            }
        }
        return nil
    }
}
