import Foundation

/// The numbers behind the "year in review" story, from the ledger on the
/// phone. Budget-excluded categories are left out, like every other total.
struct YearReview: Equatable {
    struct CategoryTotal: Equatable, Identifiable {
        let id: String
        let total: Double
        let count: Int
    }

    struct DayTotal: Equatable {
        let date: String
        let count: Int
        let spent: Double
    }

    let year: Int
    let spent: Double
    let earned: Double
    let savingRate: Double?
    let previousSavingRate: Double?
    let previousSpent: Double?
    /// Top five expense categories.
    let topCategories: [CategoryTotal]
    let categoryCount: Int
    /// Expenses per month, January first.
    let monthly: [Double]
    let biggest: Transaction?
    /// The day with the most transactions (the higher spend breaks ties).
    let busiestDay: DayTotal?
    /// Expense counts per weekday, Monday first.
    let weekdays: [Int]
    let transactionCount: Int
    let expenseCount: Int
    let activeDays: Int

    var isEmpty: Bool { transactionCount == 0 }
    var net: Double { earned - spent }

    /// 1…12
    var topMonth: Int? {
        guard let max = monthly.max(), max > 0 else { return nil }
        return monthly.firstIndex(of: max).map { $0 + 1 }
    }

    /// 0 = Monday … 6 = Sunday
    var topWeekday: Int? {
        guard let max = weekdays.max(), max > 0 else { return nil }
        return weekdays.firstIndex(of: max)
    }

    static let weekdayNames = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]

    /// December for the current year; any time for the ones before.
    static func isAvailable(year: Int, today: Date = .now) -> Bool {
        let now = MonthKey(date: today)
        return year < now.year || (year == now.year && now.month == 12)
    }

    static func make(year: Int, transactions: [Transaction], previous: [Transaction],
                     counts: (Transaction) -> Bool) -> YearReview {
        let rows = transactions.filter(counts)
        let expenses = rows.filter { $0.type == .expense }
        let spent = expenses.reduce(0) { $0 + $1.amount }
        let earned = rows.filter { $0.type == .earning }.reduce(0) { $0 + $1.amount }

        // Last year only compares when it was tracked for most of the year.
        let trackedMonths = Set(previous.map(\.month)).count
        let before = trackedMonths >= 10 ? previous.filter(counts) : []
        let previousSpent = before.filter { $0.type == .expense }.reduce(0) { $0 + $1.amount }
        let previousEarned = before.filter { $0.type == .earning }.reduce(0) { $0 + $1.amount }

        var byCategory: [String: (total: Double, count: Int)] = [:]
        var monthly = Array(repeating: 0.0, count: 12)
        var weekdays = Array(repeating: 0, count: 7)
        let calendar = Calendar(identifier: .gregorian)
        for t in expenses {
            byCategory[t.category, default: (0, 0)].total += t.amount
            byCategory[t.category, default: (0, 0)].count += 1
            if let index = DateFormatting.monthIndex[t.month] { monthly[index] += t.amount }
            if let day = DateFormatting.day(from: t.date) {
                // Calendar weekday is 1 = Sunday; shift to Monday first.
                weekdays[(calendar.component(.weekday, from: day) + 5) % 7] += 1
            }
        }
        let categories: [CategoryTotal] = byCategory
            .map { (key: String, value: (total: Double, count: Int)) in
                CategoryTotal(id: key, total: value.total, count: value.count)
            }
            .sorted { (a: CategoryTotal, b: CategoryTotal) -> Bool in
                a.total == b.total ? a.id < b.id : a.total > b.total
            }

        var days: [String: (count: Int, spent: Double)] = [:]
        for t in rows {
            days[t.date, default: (0, 0)].count += 1
            if t.type == .expense { days[t.date, default: (0, 0)].spent += t.amount }
        }
        let busiest = days.max { (a: (key: String, value: (count: Int, spent: Double)), b: (key: String, value: (count: Int, spent: Double))) -> Bool in
            if a.value.count != b.value.count { return a.value.count < b.value.count }
            if a.value.spent != b.value.spent { return a.value.spent < b.value.spent }
            return a.key > b.key
        }

        let biggest = expenses.max { (a: Transaction, b: Transaction) -> Bool in
            a.amount == b.amount ? a.date > b.date : a.amount < b.amount
        }
        return YearReview(
            year: year,
            spent: spent,
            earned: earned,
            savingRate: earned > 0 ? (earned - spent) / earned : nil,
            previousSavingRate: previousEarned > 0 ? (previousEarned - previousSpent) / previousEarned : nil,
            previousSpent: before.isEmpty ? nil : previousSpent,
            topCategories: Array(categories.prefix(5)),
            categoryCount: categories.count,
            monthly: monthly,
            biggest: biggest,
            busiestDay: busiest.map { DayTotal(date: $0.key, count: $0.value.count, spent: $0.value.spent) },
            weekdays: weekdays,
            transactionCount: rows.count,
            expenseCount: expenses.count,
            activeDays: days.count
        )
    }

    /// A playful title for the closing card.
    var persona: (title: String, line: String) {
        guard let rate = savingRate else { return ("The minimalist", "Not much came in, and that's fine. Next year's a blank page.") }
        switch rate {
        case 0.35...: return ("The squirrel", "Over a third of every euro tucked away. Impressive.")
        case 0.2..<0.35: return ("The steady saver", "One in five euros saved. That's how it's done.")
        case 0.05..<0.2: return ("The balancer", "Living well and still putting something aside.")
        case 0..<0.05: return ("The tightrope walker", "Right on the line. Every euro had a job.")
        default: return ("The bon vivant", "More went out than came in. It was a year to remember.")
        }
    }
}
