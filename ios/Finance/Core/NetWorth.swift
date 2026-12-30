import Foundation
import SwiftUI

// Net worth over time (`GET /networth`, see `backend/src/lib/networth.ts`)
// and the household's savings goal (`settings/goal`).

struct NetWorthPoint: Codable, Hashable, Identifiable {
    /// "YYYY-MM"; the value is at the end of that month (today for the current one).
    let month: String
    let value: Double
    /// Walked back from a later balance rather than read from a snapshot.
    let estimated: Bool
    /// Bank balances (else the ledger's savings). Older caches have none: `value` was all cash.
    var cash: Double? = nil
    /// Holdings at the month end; nil before investments were tracked.
    var investments: Double? = nil

    var id: String { month }
    var cashValue: Double { cash ?? (value - (investments ?? 0)) }
    var key: MonthKey {
        let parts = month.split(separator: "-").compactMap { Int($0) }
        return MonthKey(year: parts.first ?? 2000, month: parts.count > 1 ? parts[1] : 1)
    }
    var date: Date { key.firstDay }
}

struct NetWorthSeries: Codable, Hashable {
    enum Source: String, Codable { case bank, ledger }
    let source: Source
    let asOf: String
    let current: Double
    let accounts: Int
    /// Ledger: its first month. Bank: the first month the movement history fully covers.
    let since: String?
    let points: [NetWorthPoint]
    /// Today's cash and investments; `current` is their sum.
    var cash: Double? = nil
    var investments: Double? = nil
    /// "YYYY-MM": the first month with an investments value.
    var investmentsSince: String? = nil

    var hasEstimates: Bool { points.contains(where: \.estimated) }
    var hasInvestments: Bool { (investments ?? 0) > 0 || points.contains { ($0.investments ?? 0) > 0 } }
    var cashNow: Double { cash ?? (current - (investments ?? 0)) }
}

/// Shared by the household through `settings/goal`.
struct SavingsGoal: Codable, Hashable {
    var amount: Double
    /// "YYYY-MM-DD"
    var date: String?
    var label: String?

    var targetDate: Date? { date.flatMap(DateFormatting.day(from:)) }
    var title: String { (label?.isEmpty == false ? label : nil) ?? "Savings goal" }
}

/// Money put aside for one thing. The household's list lives in
/// `settings/goals`; `saved` is typed by hand, not read from a bank.
struct SavingsPot: Codable, Hashable, Identifiable {
    var id: String
    var label: String
    var amount: Double
    var saved: Double
    /// "YYYY-MM-DD"
    var date: String?

    var remaining: Double { max(amount - saved, 0) }
    var isReached: Bool { remaining <= 0 }
    /// 0…1
    var fraction: Double { amount > 0 ? min(max(saved / amount, 0), 1) : 0 }

    /// What to put aside each month to get there by the date; nil without a
    /// date ahead, or once reached.
    func monthly(today: Date = .now) -> (amount: Double, by: MonthKey)? {
        guard !isReached, let target = date.flatMap(DateFormatting.day(from:)),
              target >= Calendar.current.startOfDay(for: today) else { return nil }
        let now = MonthKey(date: today), end = MonthKey(date: target)
        // This month counts, and round up: the same figure as on the web.
        let months = (end.year - now.year) * 12 + end.month - now.month + 1
        return ((remaining / Double(months)).rounded(.up), end)
    }
}

/// Where the household stands against its goal. Pure, so it is unit-tested.
struct GoalProgress: Equatable {
    enum Verdict: Equatable { case reached, onTrack, behind, noPace, datePassed }

    let current: Double
    let remaining: Double
    /// 0…1
    let fraction: Double
    /// Average monthly change over the last (up to) six complete months.
    let pace: Double?
    /// Months until the target date, at least 1 while it is ahead.
    let monthsLeft: Int?
    let neededPerMonth: Double?
    /// The month the current pace reaches the goal.
    let projected: MonthKey?
    let verdict: Verdict

    static func pace(_ points: [NetWorthPoint]) -> Double? {
        // The last point is the month in progress: leave it out when there is enough history.
        let complete = points.count >= 3 ? Array(points.dropLast()) : points
        let window = Array(complete.suffix(7))
        guard window.count >= 2 else { return nil }
        return change(window) / Double(window.count - 1)
    }

    /// How much the total grew across the points, month by month: cash
    /// always, investments only between two months that both have them, so
    /// starting to track a portfolio does not read as a month of saving.
    static func change(_ points: [NetWorthPoint]) -> Double {
        zip(points, points.dropFirst()).reduce(0) { sum, pair in
            let (a, b) = pair
            var delta = b.cashValue - a.cashValue
            if let from = a.investments, let to = b.investments { delta += to - from }
            return sum + delta
        }
    }

    static func make(goal: SavingsGoal, current: Double, points: [NetWorthPoint], today: Date = .now) -> GoalProgress {
        let calendar = Calendar.current
        let remaining = max(goal.amount - current, 0)
        let fraction = goal.amount > 0 ? min(max(current / goal.amount, 0), 1) : 0
        let pace = pace(points)
        let now = MonthKey(date: today)

        var monthsLeft: Int?
        var needed: Double?
        var passed = false
        if let target = goal.targetDate {
            if target < calendar.startOfDay(for: today) {
                passed = true
            } else {
                let end = MonthKey(date: target)
                monthsLeft = max(1, (end.year - now.year) * 12 + end.month - now.month)
                needed = remaining / Double(monthsLeft!)
            }
        }

        var projected: MonthKey?
        if remaining > 0, let pace, pace > 0 {
            let months = Int((remaining / pace).rounded(.up))
            if months <= 600 { projected = now.adding(months: months) }
        }

        let verdict: Verdict
        if remaining <= 0 { verdict = .reached }
        else if passed { verdict = .datePassed }
        else if let needed {
            guard let pace else { return GoalProgress(current: current, remaining: remaining, fraction: fraction, pace: nil,
                                                      monthsLeft: monthsLeft, neededPerMonth: needed, projected: nil, verdict: .noPace) }
            verdict = pace >= needed ? .onTrack : .behind
        } else if let pace {
            verdict = pace > 0 ? .onTrack : .behind
        } else {
            verdict = .noPace
        }
        return GoalProgress(current: current, remaining: remaining, fraction: fraction, pace: pace, monthsLeft: monthsLeft,
                            neededPerMonth: needed, projected: projected, verdict: verdict)
    }
}

extension MonthKey {
    func adding(months: Int) -> MonthKey {
        let index = year * 12 + (month - 1) + months
        return MonthKey(year: index / 12, month: index % 12 + 1)
    }
}

/// Net worth and goal for the UI. Reads are cached on disk so Home still
/// shows the card offline; saving the goal needs a connection.
@MainActor @Observable
final class NetWorthStore {
    static let shared = NetWorthStore()

    private(set) var series: NetWorthSeries?
    private(set) var goal: SavingsGoal?
    /// "Set aside": any number of smaller goals.
    private(set) var pots: [SavingsPot] = []
    private(set) var isLoading = false
    /// The Net worth sheet, opened from the Home card.
    var isPresented = false

    private let api = APIClient.shared
    private var app: AppStore { AppStore.shared }

    init() { restore() }

    private struct Cache: Codable {
        var series: NetWorthSeries?
        var goal: SavingsGoal?
        var pots: [SavingsPot]?
    }

    private struct PotsDocument: Codable { var goals: [SavingsPot]? }

    /// The setting may hold `{}` after the goal was removed.
    private struct GoalDocument: Decodable {
        var amount: Double?
        var date: String?
        var label: String?
        var goal: SavingsGoal? {
            guard let amount, amount > 0 else { return nil }
            return SavingsGoal(amount: amount, date: date, label: label)
        }
    }

    private static var cacheURL: URL? {
        FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: SnapshotStore.appGroup)?
            .appendingPathComponent("Library/Application Support/networth.json")
    }

    private func restore() {
        guard let url = Self.cacheURL, let data = try? Data(contentsOf: url),
              let cache = try? JSONDecoder().decode(Cache.self, from: data) else { return }
        series = cache.series
        goal = cache.goal
        pots = cache.pots ?? []
    }

    private func persist() {
        guard !app.isDemo, let url = Self.cacheURL else { return }
        let cache = Cache(series: series, goal: goal, pots: pots)
        Task.detached(priority: .utility) {
            guard let data = try? JSONEncoder().encode(cache) else { return }
            try? FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            try? data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        }
    }

    func wipe() {
        series = nil
        goal = nil
        pots = []
        if let url = Self.cacheURL { try? FileManager.default.removeItem(at: url) }
    }

    var progress: GoalProgress? {
        guard let goal, let series else { return nil }
        return GoalProgress.make(goal: goal, current: series.current, points: series.points)
    }

    func load() async {
        #if DEBUG
        if app.isDemo { if series == nil { loadDemo() }; return }
        #endif
        guard app.isOnline, !isLoading else { return }
        isLoading = true
        defer { isLoading = false }
        async let s: NetWorthSeries? = try? api.get("/networth?months=24")
        async let g: GoalDocument? = try? api.get("/settings/goal")
        async let p: Void = loadPots()
        let (fresh, document, _) = await (s, g, p)
        if let fresh { series = fresh }
        // A failed read leaves the goal alone; `null` or `{}` clears it.
        if fresh != nil { goal = document?.goal }
        persist()
    }

    /// `nil` removes the goal.
    @discardableResult
    func save(_ goal: SavingsGoal?) async -> Bool {
        struct Body: Codable { var amount: Double?; var date: String?; var label: String? }
        let body = Body(amount: goal?.amount, date: goal?.date, label: goal?.label)
        if app.isDemo {
            withAnimation(.snappy) { self.goal = goal }
            return true
        }
        guard app.isOnline else {
            app.show(.info("Saving the goal needs a connection"))
            Haptics.error()
            return false
        }
        do {
            let _: Body = try await api.put("/settings/goal", body)
            withAnimation(.snappy) { self.goal = goal }
            persist()
            Haptics.success()
            return true
        } catch {
            app.show(.error(error.localizedDescription))
            return false
        }
    }

    /// A failed read keeps what we have; `null` means no goals yet.
    func loadPots() async {
        guard app.isOnline, app.phase == .signedIn, !app.isDemo else { return }
        guard let fresh = try? await readPots() else { return }
        if fresh != pots { withAnimation(.snappy) { pots = fresh } }
        persist()
    }

    private func readPots() async throws -> [SavingsPot] {
        let document: PotsDocument? = try await api.get("/settings/goals")
        return document?.goals ?? []
    }

    /// Adds or replaces one goal.
    func save(pot: SavingsPot) async -> Bool {
        await changePots { list in
            if let index = list.firstIndex(where: { $0.id == pot.id }) { list[index] = pot } else { list.append(pot) }
        }
    }

    func remove(pot: SavingsPot) async -> Bool {
        await changePots { list in list.removeAll { $0.id == pot.id } }
    }

    /// The setting is one document: change the server's current copy, so a
    /// goal just added on another device is not lost.
    private func changePots(_ change: (inout [SavingsPot]) -> Void) async -> Bool {
        if app.isDemo {
            withAnimation(.snappy) { change(&pots) }
            return true
        }
        guard app.isOnline else {
            app.show(.info("Saving a goal needs a connection"))
            Haptics.error()
            return false
        }
        do {
            var next = try await readPots()
            change(&next)
            let _: PotsDocument = try await api.put("/settings/goals", PotsDocument(goals: next))
            withAnimation(.snappy) { pots = next }
            persist()
            Haptics.success()
            return true
        } catch {
            app.show(.error(error.localizedDescription))
            return false
        }
    }

    #if DEBUG
    /// 24 months ending at the demo bank total; the last three read from
    /// snapshots. Investments (the demo holdings) tracked for the last four.
    func loadDemo() {
        var rng = SeededGenerator(seed: 11)
        let cash = BankStore.shared.status?.euroBalance ?? 24_646.47
        let investments = InvestmentsStore.shared
        if investments.portfolio == nil { investments.loadDemo() }
        let invested = investments.portfolio?.totals.value ?? 0
        let growth = [1.0, 0.97, 0.93, 0.9]
        var month = MonthKey.current
        var value = cash
        var points: [NetWorthPoint] = []
        var since: String?
        for back in 0..<24 {
            let key = String(format: "%04d-%02d", month.year, month.month)
            let held: Double? = invested > 0 && back < growth.count ? (invested * growth[back] * 100).rounded() / 100 : nil
            if held != nil { since = key }
            let c = (value * 100).rounded() / 100
            points.insert(NetWorthPoint(month: key, value: c + (held ?? 0), estimated: back > 3, cash: c, investments: held), at: 0)
            value -= 780 + Double.random(in: -650...700, using: &rng)
            if back == 7 { value += 2_400 }   // a summer holiday dip, walking back
            month = month.previous
        }
        series = NetWorthSeries(source: .bank, asOf: DateFormatting.iso(.now), current: cash + invested, accounts: 3,
                                since: points[points.count - 4].month, points: points,
                                cash: cash, investments: invested > 0 ? invested : nil, investmentsSince: since)
        let year = MonthKey.current.year + 2
        goal = SavingsGoal(amount: 100_000, date: "\(year)-12-31", label: "House deposit")
        pots = [
            SavingsPot(id: "g1", label: "Japan trip", amount: 4_500, saved: 1_850, date: "\(year - 1)-06-30"),
            SavingsPot(id: "g2", label: "New sofa", amount: 1_200, saved: 1_200),
            SavingsPot(id: "g3", label: "Emergency fund", amount: 10_000, saved: 6_400),
        ]
    }
    #endif
}
