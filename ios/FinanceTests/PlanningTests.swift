import XCTest
@testable import Finance

/// Payers, splits, the forecast and the other `Core/Planning.swift` shapes.
/// Uses `StubProtocol` from SyncTests.
@MainActor
final class PlanningTests: XCTestCase {
    private var store: AppStore!
    private var serverId = 0

    override func setUp() async throws {
        APIClient.shared.installTestProtocol(StubProtocol.self)
        StubProtocol.recorded = []
        StubProtocol.handler = { _, _ in throw URLError(.notConnectedToInternet) }
        AppStore.undoWindow = 0
        store = AppStore()
        store.phase = .signedIn
        store.user = AppUser(uid: "u1", email: "test@example.test", displayName: "Test", photoURL: nil, isAdmin: true)
    }

    override func tearDown() async throws {
        await store.persistNow() // ends the delayed save, see SyncTests
        SnapshotStore.wipe()
    }

    // MARK: Helpers

    /// Like the server: "" is stored as nobody, and creates get an id.
    private var online: (URLRequest, Data?) throws -> (Int, Data) {
        { [unowned self] request, body in
            guard let body, let method = request.httpMethod, method == "POST" || method == "PUT" else { return (200, Data(#"{"ok":true}"#.utf8)) }
            let path = request.url?.path ?? ""
            if path.hasSuffix("/recurring") { return (201, body.replacingId("r1")) }
            let payload = try JSONDecoder().decode(TransactionPayload.self, from: body)
            serverId += method == "POST" ? 1 : 0
            let id = method == "POST" ? "srv\(serverId)" : String(path.split(separator: "/").last!)
            return (200, try JSONEncoder().encode(Transaction(id: id, payload: payload)))
        }
    }

    private func payload(_ amount: Double, category: String = "c1", paidBy: String? = nil, recurringId: String? = nil) -> TransactionPayload {
        TransactionPayload(date: .now, amount: amount, description: "Shop", category: category, type: .expense, tag: nil,
                           recurringId: recurringId, createdAt: 1_000, paidBy: paidBy)
    }

    private func json<T: Encodable>(_ value: T) throws -> [String: Any] {
        try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(value)) as? [String: Any])
    }

    private func settle() async {
        try? await Task.sleep(for: .milliseconds(50))
        for _ in 0..<100 where store.isSyncing { try? await Task.sleep(for: .milliseconds(20)) }
    }

    private var rows: [Transaction] { store.transactions(year: Calendar.current.component(.year, from: .now)) }

    // MARK: Split maths

    func testFirstPartTakesWhatRemainsToTheCent() {
        XCTAssertEqual(SplitMath.amounts(total: 100, others: [33.33, 33.33]), [33.34, 33.33, 33.33])
        // 0.1 + 0.2 is not 0.3 in floating point; in cents it is.
        let amounts = SplitMath.amounts(total: 0.3, others: [0.1])
        XCTAssertEqual(amounts, [0.2, 0.1])
        XCTAssertTrue(SplitMath.isValid(total: 0.3, amounts: amounts))
    }

    func testSplitNeedsTwoPositivePartsThatAddUp() {
        XCTAssertFalse(SplitMath.isValid(total: 10, amounts: [10]))
        XCTAssertFalse(SplitMath.isValid(total: 10, amounts: [10, 0]))
        XCTAssertFalse(SplitMath.isValid(total: 10, amounts: SplitMath.amounts(total: 10, others: [12])), "more than the total")
        XCTAssertFalse(SplitMath.isValid(total: 10, amounts: [5, 4.99]))
        XCTAssertTrue(SplitMath.isValid(total: 10, amounts: [5.01, 4.99]))
    }

    func testSplitPayloads() {
        let parts = SplitMath.payloads(of: payload(30, paidBy: "", recurringId: "r1"), categories: ["c1", "c2"], amounts: [20, 10], splitId: "s1")
        XCTAssertEqual(parts.map(\.category), ["c1", "c2"])
        XCTAssertEqual(parts.map(\.amount), [20, 10])
        XCTAssertEqual(parts.map(\.splitId), ["s1", "s1"])
        XCTAssertEqual(parts.map(\.paidBy), ["", ""])
        XCTAssertEqual(parts.map(\.recurringId), ["r1", nil], "one row per month belongs to the template")
        XCTAssertEqual(parts.map(\.createdAt), [1_000, 1_001])
    }

    // MARK: Split through the outbox

    func testNewSplitQueuesOneCreatePerPart() async throws {
        let parts = SplitMath.payloads(of: payload(30), categories: ["c1", "c2", "c3"], amounts: [15, 10, 5])
        store.saveSplit(parts, editing: nil)
        await settle()
        XCTAssertEqual(store.outbox.map(\.kind), [.create, .create, .create])
        XCTAssertEqual(rows.reduce(0) { $0 + $1.amount }, 30)
        XCTAssertEqual(Set(rows.map(\.splitId)).count, 1)
        XCTAssertNotNil(rows.first?.splitId)

        StubProtocol.recorded = []
        StubProtocol.handler = online
        await store.flush()
        XCTAssertEqual(StubProtocol.recorded.filter { $0.path == "/api/transactions" }.map(\.method), ["POST", "POST", "POST"])
        XCTAssertTrue(store.outbox.isEmpty)
        XCTAssertEqual(rows.count, 3)
        XCTAssertEqual(Set(rows.map(\.splitId)).count, 1, "still tied after the server's ids came in")
    }

    func testSplittingAnExistingRowUpdatesItAndCreatesTheRest() async throws {
        StubProtocol.handler = online
        store.save(payload(30), editing: nil, repeatMonthly: false)
        await settle()
        let original = try XCTUnwrap(rows.first)
        XCTAssertEqual(original.id, "srv1")

        StubProtocol.handler = { _, _ in throw URLError(.notConnectedToInternet) }
        store.saveSplit(SplitMath.payloads(of: TransactionPayload(original), categories: ["c1", "c2"], amounts: [18, 12]), editing: original)
        await settle()
        XCTAssertEqual(store.outbox.map(\.kind), [.update, .create])
        XCTAssertEqual(store.outbox.first?.transactionId, "srv1")
        XCTAssertEqual(rows.map(\.amount).sorted(), [12, 18])
    }

    // MARK: Payer

    func testPayerEncoding() throws {
        XCTAssertNil(try json(payload(1))["paidBy"], "unknown is left out")
        XCTAssertEqual(try json(payload(1, paidBy: ""))["paidBy"] as? String, "", "shared is said out loud")
        XCTAssertEqual(try json(payload(1, paidBy: "u2"))["paidBy"] as? String, "u2")

        XCTAssertNil(Transaction(id: "t", payload: payload(1, paidBy: "")).paidBy, "and reads back as shared")
        let theirs = Transaction(id: "t", payload: payload(1, paidBy: "u2"))
        XCTAssertEqual(TransactionPayload(theirs).paidBy, "u2")
        var shared = theirs
        shared.paidBy = nil
        shared.splitId = "s1"
        XCTAssertEqual(TransactionPayload(shared).paidBy, "")
        XCTAssertEqual(TransactionPayload(shared).splitId, "s1")
    }

    func testAnUnsetPayerIsTheUserAndEditsKeepTheStoredOne() async throws {
        store.save(payload(5), editing: nil, repeatMonthly: false)
        XCTAssertEqual(rows.first?.paidBy, "u1")
        var row = try XCTUnwrap(rows.first)
        store.save(payload(6, paidBy: ""), editing: row, repeatMonthly: false)
        XCTAssertNil(rows.first?.paidBy)
        XCTAssertEqual(store.outbox.first?.payload?.paidBy, "", "the fold keeps the explicit shared")
        row = try XCTUnwrap(rows.first)
        store.save(payload(7), editing: row, repeatMonthly: false)
        XCTAssertEqual(store.outbox.first?.payload?.paidBy, "")
    }

    func testUndoingASentDeleteKeepsPayerAndSplit() async throws {
        StubProtocol.handler = online
        var shared = payload(9, paidBy: "")
        shared.splitId = "s1"
        store.save(shared, editing: nil, repeatMonthly: false)
        await settle()
        let row = try XCTUnwrap(rows.first)
        store.delete(row)
        await settle()
        await store.flush()
        XCTAssertTrue(rows.isEmpty)

        StubProtocol.handler = { _, _ in throw URLError(.notConnectedToInternet) }
        store.undoDelete(row)
        let create = try XCTUnwrap(store.outbox.first)
        XCTAssertEqual(create.kind, .create)
        XCTAssertEqual(create.payload?.paidBy, "")
        XCTAssertEqual(create.payload?.splitId, "s1")
    }

    func testRepeatingKeepsThePayer() async throws {
        store.save(payload(9, paidBy: "u2"), editing: nil, repeatMonthly: true)
        XCTAssertEqual(store.outbox.last?.kind, .recurring)
        XCTAssertEqual(store.outbox.last?.recurring?.paidBy, "u2")
        // An edited template goes back whole, payer included.
        let template = Recurring(id: "r1", description: "Rent", amount: 1, category: "c1", type: .expense, dayOfMonth: 1, active: true,
                                 lastPeriod: "2026-12", paidBy: "u2")
        XCTAssertEqual(try json(template)["paidBy"] as? String, "u2")
    }

    // MARK: Older data

    func testSnapshotFromAnEarlierBuildDecodes() throws {
        let old = """
        {"userId":"u1","categories":[],"tags":[],"usage":{},"savedAt":0,
         "byYear":{"2026":[{"id":"t1","date":"2026-12-01","month":"December","year":"2026","amount":5,"description":"Bar","category":"c1","type":"expense"}]},
         "outbox":[{"id":"6F9619FF-8B86-D011-B42D-00C04FC964FF","kind":"create","transactionId":"local-1","attempts":0,
                    "payload":{"date":"2026-12-02","month":"December","year":"2026","amount":7,"description":"Pizza","category":"c2","type":"expense","createdAt":1}},
                   {"id":"6F9619FF-8B86-D011-B42D-00C04FC964FE","kind":"recurring","transactionId":"","attempts":0,
                    "recurring":{"description":"Rent","amount":9,"category":"c3","type":"expense","dayOfMonth":1,"active":true,"lastPeriod":"2026-12","createdAt":1}}]}
        """
        let snapshot = try JSONDecoder().decode(Snapshot.self, from: Data(old.utf8))
        XCTAssertNil(snapshot.household)
        XCTAssertEqual(snapshot.byYear[2026]?.first?.id, "t1")
        XCTAssertNil(snapshot.byYear[2026]?.first?.paidBy)
        XCTAssertEqual(snapshot.outbox.count, 2)
        XCTAssertNil(snapshot.outbox[0].payload?.paidBy)
        XCTAssertNil(snapshot.outbox[1].recurring?.paidBy)
    }

    func testPushPrefsFromAnEarlierBuildKeepTheirValues() throws {
        let old = #"{"budget":false,"partner":true,"bank":false,"consent":true,"largeExpense":250}"#
        let prefs = try JSONDecoder().decode(PushStore.Prefs.self, from: Data(old.utf8))
        XCTAssertFalse(prefs.budget)
        XCTAssertEqual(prefs.largeExpense, 250)
        XCTAssertTrue(prefs.digest)
        XCTAssertEqual(try json(prefs)["digest"] as? Bool, true)
    }

    // MARK: Server shapes

    func testServerShapesDecode() throws {
        let forecast = """
        {"month":"2026-12","basis":"income","available":3000,"income":2850,"expectedIncome":150,"spent":1200.5,"bills":61,"safe":1738.5,
         "daysLeft":2,"perDay":869.25,"dailyUsual":38.6,"projectedSpent":1300,"projectedCash":null,
         "upcoming":[{"label":"Spotify","date":"2026-12-30","amount":11.99,"type":"expense","categoryId":null,"source":"detected"}]}
        """
        let f = try JSONDecoder().decode(Forecast.self, from: Data(forecast.utf8))
        XCTAssertEqual(f.basis, .income)
        XCTAssertNil(f.projectedCash)
        XCTAssertEqual(f.upcoming.first?.source, .detected)

        let subscription = """
        [{"key":"netflix","label":"Netflix","type":"expense","everyMonths":1,"amount":15.99,"fixed":true,"lastDate":"2026-12-05","nextDate":"2027-01-05",
          "count":9,"categoryId":null,"paidBy":null,"priceChange":{"from":13.99,"to":15.99,"date":"2026-12-05"},"yearly":191.88,"templateId":null,"ignored":false}]
        """
        let item = try XCTUnwrap(JSONDecoder().decode([Subscription].self, from: Data(subscription.utf8)).first)
        XCTAssertTrue(item.canRepeat)
        XCTAssertTrue(item.schedule.hasPrefix("Monthly · next "), item.schedule)

        let household = """
        {"members":[{"uid":"u1","name":"Anna","photoURL":null},{"uid":"u2","name":"Mario","photoURL":"/x"}],"settleUp":true,"settledAt":1766000000000,
         "paid":{"u1":0,"u2":40},"transfers":[{"from":"u1","to":"u2","amount":20}]}
        """
        let h = try JSONDecoder().decode(Household.self, from: Data(household.utf8))
        XCTAssertEqual(h.transfers.first?.amount, 20)

        let rules = #"[{"id":"b1","pattern":"ESSELUNGA","type":"expense","action":"import","category":"c1","tag":null}]"#
        XCTAssertEqual(try JSONDecoder().decode([BankRule].self, from: Data(rules.utf8)).first?.action, .import)
    }

    func testHouseholdNamesTheOtherPayer() async throws {
        StubProtocol.handler = { request, _ in
            guard request.url?.path.hasSuffix("/household") == true else { return (200, Data("[]".utf8)) }
            return (200, Data(#"{"members":[{"uid":"u1","name":"Anna"},{"uid":"u2","name":"Mario"}],"settleUp":false,"settledAt":null,"paid":{},"transfers":[]}"#.utf8))
        }
        await store.loadHousehold()
        XCTAssertEqual(store.members.map(\.name), ["Anna", "Mario"])
        XCTAssertNil(store.otherPayer(Transaction(id: "a", payload: payload(1, paidBy: "u1"))))
        XCTAssertEqual(store.otherPayer(Transaction(id: "b", payload: payload(1, paidBy: "u2"))), "Mario")
        XCTAssertNil(store.otherPayer(Transaction(id: "c", payload: payload(1, paidBy: ""))))
    }

    func testForecastSurvivesARelaunch() throws {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("forecast-\(UUID().uuidString).json")
        defer { try? FileManager.default.removeItem(at: url) }
        let first = ForecastStore(cacheURL: url)
        XCTAssertNil(first.forecast)
        first.adopt(Forecast(month: "2026-12", basis: .budget, available: 100, income: 0, expectedIncome: 0, spent: 40, bills: 10, safe: 50,
                             daysLeft: 5, perDay: 10, dailyUsual: 8, projectedSpent: 90, projectedCash: nil, upcoming: []))
        XCTAssertEqual(ForecastStore(cacheURL: url).forecast?.safe, 50)
        first.wipe()
        XCTAssertNil(ForecastStore(cacheURL: url).forecast)
    }

    // MARK: Set aside

    func testPotMonthlyAmount() throws {
        let today = try XCTUnwrap(DateFormatting.day(from: "2026-12-30"))
        var pot = SavingsPot(id: "g1", label: "Trip", amount: 1_000, saved: 400, date: "2027-06-15")
        let plan = try XCTUnwrap(pot.monthly(today: today))
        XCTAssertEqual(plan.amount, 86, "600 over December to June, rounded up")
        XCTAssertEqual(plan.by.title, "June 2027")
        pot.saved = 1_000
        XCTAssertTrue(pot.isReached)
        XCTAssertNil(pot.monthly(today: today))
        pot.saved = 0
        pot.date = "2026-01-01"
        XCTAssertNil(pot.monthly(today: today), "a date behind asks for nothing")
        pot.date = nil
        XCTAssertNil(pot.monthly(today: today))
    }

    func testGroceriesReadAToZ() {
        let items = ["zucchine", "Pile 10", "Èclair", "Uova", "pile 2", " Burro"].map { ChecklistItem(id: $0, label: $0, checked: false) }
        XCTAssertEqual(ChecklistSearch.alphabetical(items).map { $0.label.trimmingCharacters(in: .whitespaces) },
                       ["Burro", "Èclair", "pile 2", "Pile 10", "Uova", "zucchine"])
    }
}

private extension Data {
    /// The object with an `id`, as a create answers.
    func replacingId(_ id: String) -> Data {
        var object = (try? JSONSerialization.jsonObject(with: self) as? [String: Any]) ?? [:]
        object["id"] = id
        return (try? JSONSerialization.data(withJSONObject: object)) ?? self
    }
}
