import XCTest
@testable import Finance

/// Resuming a paused recurring template must not make the server back-fill
/// the months it was paused for.
@MainActor
final class ManageTests: XCTestCase {
    private func date(_ y: Int, _ m: Int, _ d: Int) -> Date {
        Calendar.current.date(from: DateComponents(year: y, month: m, day: d, hour: 12))!
    }

    func testResumeAfterDueDaySkipsThisMonth() {
        // Due on the 1st, resumed on the 20th: this month's was already due, mark it done.
        XCTAssertEqual(AppStore.resumePeriod(day: 1, today: date(2026, 12, 20)), "2026-12")
    }

    func testResumeBeforeDueDayKeepsThisMonth() {
        // Due on the 27th, resumed on the 20th: this month's still comes.
        XCTAssertEqual(AppStore.resumePeriod(day: 27, today: date(2026, 12, 20)), "2026-11")
    }

    func testResumeOnDueDayCountsAsPassed() {
        XCTAssertEqual(AppStore.resumePeriod(day: 20, today: date(2026, 12, 20)), "2026-12")
    }

    func testResumeInJanuaryRollsBackTheYear() {
        XCTAssertEqual(AppStore.resumePeriod(day: 15, today: date(2027, 1, 3)), "2026-12")
    }
}

/// What a Wallet automation passes to "Log Card Payment".
final class CardPaymentTests: XCTestCase {
    func testParsesEuroFormats() {
        XCTAssertEqual(CardPayment.parseAmount("€12,50"), .init(value: 12.5, foreignCurrency: nil))
        XCTAssertEqual(CardPayment.parseAmount("12.50 €"), .init(value: 12.5, foreignCurrency: nil))
        XCTAssertEqual(CardPayment.parseAmount("EUR 1.234,56"), .init(value: 1234.56, foreignCurrency: nil))
        XCTAssertEqual(CardPayment.parseAmount("€1.234"), .init(value: 1234, foreignCurrency: nil))
        XCTAssertEqual(CardPayment.parseAmount("7"), .init(value: 7, foreignCurrency: nil))
        XCTAssertEqual(CardPayment.parseAmount("-€4,2"), .init(value: 4.2, foreignCurrency: nil))
    }

    func testFlagsForeignCurrencies() {
        XCTAssertEqual(CardPayment.parseAmount("$1,234.56"), .init(value: 1234.56, foreignCurrency: "USD"))
        XCTAssertEqual(CardPayment.parseAmount("12.00 GBP"), .init(value: 12, foreignCurrency: "GBP"))
    }

    func testRejectsNonsense() {
        XCTAssertNil(CardPayment.parseAmount(""))
        XCTAssertNil(CardPayment.parseAmount("€0,00"))
        XCTAssertNil(CardPayment.parseAmount("free"))
    }

    func testCleansShoutedMerchants() {
        XCTAssertEqual(CardPayment.cleanMerchant("ESSELUNGA  SPA"), "Esselunga Spa")
        XCTAssertEqual(CardPayment.cleanMerchant("McDonald's"), "McDonald's")
    }

    func testLearnsCategoryFromPastExpenses() {
        func t(_ d: String, _ c: String) -> Transaction {
            Transaction(id: UUID().uuidString, date: "2026-12-01", month: "December", year: "2026", amount: 10,
                        description: d, category: c, type: .expense)
        }
        let history = [t("Esselunga", "groceries"), t("Esselunga Milano", "groceries"), t("Esselunga", "home"), t("Sushi", "food")]
        XCTAssertEqual(CardPayment.category(for: "Esselunga", in: history), "groceries")
        XCTAssertNil(CardPayment.category(for: "Ikea", in: history))
    }
}
