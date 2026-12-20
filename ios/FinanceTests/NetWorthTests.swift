import XCTest
@testable import Finance

/// Goal pace (`GoalProgress`) and the year in review numbers (`YearReview`).
final class GoalProgressTests: XCTestCase {
    private func day(_ y: Int, _ m: Int, _ d: Int) -> Date {
        Calendar.current.date(from: DateComponents(year: y, month: m, day: d, hour: 12))!
    }

    /// Monthly points ending in December 2026, the last one the month in progress.
    private func points(_ values: [Double]) -> [NetWorthPoint] {
        let end = MonthKey(year: 2026, month: 12)
        return values.enumerated().map { i, v in
            let m = end.adding(months: i - values.count + 1)
            return NetWorthPoint(month: String(format: "%04d-%02d", m.year, m.month), value: v, estimated: false)
        }
    }

    func testPaceLeavesOutTheMonthInProgress() {
        // Six complete months growing 100 a month, then a half month.
        let series = points([1000, 1100, 1200, 1300, 1400, 1500, 1600, 9999])
        XCTAssertEqual(GoalProgress.pace(series), 100)
    }

    func testPaceUsesTheLastSixCompleteMonths() {
        let series = points([0, 0, 0, 1000, 1200, 1400, 1600, 1800, 2000, 2200, 2250])
        XCTAssertEqual(GoalProgress.pace(series), 200)
    }

    func testPaceNeedsTwoPoints() {
        XCTAssertNil(GoalProgress.pace(points([500])))
        XCTAssertEqual(GoalProgress.pace(points([500, 700])), 200)
    }

    func testOnTrackWhenPaceCoversWhatIsNeeded() {
        let goal = SavingsGoal(amount: 13_000, date: "2027-12-31", label: nil)
        let p = GoalProgress.make(goal: goal, current: 1_000, points: points([0, 1000, 2000, 1000]), today: day(2026, 12, 20))
        // 12 months to go, 12.000 left: 1.000 a month; pace is 1.000.
        XCTAssertEqual(p.monthsLeft, 12)
        XCTAssertEqual(p.neededPerMonth, 1_000)
        XCTAssertEqual(p.verdict, .onTrack)
        XCTAssertEqual(p.projected, MonthKey(year: 2027, month: 12))
        XCTAssertEqual(p.fraction, 1_000 / 13_000, accuracy: 0.0001)
    }

    func testBehindWhenPaceIsShort() {
        let goal = SavingsGoal(amount: 25_000, date: "2027-06-30", label: "House")
        let p = GoalProgress.make(goal: goal, current: 1_000, points: points([0, 500, 1000, 1000]), today: day(2026, 12, 20))
        XCTAssertEqual(p.monthsLeft, 6)
        XCTAssertEqual(p.neededPerMonth, 4_000)
        XCTAssertEqual(p.verdict, .behind)
    }

    func testReachedAndDatePassed() {
        let reached = GoalProgress.make(goal: SavingsGoal(amount: 500), current: 800, points: points([700, 800]), today: day(2026, 12, 20))
        XCTAssertEqual(reached.verdict, .reached)
        XCTAssertEqual(reached.fraction, 1)
        XCTAssertEqual(reached.remaining, 0)

        let passed = GoalProgress.make(goal: SavingsGoal(amount: 5_000, date: "2026-11-30"), current: 800,
                                       points: points([700, 800]), today: day(2026, 12, 20))
        XCTAssertEqual(passed.verdict, .datePassed)
        XCTAssertNil(passed.neededPerMonth)
    }

    func testNoDateUsesThePaceAlone() {
        let growing = GoalProgress.make(goal: SavingsGoal(amount: 2_000), current: 1_000, points: points([0, 500, 1000, 1000]),
                                        today: day(2026, 12, 20))
        XCTAssertEqual(growing.verdict, .onTrack)
        XCTAssertEqual(growing.projected, MonthKey(year: 2027, month: 2))
        let shrinking = GoalProgress.make(goal: SavingsGoal(amount: 2_000), current: 1_000, points: points([3000, 2000, 1000, 1000]),
                                          today: day(2026, 12, 20))
        XCTAssertEqual(shrinking.verdict, .behind)
        XCTAssertNil(shrinking.projected)
        let unknown = GoalProgress.make(goal: SavingsGoal(amount: 2_000), current: 1_000, points: points([1000]), today: day(2026, 12, 20))
        XCTAssertEqual(unknown.verdict, .noPace)
    }

    func testTargetThisMonthCountsAsOneMonthLeft() {
        let p = GoalProgress.make(goal: SavingsGoal(amount: 2_000, date: "2026-12-31"), current: 1_000,
                                  points: points([1000]), today: day(2026, 12, 20))
        XCTAssertEqual(p.monthsLeft, 1)
        XCTAssertEqual(p.neededPerMonth, 1_000)
        XCTAssertEqual(p.verdict, .noPace)
    }
}

final class YearReviewTests: XCTestCase {
    private func t(_ date: String, _ amount: Double, _ category: String, _ type: TransactionType = .expense,
                   _ text: String = "") -> Transaction {
        let parts = date.split(separator: "-").compactMap { Int($0) }
        return Transaction(id: UUID().uuidString, date: date, month: DateFormatting.months[parts[1] - 1], year: String(parts[0]),
                           amount: amount, description: text, category: category, type: type)
    }

    private let excluded: Set<String> = ["x"]

    func testTotalsSkipExcludedCategories() {
        let rows = [
            t("2026-03-02", 100, "food"), t("2026-03-02", 2000, "x"),   // excluded: a transfer
            t("2026-03-10", 1000, "salary", .earning), t("2026-07-04", 300, "trip", .expense, "Flight"),
        ]
        let r = YearReview.make(year: 2026, transactions: rows, previous: [], counts: { !self.excluded.contains($0.category) })
        XCTAssertEqual(r.spent, 400)
        XCTAssertEqual(r.earned, 1000)
        XCTAssertEqual(r.savingRate!, 0.6, accuracy: 0.0001)
        XCTAssertEqual(r.transactionCount, 3)
        XCTAssertEqual(r.expenseCount, 2)
        XCTAssertEqual(r.biggest?.description, "Flight")
        XCTAssertEqual(r.topMonth, 7)
        XCTAssertEqual(r.topCategories.map(\.id), ["trip", "food"])
        XCTAssertEqual(r.categoryCount, 2)
        XCTAssertEqual(r.activeDays, 3)
    }

    func testBusiestDayAndWeekday() {
        // 2026-12-05 and 2026-12-12 are Saturdays; 2026-12-07 a Monday.
        let rows = [
            t("2026-12-05", 10, "a"), t("2026-12-05", 20, "a"), t("2026-12-05", 5, "b"),
            t("2026-12-12", 50, "a"), t("2026-12-07", 99, "c"), t("2026-12-07", 1, "c"),
        ]
        let r = YearReview.make(year: 2026, transactions: rows, previous: [], counts: { _ in true })
        XCTAssertEqual(r.busiestDay, YearReview.DayTotal(date: "2026-12-05", count: 3, spent: 35))
        XCTAssertEqual(r.weekdays, [2, 0, 0, 0, 0, 4, 0])
        XCTAssertEqual(r.topWeekday, 5)
        XCTAssertEqual(YearReview.weekdayNames[r.topWeekday!], "Saturday")
    }

    func testPreviousYearComparesOnlyWhenTrackedMostOfTheYear() {
        let current = [t("2026-01-10", 500, "a"), t("2026-01-10", 1000, "s", .earning)]
        let full = (1...12).flatMap { m in
            [t(String(format: "2025-%02d-10", m), 100, "a"), t(String(format: "2025-%02d-10", m), 200, "s", .earning)]
        }
        let r = YearReview.make(year: 2026, transactions: current, previous: full, counts: { _ in true })
        XCTAssertEqual(r.previousSpent, 1200)
        XCTAssertEqual(r.previousSavingRate!, 0.5, accuracy: 0.0001)

        let partial = Array(full.prefix(4))   // two months only
        let s = YearReview.make(year: 2026, transactions: current, previous: partial, counts: { _ in true })
        XCTAssertNil(s.previousSpent)
        XCTAssertNil(s.previousSavingRate)
    }

    func testEmptyYearAndAvailability() {
        let r = YearReview.make(year: 2026, transactions: [], previous: [], counts: { _ in true })
        XCTAssertTrue(r.isEmpty)
        XCTAssertNil(r.topMonth)
        XCTAssertNil(r.savingRate)
        XCTAssertEqual(StoryCard.sequence(for: r), [.intro])

        let cal = Calendar.current
        let nov = cal.date(from: DateComponents(year: 2026, month: 11, day: 30))!
        let dec = cal.date(from: DateComponents(year: 2026, month: 12, day: 1))!
        XCTAssertFalse(YearReview.isAvailable(year: 2026, today: nov))
        XCTAssertTrue(YearReview.isAvailable(year: 2026, today: dec))
        XCTAssertTrue(YearReview.isAvailable(year: 2025, today: nov))
        XCTAssertFalse(YearReview.isAvailable(year: 2027, today: dec))
    }

    func testStorySkipsCardsWithoutData() {
        // Only income: a savings card (100%), but nothing about expenses beyond the day counts.
        let rows = [t("2026-02-01", 1000, "s", .earning)]
        let r = YearReview.make(year: 2026, transactions: rows, previous: [], counts: { _ in true })
        XCTAssertEqual(StoryCard.sequence(for: r), [.intro, .totals, .savings, .days, .count, .outro])
    }
}
