import XCTest
@testable import Finance

/// Investments: the API's JSON, allocation, quantity input, and the goal
/// pace once net worth includes investments.
final class InvestmentsTests: XCTestCase {
    private func decode<T: Decodable>(_ type: T.Type, _ json: String) throws -> T {
        try JSONDecoder().decode(T.self, from: Data(json.utf8))
    }

    // MARK: Decoding

    func testPortfolioDecodesWithNullFields() throws {
        let json = """
        {"asOf":"2026-12-20T09:15:00.000Z",
         "totals":{"value":41504.61,"cost":24282.04,"gain":17222.57,"gainPct":0.7092,"day":228.4,"dayPct":0.0055},
         "brokers":[{"broker":"Degiro","value":33321.8,"cost":17609.29,"gain":15712.51}],
         "holdings":[
           {"id":"h1","ownerId":null,"broker":"Degiro","name":"Vanguard S&P 500 UCITS ETF USD Dis","isin":"IE00B3XXRP09",
            "symbol":"VUSA.AS","quantity":200,"avgPrice":72.1434,"manualPrice":null,"price":129.349,"priceCurrency":"EUR",
            "priceEur":129.349,"priceAt":"2026-12-20T09:15:00.000Z","priceSource":"quote","value":25869.8,"cost":14428.68,
            "gain":11441.12,"gainPct":0.793,"day":108.2},
           {"id":"h2","ownerId":"u1","broker":"Fineco","name":"Old fund","isin":null,"symbol":null,"quantity":1.5,
            "avgPrice":null,"manualPrice":null,"price":null,"priceCurrency":null,"priceEur":null,"priceAt":null,
            "priceSource":"none","value":null,"cost":null,"gain":null,"gainPct":null,"day":null}
         ]}
        """
        let p = try decode(Portfolio.self, json)
        XCTAssertEqual(p.totals.value, 41504.61)
        XCTAssertEqual(p.totals.gainPct ?? 0, 0.7092, accuracy: 0.00001)
        XCTAssertNotNil(p.asOfDate)
        XCTAssertEqual(p.holdings.count, 2)
        XCTAssertEqual(p.holdings[0].priceSource, .quote)
        XCTAssertEqual(p.holdings[0].quantity, 200)
        let empty = p.holdings[1]
        XCTAssertEqual(empty.priceSource, .none)
        XCTAssertNil(empty.value)
        XCTAssertNil(empty.isin)
        XCTAssertNil(empty.gainPct)
        XCTAssertEqual(empty.ownerId, "u1")
        // A broker missing from `brokers` still gets a section.
        XCTAssertEqual(p.sections.map(\.broker.broker).sorted(), ["Degiro", "Fineco"])
    }

    func testEmptyPortfolioAndRefreshResponseDecode() throws {
        let p = try decode(Portfolio.self, """
        {"updated":0,"asOf":null,"totals":{"value":0,"cost":0,"gain":0,"gainPct":null,"day":0,"dayPct":null},"brokers":[],"holdings":[]}
        """)
        XCTAssertTrue(p.isEmpty)
        XCTAssertNil(p.asOf)
        XCTAssertNil(p.totals.dayPct)
    }

    func testUnknownPriceSourceFallsBackToNone() throws {
        let h = try decode(Holding.self, """
        {"id":"x","ownerId":null,"broker":"B","name":"N","isin":null,"symbol":null,"quantity":1,"avgPrice":null,
         "manualPrice":null,"price":null,"priceCurrency":null,"priceEur":null,"priceAt":null,"priceSource":"later",
         "value":null,"cost":null,"gain":null,"gainPct":null,"day":null}
        """)
        XCTAssertEqual(h.priceSource, .none)
    }

    func testLookupAndProjectionDecode() throws {
        struct Response: Decodable { var results: [LookupResult] }
        let r = try decode(Response.self, """
        {"results":[{"symbol":"VWCE.DE","name":"Vanguard FTSE All-World","exchange":"GER","type":"ETF","price":169.28,"currency":"EUR","priceEur":169.28},
                    {"symbol":"VWRA.L","name":"Vanguard FTSE All-World","exchange":null,"type":null,"price":null,"currency":null,"priceEur":null}]}
        """)
        XCTAssertEqual(r.results.map(\.symbol), ["VWCE.DE", "VWRA.L"])
        XCTAssertNil(r.results[1].price)

        let projection = try decode(Projection.self, """
        {"start":41504.6,"monthly":500,"rate":0.06,"years":20,"inflation":0,"volatility":0.153,"volatilitySource":"history",
         "historyMonths":119,"pastReturn":0.12,
         "points":[{"offset":0,"month":"2026-12","p10":41504.6,"p25":41504.6,"p50":41504.6,"p75":41504.6,"p90":41504.6,"contributed":41504.6},
                   {"offset":1,"month":"2027-01","p10":40000,"p25":41000,"p50":42200,"p75":43000,"p90":44500,"contributed":42004.6}],
         "goal":{"amount":100000,"date":null,"label":null,"cash":24646.47,"medianMonth":null,"probability":null}}
        """)
        XCTAssertEqual(projection.years, 20)
        XCTAssertEqual(projection.points.count, 2)
        XCTAssertEqual(projection.points[1].date, MonthKey(year: 2027, month: 1).firstDay)
        XCTAssertNil(projection.goal?.medianMonth)
        XCTAssertNil(projection.goal?.probability)

        let defaulted = try decode(Projection.self, """
        {"start":0,"monthly":0,"rate":0.06,"years":20,"inflation":0,"volatility":0.15,"volatilitySource":"default",
         "historyMonths":0,"pastReturn":null,"points":[],"goal":null}
        """)
        XCTAssertNil(defaulted.pastReturn)
        XCTAssertNil(defaulted.goal)
    }

    func testInvestingPrefsAcceptNullAndPartial() throws {
        let none = try decode(InvestingPrefs.Document?.self, "null")
        XCTAssertNil(none)
        let partial = try decode(InvestingPrefs.Document.self, #"{"monthly":300}"#).prefs
        XCTAssertEqual(partial, InvestingPrefs(monthly: 300, rate: 0.06, years: 20, inflation: 0))
    }

    func testNetWorthPointsWithAndWithoutInvestments() throws {
        let series = try decode(NetWorthSeries.self, """
        {"source":"bank","asOf":"2026-12-20","current":66151.08,"accounts":3,"since":"2026-09","cash":24646.47,
         "investments":41504.61,"investmentsSince":"2026-11",
         "points":[{"month":"2026-10","value":23000,"estimated":false,"cash":23000,"investments":null},
                   {"month":"2026-11","value":62000,"estimated":false,"cash":24000,"investments":38000},
                   {"month":"2026-12","value":66151.08,"estimated":false,"cash":24646.47,"investments":41504.61}]}
        """)
        XCTAssertTrue(series.hasInvestments)
        XCTAssertEqual(series.cashNow, 24646.47)
        XCTAssertNil(series.points[0].investments)
        XCTAssertEqual(series.points[1].cashValue, 24000)

        // A cache written before investments: no split, all cash.
        let old = try decode(NetWorthSeries.self, """
        {"source":"ledger","asOf":"2026-12-20","current":5000,"accounts":0,"since":null,
         "points":[{"month":"2026-12","value":5000,"estimated":false}]}
        """)
        XCTAssertFalse(old.hasInvestments)
        XCTAssertEqual(old.points[0].cashValue, 5000)
        XCTAssertEqual(old.cashNow, 5000)
    }

    func testDraftSendsNullsAndCanLeaveTheSymbolOut() throws {
        var draft = HoldingDraft(broker: "Degiro", name: "Fund", isin: nil, symbol: "VWCE.DE", quantity: 2.5, avgPrice: nil, manualPrice: nil)
        var json = try JSONSerialization.jsonObject(with: JSONEncoder().encode(draft)) as! [String: Any]
        XCTAssertTrue(json["avgPrice"] is NSNull)
        XCTAssertTrue(json["isin"] is NSNull)
        XCTAssertEqual(json["symbol"] as? String, "VWCE.DE")
        draft.sendsSymbol = false
        json = try JSONSerialization.jsonObject(with: JSONEncoder().encode(draft)) as! [String: Any]
        XCTAssertNil(json["symbol"])
        XCTAssertTrue(HoldingDraft.isValidISIN("IE00BK5BQT80"))
        XCTAssertFalse(HoldingDraft.isValidISIN("IE00BK5BQT8X"))
        XCTAssertFalse(HoldingDraft.isValidISIN("VWCE"))
    }

    // MARK: Allocation

    private func holding(_ id: String, broker: String, name: String, isin: String?, symbol: String? = nil, value: Double?) -> Holding {
        Holding(id: id, broker: broker, name: name, isin: isin, symbol: symbol, quantity: 1, priceSource: value == nil ? .none : .quote,
                value: value)
    }

    func testAllocationMergesTheSameISINAcrossBrokers() {
        let rows = [
            holding("1", broker: "Degiro", name: "S&P 500", isin: "IE00B3XXRP09", value: 25_870),
            holding("2", broker: "Degiro", name: "NASDAQ 100 (Degiro)", isin: "IE00B53SZB19", value: 7_452),
            holding("3", broker: "Trade Republic", name: "NASDAQ 100 (TR)", isin: "ie00b53szb19", value: 3_813.5),
            holding("4", broker: "Trade Republic", name: "All-World", isin: "IE00BK5BQT80", value: 4_369.3),
            holding("5", broker: "Fineco", name: "Unpriced", isin: nil, value: nil),
        ]
        let funds = Allocation.slices(rows, by: .fund)
        XCTAssertEqual(funds.map(\.id), ["IE00B3XXRP09", "IE00B53SZB19", "IE00BK5BQT80"])
        // Merged once, named after its biggest position.
        XCTAssertEqual(funds[1].name, "NASDAQ 100 (Degiro)")
        XCTAssertEqual(funds[1].value, 11_265.5, accuracy: 0.001)
        XCTAssertEqual(funds.reduce(0) { $0 + $1.fraction }, 1, accuracy: 0.000001)

        let brokers = Allocation.slices(rows, by: .broker)
        XCTAssertEqual(brokers.map(\.name), ["Degiro", "Trade Republic"])
        XCTAssertEqual(brokers[1].value, 8_182.8, accuracy: 0.001)
    }

    func testAllocationFoldsTheTailIntoOther() {
        let rows = (1...8).map { holding("\($0)", broker: "B", name: "F\($0)", isin: nil, symbol: "S\($0)", value: Double(100 - $0)) }
        let slices = Allocation.slices(rows, by: .fund, limit: 6)
        XCTAssertEqual(slices.count, 6)
        XCTAssertEqual(slices.last?.name, "Other")
        XCTAssertEqual(slices.last?.value ?? 0, Double(94 + 93 + 92), accuracy: 0.001)
        XCTAssertEqual(slices.last?.tone, Allocation.palette.count - 1)
    }

    // MARK: Quantity

    func testQuantityAcceptsCommaOrDot() {
        XCTAssertEqual(Quantity.parse("2,558728"), 2.558728)
        XCTAssertEqual(Quantity.parse("2.558728"), 2.558728)
        XCTAssertEqual(Quantity.parse(" 200 "), 200)
        XCTAssertEqual(Quantity.parse("1.234,5"), 1234.5)
        XCTAssertEqual(Quantity.parse("1,234.5"), 1234.5)
        XCTAssertNil(Quantity.parse(""))
        XCTAssertNil(Quantity.parse("abc"))
        XCTAssertNil(Quantity.parse("1.2.3"))
        XCTAssertNil(Quantity.parse("-1"))
    }

    func testQuantityCleanKeepsSixDecimals() {
        XCTAssertEqual(Quantity.clean("25.8109771"), "25,810977")
        XCTAssertEqual(Quantity.clean("12a,5"), "12,5")
        XCTAssertEqual(Quantity.clean("3,4,5"), "3,45")
        XCTAssertEqual(Quantity.text(2.558728), "2,558728")
        XCTAssertEqual(Quantity.text(200), "200")
        XCTAssertEqual(InvestmentFormat.quantity(25.810977), "25,810977")
    }

    func testFormatting() {
        XCTAssertEqual(InvestmentFormat.short(313_456), "€313k")
        XCTAssertEqual(InvestmentFormat.short(9_500), "€9,5k")
        XCTAssertEqual(InvestmentFormat.short(1_200_000), "€1,2M")
        XCTAssertEqual(InvestmentFormat.short(950), "€950")
        XCTAssertEqual(InvestmentFormat.percent(0.7934), "+79,3%")
        XCTAssertEqual(InvestmentFormat.percent(-0.0042), "−0,4%")
    }

    // MARK: Goal pace

    private func point(_ month: String, cash: Double, investments: Double?) -> NetWorthPoint {
        NetWorthPoint(month: month, value: cash + (investments ?? 0), estimated: false, cash: cash, investments: investments)
    }

    func testChangeIgnoresInvestmentsAppearing() {
        let points = [
            point("2026-08", cash: 20_000, investments: nil),
            point("2026-09", cash: 21_000, investments: nil),
            point("2026-10", cash: 22_000, investments: 40_000),   // first tracked: not saving
            point("2026-11", cash: 23_000, investments: 41_000),   // +1000 cash, +1000 investments
        ]
        XCTAssertEqual(GoalProgress.change(points), 4_000)
        // Last point is the month in progress: three complete months, two steps.
        let series = points + [point("2026-12", cash: 0, investments: 0)]
        XCTAssertEqual(GoalProgress.pace(series), 4_000.0 / 3)
    }

    func testChangeCountsAFallInInvestmentsAndSkipsAGap() {
        let points = [
            point("2026-09", cash: 10_000, investments: 50_000),
            point("2026-10", cash: 10_500, investments: 45_000),
            point("2026-11", cash: 11_000, investments: nil),       // missing month: no investments delta either side
            point("2026-12", cash: 11_500, investments: 47_000),
        ]
        XCTAssertEqual(GoalProgress.change(points), 1_500 - 5_000)
    }

    func testPaceWithoutInvestmentsIsUnchanged() {
        let plain = ["2026-09", "2026-10", "2026-11"].enumerated().map { i, m in
            NetWorthPoint(month: m, value: Double(1000 + i * 100), estimated: false)
        }
        XCTAssertEqual(GoalProgress.change(plain), 200)
    }
}
