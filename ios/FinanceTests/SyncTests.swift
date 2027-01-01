import XCTest
@testable import Finance

/// Stub server: each test sets `handler`; every request is recorded with its body.
final class StubProtocol: URLProtocol {
    struct Recorded { let method: String; let path: String; let body: Data? }
    nonisolated(unsafe) static var handler: ((URLRequest, Data?) throws -> (Int, Data))?
    nonisolated(unsafe) static var recorded: [Recorded] = []

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        var body = request.httpBody
        if body == nil, let stream = request.httpBodyStream {
            stream.open()
            var data = Data()
            let buffer = UnsafeMutablePointer<UInt8>.allocate(capacity: 4096)
            while stream.hasBytesAvailable {
                let read = stream.read(buffer, maxLength: 4096)
                if read <= 0 { break }
                data.append(buffer, count: read)
            }
            buffer.deallocate()
            stream.close()
            body = data
        }
        Self.recorded.append(.init(method: request.httpMethod ?? "GET", path: request.url?.path ?? "", body: body))
        do {
            guard let handler = Self.handler else { throw URLError(.notConnectedToInternet) }
            let (status, data) = try handler(request, body)
            let response = HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: ["Content-Type": "application/json"])!
            client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: data)
            client?.urlProtocolDidFinishLoading(self)
        } catch {
            client?.urlProtocol(self, didFailWithError: error)
        }
    }

    override func stopLoading() {}
}

@MainActor
final class SyncTests: XCTestCase {
    private var store: AppStore!
    private var serverId = 0

    override func setUp() async throws {
        APIClient.shared.installTestProtocol(StubProtocol.self)
        StubProtocol.recorded = []
        StubProtocol.handler = nil
        AppStore.undoWindow = 0
        store = AppStore()
        store.phase = .signedIn
        store.user = AppUser(uid: "u1", email: "test@example.test", displayName: "Test", photoURL: nil, isAdmin: false)
    }

    override func tearDown() async throws {
        // Ends the delayed save too, or it lands on top of the next test's file.
        await store.persistNow()
        SnapshotStore.wipe()
    }

    // MARK: Helpers

    private var offline: (URLRequest, Data?) throws -> (Int, Data) {
        { _, _ in throw URLError(.notConnectedToInternet) }
    }

    /// Echoes creates/updates back as stored rows, like the real API.
    private var online: (URLRequest, Data?) throws -> (Int, Data) {
        { [unowned self] request, body in
            let method = request.httpMethod ?? "GET"
            let path = request.url?.path ?? ""
            if method == "POST", path.hasSuffix("/transactions"), let body {
                let payload = try JSONDecoder().decode(TransactionPayload.self, from: body)
                serverId += 1
                return (201, try JSONEncoder().encode(Transaction(id: "srv\(serverId)", payload: payload)))
            }
            if method == "PUT", let body {
                let payload = try JSONDecoder().decode(TransactionPayload.self, from: body)
                return (200, try JSONEncoder().encode(Transaction(id: String(path.split(separator: "/").last!), payload: payload)))
            }
            if method == "DELETE" { return (200, Data(#"{"ok":true}"#.utf8)) }
            return (200, Data("[]".utf8))
        }
    }

    private func payload(_ amount: Double, _ text: String = "Coffee") -> TransactionPayload {
        TransactionPayload(date: .now, amount: amount, description: text, category: "c1", type: .expense, tag: nil,
                           createdAt: Date.now.timeIntervalSince1970 * 1000 + 0.789)
    }

    private func settle() async {
        for _ in 0..<100 where store.isSyncing { try? await Task.sleep(for: .milliseconds(20)) }
        try? await Task.sleep(for: .milliseconds(50))
        for _ in 0..<100 where store.isSyncing { try? await Task.sleep(for: .milliseconds(20)) }
    }

    private var year: Int { Calendar.current.component(.year, from: .now) }
    private var rows: [Transaction] { store.transactions(year: year) }

    // MARK: Tests

    func testOfflineCreateShowsAtOnceAndSyncsLater() async throws {
        StubProtocol.handler = offline
        store.save(payload(4.5), editing: nil, repeatMonthly: false)
        XCTAssertEqual(rows.count, 1)
        XCTAssertTrue(rows[0].isLocal)
        await settle()
        XCTAssertFalse(store.isOnline)
        XCTAssertEqual(store.outbox.count, 1)

        StubProtocol.handler = online
        await store.flush()
        XCTAssertTrue(store.outbox.isEmpty)
        XCTAssertEqual(rows.map(\.id), ["srv1"])
        XCTAssertTrue(store.isOnline)

        // createdAt goes out as a whole number (bigint column).
        let post = try XCTUnwrap(StubProtocol.recorded.last { $0.method == "POST" })
        let json = try XCTUnwrap(JSONSerialization.jsonObject(with: post.body!) as? [String: Any])
        let createdAt = try XCTUnwrap(json["createdAt"] as? NSNumber)
        XCTAssertEqual(createdAt.doubleValue, createdAt.doubleValue.rounded())
    }

    func testEditBeforeSyncFoldsIntoTheCreate() async throws {
        StubProtocol.handler = offline
        store.save(payload(4.5), editing: nil, repeatMonthly: false)
        await settle()
        store.save(payload(6, "Cappuccino"), editing: rows[0], repeatMonthly: false)
        await settle()
        XCTAssertEqual(store.outbox.count, 1)
        XCTAssertEqual(store.outbox[0].kind, .create)
        XCTAssertEqual(store.outbox[0].payload?.amount, 6)

        StubProtocol.recorded = []
        StubProtocol.handler = online
        await store.flush()
        XCTAssertEqual(StubProtocol.recorded.map(\.method), ["POST"])
        XCTAssertEqual(rows.first?.description, "Cappuccino")
        XCTAssertEqual(rows.count, 1)
    }

    /// The server stored the create but the answer got lost.
    func testLostAnswerNeverDuplicatesNorDropsTheEdit() async throws {
        var stored: [String: Transaction] = [:]
        var loseAnswers = true
        let server: (URLRequest, Data?) throws -> (Int, Data) = { request, body in
            let path = request.url?.path ?? ""
            guard path.contains("/transactions"), let method = request.httpMethod, method != "GET" else { return (200, Data("[]".utf8)) }
            var id = String(path.split(separator: "/").last!)
            if method == "DELETE" { stored[id] = nil; return (200, Data(#"{"ok":true}"#.utf8)) }
            let payload = try JSONDecoder().decode(TransactionPayload.self, from: body!)
            if method == "POST" {
                let json = try JSONSerialization.jsonObject(with: body!) as? [String: Any]
                id = json?["id"] as? String ?? "missing"
                if stored[id] == nil { stored[id] = Transaction(id: id, payload: payload) }
            } else {
                stored[id] = Transaction(id: id, payload: payload)
            }
            if loseAnswers { throw URLError(.networkConnectionLost) }
            return (200, try JSONEncoder().encode(stored[id]!))
        }
        StubProtocol.handler = server
        store.save(payload(4.5), editing: nil, repeatMonthly: false)
        await settle()
        XCTAssertEqual(stored.count, 1)
        store.save(payload(6, "Cappuccino"), editing: rows[0], repeatMonthly: false)
        await settle()
        XCTAssertEqual(store.outbox.map(\.kind), [.create, .update])

        loseAnswers = false
        await store.flush()
        XCTAssertTrue(store.outbox.isEmpty)
        XCTAssertEqual(stored.values.map(\.amount), [6])
        XCTAssertEqual(rows.map(\.amount), [6])
        let id = try XCTUnwrap(rows.first?.id)
        XCTAssertNotNil(id.range(of: "^[A-Za-z0-9]{20,40}$", options: .regularExpression))

        // Same loss, then a delete: nothing may stay behind.
        loseAnswers = true
        store.save(payload(9, "Tea"), editing: nil, repeatMonthly: false)
        await settle()
        store.delete(try XCTUnwrap(rows.first { $0.description == "Tea" }))
        loseAnswers = false
        await settle()
        await store.flush()
        XCTAssertEqual(stored.values.map(\.amount), [6])
        XCTAssertEqual(rows.count, 1)
    }

    func testDeletingAnUnsyncedRowSendsNothing() async throws {
        StubProtocol.handler = offline
        store.save(payload(4.5), editing: nil, repeatMonthly: false)
        await settle()
        store.delete(rows[0])
        XCTAssertTrue(store.outbox.isEmpty)
        XCTAssertTrue(rows.isEmpty)

        StubProtocol.recorded = []
        StubProtocol.handler = online
        await store.flush()
        XCTAssertTrue(StubProtocol.recorded.isEmpty)
    }

    func testOfflineEditAndDeleteOfSyncedRows() async throws {
        StubProtocol.handler = online
        store.save(payload(10, "Lunch"), editing: nil, repeatMonthly: false)
        store.save(payload(20, "Dinner"), editing: nil, repeatMonthly: false)
        await settle()
        await store.flush()
        XCTAssertTrue(store.outbox.isEmpty)
        let lunch = try XCTUnwrap(rows.first { $0.description == "Lunch" })
        let dinner = try XCTUnwrap(rows.first { $0.description == "Dinner" })

        StubProtocol.handler = offline
        store.save(payload(12, "Lunch"), editing: lunch, repeatMonthly: false)
        store.delete(dinner)
        await settle()
        XCTAssertEqual(store.outbox.map(\.kind), [.update, .delete])

        StubProtocol.recorded = []
        StubProtocol.handler = online
        await store.flush()
        XCTAssertEqual(StubProtocol.recorded.map(\.method), ["PUT", "DELETE"])
        XCTAssertEqual(StubProtocol.recorded.map(\.path), ["/api/transactions/\(lunch.id)", "/api/transactions/\(dinner.id)"])
        XCTAssertEqual(rows.map(\.amount), [12])
    }

    func testRefreshKeepsWritesTheServerHasNotSeen() async throws {
        // The create keeps failing server-side; a refresh must not drop it.
        StubProtocol.handler = { request, _ in
            if request.httpMethod == "POST" { return (500, Data(#"{"error":"boom"}"#.utf8)) }
            let other = Transaction(id: "srv9", payload: TransactionPayload(
                date: .now, amount: 99, description: "From the web", category: "c1", type: .expense, tag: nil))
            return (200, try JSONEncoder().encode([other]))
        }
        store.save(payload(4.5), editing: nil, repeatMonthly: false)
        await settle()
        await store.loadYear(year, force: true)
        XCTAssertEqual(Set(rows.map(\.description)), ["Coffee", "From the web"])
        XCTAssertEqual(store.outbox.count, 1)
    }

    func testServerRejectionGivesUpAfterThreeTries() async throws {
        StubProtocol.handler = { _, _ in (400, Data(#"{"error":"bad"}"#.utf8)) }
        store.save(payload(4.5), editing: nil, repeatMonthly: false)
        await settle()
        await store.flush()
        await store.flush()
        XCTAssertTrue(store.outbox.isEmpty, "a permanently refused write must not block the queue")
    }

    func testSessionExpiryKeepsTheOutbox() async throws {
        StubProtocol.handler = { _, _ in (401, Data(#"{"error":"unauthorized"}"#.utf8)) }
        store.save(payload(4.5), editing: nil, repeatMonthly: false)
        await settle()
        XCTAssertTrue(store.sessionExpired)
        XCTAssertEqual(store.outbox.count, 1)
        XCTAssertEqual(store.phase, .signedIn)
    }

    func testUndoBeforeTheDeleteIsSent() async throws {
        AppStore.undoWindow = 60
        StubProtocol.handler = online
        store.save(payload(10, "Lunch"), editing: nil, repeatMonthly: false)
        await settle()
        let lunch = try XCTUnwrap(rows.first)
        store.delete(lunch)
        await settle()
        XCTAssertTrue(rows.isEmpty)
        XCTAssertEqual(store.outbox.map(\.kind), [.delete], "the delete waits out the undo window")
        store.undoDelete(lunch)
        await settle()
        XCTAssertEqual(rows.map(\.id), [lunch.id])
        XCTAssertTrue(store.outbox.isEmpty)
        XCTAssertFalse(StubProtocol.recorded.contains { $0.method == "DELETE" })
    }

    func testChecklistOfflineCreateToggleSync() async throws {
        StubProtocol.handler = offline
        store.addItem(.groceries, label: "Milk")
        await settle()
        let milk = try XCTUnwrap(store.items(.groceries).first)
        store.toggle(.groceries, milk)
        XCTAssertEqual(store.outbox.count, 1, "the toggle folds into the queued create")
        XCTAssertEqual(store.outbox[0].item?.checked, true)

        StubProtocol.handler = { request, body in
            (201, try JSONEncoder().encode(ChecklistItem(id: "g1", label: "Milk", checked: true, category: nil)))
        }
        await store.flush()
        XCTAssertEqual(store.items(.groceries).map(\.id), ["g1"])
        XCTAssertTrue(store.outbox.isEmpty)
    }

    func testItemNoteIsSentOnlyWhenChanged() async throws {
        StubProtocol.handler = { _, _ in
            (200, try JSONEncoder().encode([ChecklistItem(id: "g1", label: "Milk", checked: false, note: "2 bottles")]))
        }
        await store.loadList(.groceries)
        StubProtocol.handler = offline
        var milk = try XCTUnwrap(store.items(.groceries).first)
        store.toggle(.groceries, milk)
        XCTAssertNil(store.outbox[0].item?.note, "a tick leaves the note alone")

        milk = try XCTUnwrap(store.current(.groceries, "g1"))
        milk.note = nil
        store.updateItem(.groceries, milk)
        XCTAssertEqual(store.outbox.count, 1)
        XCTAssertEqual(store.outbox[0].item?.note, "", "clearing is said out loud")
        store.toggle(.groceries, milk)
        XCTAssertEqual(store.outbox[0].item?.note, "", "and survives a later fold")
    }

    func testItemPhotoOfflineThenUploads() async throws {
        StubProtocol.handler = offline
        store.addItem(.groceries, label: "Milk")
        await settle()
        let square = UIGraphicsImageRenderer(size: CGSize(width: 40, height: 20)).image { $0.fill(CGRect(x: 0, y: 0, width: 40, height: 20)) }
        let photo = try XCTUnwrap(ItemPhoto.compress(square))
        store.setPhoto(.groceries, store.items(.groceries)[0], photo)
        store.setPhoto(.groceries, store.items(.groceries)[0], photo)
        await settle()
        XCTAssertEqual(store.outbox.map(\.kind), [.listCreate, .listPhoto], "only the last photo is queued")
        let local = try XCTUnwrap(store.items(.groceries)[0].photoURL)
        XCTAssertNotNil(PhotoCache.shared.image(for: local))

        let url = "/api/groceries/photo/g1?v=1"
        StubProtocol.recorded = []
        StubProtocol.handler = { request, _ in
            let saved = ChecklistItem(id: "g1", label: "Milk", checked: false, photoURL: request.httpMethod == "PUT" ? url : nil)
            return (200, try JSONEncoder().encode(saved))
        }
        await store.flush()
        XCTAssertEqual(StubProtocol.recorded.last?.path, "/api/groceries/photo/g1", "the photo follows the server id")
        XCTAssertEqual(store.items(.groceries).map(\.photoURL), [url])
        XCTAssertNotNil(PhotoCache.shared.image(for: url))
        XCTAssertTrue(store.outbox.isEmpty)
        PhotoCache.shared.wipe()
    }

    func testItemPhotoCompression() throws {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let big = UIGraphicsImageRenderer(size: CGSize(width: 4000, height: 3000), format: format).image { ctx in
            for x in stride(from: 0, to: 4000, by: 16) {
                for y in stride(from: 0, to: 3000, by: 16) {
                    UIColor(hue: CGFloat.random(in: 0...1), saturation: 0.6, brightness: 0.8, alpha: 1).setFill()
                    ctx.fill(CGRect(x: x, y: y, width: 16, height: 16))
                }
            }
        }
        let photo = try XCTUnwrap(ItemPhoto.compress(big))
        XCTAssertEqual(photo.image.size, CGSize(width: 1280, height: 960))
        XCTAssertLessThan(photo.data.count, 1_000_000)
    }

    func testChecklistSearch() {
        let items = [ChecklistItem(id: "1", label: "Caffè macinato", checked: true), ChecklistItem(id: "2", label: "Latte", checked: true),
                     ChecklistItem(id: "3", label: "latte ", checked: false)]
        XCTAssertEqual(ChecklistSearch.filter(items, " CAFFE").map(\.id), ["1"])
        XCTAssertEqual(ChecklistSearch.filter(items, "att").map(\.id), ["2", "3"])
        XCTAssertEqual(ChecklistSearch.filter(items, " ").count, 3)
        XCTAssertEqual(ChecklistSearch.same(items, as: "LATTE")?.id, "3", "the open one wins")
        XCTAssertNil(ChecklistSearch.same(items, as: "lat"))
    }

    func testBudgetAlertWhenCrossingEightyPercent() async throws {
        StubProtocol.handler = offline
        store.categories = [Category(id: "c1", name: "groceries 🛒", type: .expense)]
        store.setBudgets(["c1": 100])
        store.save(payload(70), editing: nil, repeatMonthly: false)
        let alert = store.save(payload(15), editing: nil, repeatMonthly: false)
        XCTAssertEqual(alert?.over, false)
        XCTAssertTrue(alert?.message.hasPrefix("Groceries at 85%") ?? false, alert?.message ?? "nil")
        let over = store.save(payload(20), editing: nil, repeatMonthly: false)
        XCTAssertEqual(over?.over, true)
    }

    func testSuggestionsBringCategoryAndAmount() async throws {
        StubProtocol.handler = offline
        store.save(TransactionPayload(date: .now, amount: 42, description: "Esselunga", category: "c9", type: .expense, tag: nil), editing: nil, repeatMonthly: false)
        let hits = store.suggestions(for: "essel", type: .expense)
        XCTAssertEqual(hits.first?.text, "Esselunga")
        XCTAssertEqual(hits.first?.category, "c9")
        XCTAssertEqual(hits.first?.amount, 42)
    }

    func testBankContractDecodes() throws {
        let status = """
        {"redirectUrl":"https://x/bank/callback","inbox":2,
         "sessions":[{"id":"s1","aspspName":"Revolut","aspspCountry":"IT","status":"AUTHORIZED","validUntil":"2027-05-01T10:00:00.000Z"}],
         "accounts":[{"id":"a1","sessionId":"s1","aspspName":"Revolut","name":null,"iban":"LT12 3250 0123 4567 8901","currency":"EUR",
                      "enabled":true,"balance":120.5,"balanceAt":null,"lastSyncAt":"2026-12-19T22:00:00Z","lastSyncError":null},
                     {"id":"a2","sessionId":null,"aspspName":"Revolut","name":"USD","iban":null,"currency":"USD",
                      "enabled":true,"balance":50,"balanceAt":null,"lastSyncAt":null,"lastSyncError":null}]}
        """
        let decoded = try JSONDecoder().decode(BankStatus.self, from: Data(status.utf8))
        XCTAssertEqual(decoded.euroBalance, 120.5, "non-EUR accounts stay out of the total")
        XCTAssertEqual(decoded.accounts[0].last4, "8901")
        XCTAssertTrue(decoded.sessions[0].isValid)
        XCTAssertNotNil(decoded.lastSync)

        let page = """
        {"month":"2026-12","totals":{"in":10,"out":5},"movements":[{"id":"m1","accountId":"a1","aspspName":"Revolut",
         "accountName":null,"iban":null,"date":"2026-12-18","amount":5,"currency":"EUR","type":"expense",
         "counterparty":null,"description":"Coffee","status":"new","transactionId":null,"category":null}]}
        """
        let movements = try JSONDecoder().decode(MovementsPage.self, from: Data(page.utf8))
        XCTAssertEqual(movements.movements[0].payee, "Coffee")
        XCTAssertEqual(movements.movements[0].signed, -5)

        let inbox = """
        [{"id":"m1","accountId":"a1","aspspName":"Revolut","accountName":null,"date":"2026-12-18","amount":5,"currency":"EUR",
          "type":"expense","counterparty":"Bar","description":"Coffee","status":"new","transactionId":null,"suggestedCategory":"c1",
          "match":{"id":"t1","date":"2026-12-17","month":"December","year":"2026","amount":5,"description":"Coffee",
                   "category":"c1","type":"expense","tag":null,"createdAt":1797718315125}}]
        """
        let rows = try JSONDecoder().decode([InboxMovement].self, from: Data(inbox.utf8))
        XCTAssertEqual(rows[0].match?.id, "t1")
        XCTAssertEqual(rows[0].payee, "Bar")
    }

    func testSnapshotRoundTrip() async throws {
        StubProtocol.handler = offline
        store.save(payload(4.5), editing: nil, repeatMonthly: true)
        await settle()
        await store.persistNow()
        let snapshot = try XCTUnwrap(SnapshotStore.load())
        XCTAssertEqual(snapshot.userId, "u1")
        XCTAssertEqual(snapshot.outbox.map(\.kind), [.create, .recurring])
        XCTAssertEqual(snapshot.byYear[year]?.count, 1)
    }

    func testCategoryNameParsing() {
        XCTAssertEqual(CategoryName.parse("travel ✈️").emoji, "✈️")
        XCTAssertEqual(CategoryName.parse("travel ✈️").title, "Travel")
        XCTAssertEqual(CategoryName.parse("house 🏠").title, "House")
        XCTAssertNil(CategoryName.parse("Spesa").emoji)
        XCTAssertEqual(CategoryName.parse("Spesa").title, "Spesa")
    }
}
