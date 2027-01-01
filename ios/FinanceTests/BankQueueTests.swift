import XCTest
@testable import Finance

/// Offline bank actions: applied at once, queued in `bank.json`, replayed in
/// order. Uses `StubProtocol` from SyncTests.
@MainActor
final class BankQueueTests: XCTestCase {
    private var store: AppStore!
    private var bank: BankStore!
    private var cache: URL!
    private var serverId = 0

    override func setUp() async throws {
        APIClient.shared.installTestProtocol(StubProtocol.self)
        StubProtocol.recorded = []
        StubProtocol.handler = nil
        AppStore.undoWindow = 0
        store = AppStore()
        store.phase = .signedIn
        store.user = AppUser(uid: "u1", email: "test@example.test", displayName: "Test", photoURL: nil, isAdmin: false)
        cache = FileManager.default.temporaryDirectory.appendingPathComponent("bank-\(UUID().uuidString).json")
        bank = BankStore(app: store, cacheURL: cache)
    }

    override func tearDown() async throws {
        await bank.persisted()
        try? FileManager.default.removeItem(at: cache)
        await store.persistNow() // ends the delayed save, see SyncTests
        SnapshotStore.wipe()
    }

    // MARK: Helpers

    private let today = DateFormatting.iso(.now)

    private func movement(_ id: String, _ amount: Double = 12.5, currency: String = "EUR", eur: Double? = nil) -> InboxMovement {
        InboxMovement(id: id, accountId: "a1", aspspName: "Revolut", accountName: nil, date: today, amount: amount,
                      currency: currency, type: .expense, counterparty: "Bar", description: "Card payment", status: .new,
                      transactionId: nil, suggestedCategory: nil, match: nil, amountEur: eur)
    }

    private var offline: (URLRequest, Data?) throws -> (Int, Data) {
        { _, _ in throw URLError(.notConnectedToInternet) }
    }

    /// Ledger creates echo back with server ids; bank writes answer ok;
    /// inbox reads return `inbox`.
    private func online(inbox: [InboxMovement] = [], linkStatus: Int = 200) -> (URLRequest, Data?) throws -> (Int, Data) {
        { [unowned self] request, body in
            let method = request.httpMethod ?? "GET"
            let path = request.url?.path ?? ""
            if method == "POST", path.hasSuffix("/api/transactions"), let body {
                let payload = try JSONDecoder().decode(TransactionPayload.self, from: body)
                serverId += 1
                return (201, try JSONEncoder().encode(Transaction(id: "srv\(serverId)", payload: payload)))
            }
            if path.hasSuffix("/link") { return (linkStatus, Data(linkStatus == 200 ? #"{"ok":true}"#.utf8 : #"{"error":"already handled"}"#.utf8)) }
            if path.hasSuffix("/unlink") { return (200, Data(#"{"ok":true}"#.utf8)) }
            if path.hasSuffix("/bank/transactions/status") { return (200, Data(#"{"updated":1}"#.utf8)) }
            if path.hasSuffix("/bank/transactions") { return (200, try JSONEncoder().encode(inbox)) }
            if path.hasSuffix("/bank/status") {
                return (200, Data(#"{"redirectUrl":null,"inbox":\#(inbox.count),"sessions":[],"accounts":[]}"#.utf8))
            }
            return (200, Data("[]".utf8))
        }
    }

    private func settle() async {
        for _ in 0..<100 where store.isSyncing || bank.isFlushing { try? await Task.sleep(for: .milliseconds(20)) }
        try? await Task.sleep(for: .milliseconds(50))
        for _ in 0..<100 where store.isSyncing || bank.isFlushing { try? await Task.sleep(for: .milliseconds(20)) }
    }

    private func body(_ record: StubProtocol.Recorded) throws -> [String: Any] {
        try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(record.body)) as? [String: Any])
    }

    private func seedInbox(_ rows: [InboxMovement]) async {
        StubProtocol.handler = online(inbox: rows)
        await bank.loadInbox()
        XCTAssertEqual(bank.inbox.map(\.id), rows.map(\.id))
        StubProtocol.recorded = []
    }

    // MARK: Tests

    func testOfflineDismissAppliesAtOnceAndReplays() async throws {
        await seedInbox([movement("m1"), movement("m2")])
        StubProtocol.handler = offline
        await bank.setStatus(["m1"], to: .dismissed)
        await settle()
        XCTAssertEqual(bank.inbox.map(\.id), ["m2"])
        XCTAssertEqual(bank.dismissed.map(\.id), ["m1"])
        XCTAssertEqual(bank.queue.map(\.kind), [.status])

        StubProtocol.recorded = []
        StubProtocol.handler = online(inbox: [movement("m2")])
        await bank.flush()
        XCTAssertTrue(bank.queue.isEmpty)
        let post = try XCTUnwrap(StubProtocol.recorded.first { $0.path == "/api/bank/transactions/status" })
        XCTAssertEqual(try body(post)["ids"] as? [String], ["m1"])
        XCTAssertEqual(try body(post)["status"] as? String, "dismissed")
    }

    func testReadsKeepQueuedActions() async throws {
        await seedInbox([movement("m1"), movement("m2")])
        StubProtocol.handler = offline
        await bank.setStatus(["m1"], to: .dismissed)
        await settle()

        // The server has not seen the dismiss yet: a read must not bring m1 back.
        StubProtocol.handler = { request, body in
            if request.url?.path.hasSuffix("/status") == true, request.httpMethod == "POST" { throw URLError(.notConnectedToInternet) }
            return try self.online(inbox: [self.movement("m1"), self.movement("m2")])(request, body)
        }
        await bank.loadInbox()
        XCTAssertEqual(bank.inbox.map(\.id), ["m2"])
        XCTAssertEqual(bank.queue.count, 1)
    }

    func testOfflineImportShowsInTheLedgerAndLinksAfterTheCreateSyncs() async throws {
        await seedInbox([movement("m1", 18, currency: "USD", eur: 17.14)])
        StubProtocol.handler = offline
        let done = await bank.importMovement(bank.inbox[0], category: "c1", description: "Steam", tag: nil)
        XCTAssertTrue(done)
        await settle()

        let year = Calendar.current.component(.year, from: .now)
        let local = try XCTUnwrap(store.transactions(year: year).first)
        XCTAssertTrue(local.isLocal)
        XCTAssertEqual(local.amount, 17.14, "a foreign movement comes in converted to euros")
        XCTAssertTrue(bank.inbox.isEmpty)
        XCTAssertEqual(bank.queue.first?.transactionId, local.id)
        XCTAssertEqual(store.outbox.map(\.kind), [.create])

        StubProtocol.recorded = []
        StubProtocol.handler = online()
        // The link waits for the ledger: nothing goes out before the create.
        await bank.flush()
        XCTAssertFalse(StubProtocol.recorded.contains { $0.path.hasSuffix("/link") })
        XCTAssertEqual(bank.queue.count, 1)

        await store.flush()
        await bank.flush()
        XCTAssertTrue(bank.queue.isEmpty)
        let link = try XCTUnwrap(StubProtocol.recorded.first { $0.path == "/api/bank/transactions/m1/link" })
        XCTAssertEqual(try body(link)["transactionId"] as? String, "srv1")
        XCTAssertEqual(try body(link)["imported"] as? Bool, true)
        XCTAssertEqual(store.transactions(year: year).map(\.id), ["srv1"])
    }

    func testOnlineImportUsesTheServerImport() async throws {
        await seedInbox([movement("m1")])
        StubProtocol.handler = { request, body in
            if request.url?.path.hasSuffix("/import") == true {
                let saved = Transaction(id: "srv7", payload: TransactionPayload(date: .now, amount: 12.5, description: "Bar",
                                                                               category: "c1", type: .expense, tag: nil))
                return (201, try JSONEncoder().encode(saved))
            }
            return try self.online()(request, body)
        }
        let done = await bank.importMovement(bank.inbox[0], category: "c1", description: "Bar", tag: nil)
        XCTAssertTrue(done)
        XCTAssertTrue(bank.queue.isEmpty)
        XCTAssertTrue(store.outbox.isEmpty)
        XCTAssertEqual(store.transactions(year: Calendar.current.component(.year, from: .now)).map(\.id), ["srv7"])
    }

    func testDeletingTheImportBeforeItSyncsDropsTheLink() async throws {
        await seedInbox([movement("m1")])
        StubProtocol.handler = offline
        await bank.importMovement(bank.inbox[0], category: "c1", description: "Bar", tag: nil)
        await settle()
        let year = Calendar.current.component(.year, from: .now)
        store.delete(try XCTUnwrap(store.transactions(year: year).first))
        await settle()

        StubProtocol.recorded = []
        StubProtocol.handler = online(inbox: [movement("m1")])
        await bank.flush()
        XCTAssertTrue(bank.queue.isEmpty)
        XCTAssertFalse(StubProtocol.recorded.contains { $0.path.hasSuffix("/link") })
        XCTAssertEqual(bank.inbox.map(\.id), ["m1"], "the movement is back to review")
    }

    func testConflictIsDroppedNotRetried() async throws {
        await seedInbox([movement("m1")])
        let match = Transaction(id: "t9", payload: TransactionPayload(date: .now, amount: 12.5, description: "Bar",
                                                                       category: "c1", type: .expense, tag: nil))
        StubProtocol.handler = online(inbox: [], linkStatus: 409)
        await bank.link(bank.inbox[0], to: match)
        await settle()
        XCTAssertTrue(bank.queue.isEmpty)
        XCTAssertEqual(StubProtocol.recorded.filter { $0.path.hasSuffix("/link") }.count, 1)
    }

    func testUnlinkPutsTheMovementBackAndReplays() async throws {
        let row = BankMovement(id: "m1", accountId: "a1", aspspName: "Revolut", accountName: nil, iban: nil, date: today,
                               amount: 9.99, currency: "EUR", type: .expense, counterparty: "Spotify", description: "Card",
                               status: .imported, transactionId: "t1", category: "c8", matchedBy: "auto")
        XCTAssertTrue(row.canUnlink)
        StubProtocol.handler = offline
        bank.unlink(row)
        await settle()
        XCTAssertEqual(bank.inbox.map(\.id), ["m1"])
        XCTAssertEqual(bank.queue.map(\.kind), [.unlink])

        StubProtocol.recorded = []
        StubProtocol.handler = online()
        await bank.flush()
        XCTAssertTrue(bank.queue.isEmpty)
        XCTAssertEqual(StubProtocol.recorded.map(\.path), ["/api/bank/transactions/m1/unlink"])
    }

    func testQueueSurvivesARestart() async throws {
        await seedInbox([movement("m1")])
        StubProtocol.handler = offline
        await bank.setStatus(["m1"], to: .dismissed)
        await settle()
        await bank.persisted()

        let reopened = BankStore(app: store, cacheURL: cache)
        XCTAssertEqual(reopened.queue.map(\.kind), [.status])
        XCTAssertEqual(reopened.queue.first?.ids, ["m1"])
        XCTAssertTrue(reopened.inbox.isEmpty)
    }

    func testForeignAmountsDecode() throws {
        let json = """
        {"month":"2026-12","totals":{"in":0,"out":28.24},"movements":[
         {"id":"m1","accountId":"a4","aspspName":"Revolut","accountName":"USD","iban":null,"date":"2026-12-18","amount":18,
          "currency":"USD","amountEur":17.14,"original":{"amount":18,"currency":"USD"},"type":"expense","counterparty":"Steam",
          "description":"Card","status":"new","transactionId":null,"matchedBy":null,"category":null},
         {"id":"m2","accountId":"a2","aspspName":"Revolut","accountName":"Main","iban":null,"date":"2026-12-17","amount":11.10,
          "currency":"EUR","amountEur":11.10,"original":{"amount":12,"currency":"USD"},"type":"expense","counterparty":"Amazon",
          "description":"Card","status":"imported","transactionId":"t1","matchedBy":"auto","category":"c1"},
         {"id":"m3","accountId":"a4","aspspName":"Revolut","accountName":"USD","iban":null,"date":"2026-12-17","amount":5,
          "currency":"USD","amountEur":null,"original":{"amount":5,"currency":"USD"},"type":"expense","counterparty":null,
          "description":"Fee","status":"new","transactionId":null,"matchedBy":null,"category":null}]}
        """
        let page = try JSONDecoder().decode(MovementsPage.self, from: Data(json.utf8))
        XCTAssertEqual(page.movements[0].signed, -17.14)
        XCTAssertEqual(page.movements[0].foreignText, "$18.00")
        XCTAssertEqual(page.movements[1].foreignText, "$12.00")
        XCTAssertTrue(page.movements[1].canUnlink)
        XCTAssertNil(page.movements[2].eur)
        XCTAssertEqual(page.movements[2].foreignText, "USD")

        let status = """
        {"redirectUrl":null,"inbox":0,"sessions":[],"accounts":[
         {"id":"a1","sessionId":null,"aspspName":"Revolut","name":null,"iban":null,"currency":"EUR","enabled":true,"balance":100,
          "balanceEur":100,"balanceAt":null,"lastSyncAt":null,"lastSyncError":null},
         {"id":"a2","sessionId":null,"aspspName":"Revolut","name":"USD","iban":null,"currency":"USD","enabled":true,"balance":104,
          "balanceEur":99.05,"balanceAt":null,"lastSyncAt":null,"lastSyncError":null}]}
        """
        let decoded = try JSONDecoder().decode(BankStatus.self, from: Data(status.utf8))
        XCTAssertEqual(decoded.euroBalance, 199.05, accuracy: 0.001)
    }
}
