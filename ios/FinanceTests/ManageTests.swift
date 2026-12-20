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
