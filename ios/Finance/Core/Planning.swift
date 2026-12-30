import Foundation
import SwiftUI

// What the server works out from the ledger and the bank: what is left to
// spend this month (`/forecast`), the charges that come back
// (`/subscriptions`), and the household's bank rules (`/bank/rules`).

struct Forecast: Codable, Hashable {
    enum Basis: String, Codable { case budget, income }

    struct Upcoming: Codable, Hashable {
        enum Source: String, Codable { case template, detected }
        let label: String
        /// "YYYY-MM-DD"
        let date: String
        let amount: Double
        let type: TransactionType
        let categoryId: String?
        let source: Source
    }

    /// "YYYY-MM"
    let month: String
    let basis: Basis
    let available: Double
    let income: Double
    let expectedIncome: Double
    let spent: Double
    let bills: Double
    let safe: Double
    /// Today included.
    let daysLeft: Int
    let perDay: Double
    let dailyUsual: Double
    let projectedSpent: Double
    let projectedCash: Double?
    let upcoming: [Upcoming]

    var isCurrent: Bool { month == DateFormatting.period(.now) }
}

/// Safe to spend. The last answer stays on disk so Home shows it offline.
@MainActor @Observable
final class ForecastStore {
    static let shared = ForecastStore()

    private(set) var forecast: Forecast?
    /// The "Rest of the month" sheet.
    var isPresented = false

    private let api = APIClient.shared
    private let cacheURL: URL?
    private var pending: Task<Void, Never>?
    private var app: AppStore { AppStore.shared }

    init(cacheURL: URL? = ForecastStore.defaultCacheURL) {
        self.cacheURL = cacheURL
        guard let cacheURL, let data = try? Data(contentsOf: cacheURL) else { return }
        forecast = try? JSONDecoder().decode(Forecast.self, from: data)
    }

    nonisolated static var defaultCacheURL: URL? {
        FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: SnapshotStore.appGroup)?
            .appendingPathComponent("Library/Application Support/forecast.json")
    }

    func wipe() {
        pending?.cancel()
        forecast = nil
        if let cacheURL { try? FileManager.default.removeItem(at: cacheURL) }
    }

    func load() async {
        #if DEBUG
        if app.isDemo { loadDemo(); return }
        #endif
        guard app.phase == .signedIn, app.isOnline, !app.sessionExpired else { return }
        // Older server or no connection: the last one stays.
        guard let fresh: Forecast = try? await api.get("/forecast") else { return }
        // Signed out while it was on its way.
        guard app.phase == .signedIn else { return }
        adopt(fresh)
    }

    func adopt(_ fresh: Forecast) {
        withAnimation(.snappy) { forecast = fresh }
        guard !app.isDemo, let url = cacheURL, let data = try? JSONEncoder().encode(fresh) else { return }
        try? FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        try? data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }

    /// Something it is made of changed. A burst of changes costs one read.
    func markStale() {
        guard app.phase == .signedIn else { return }
        pending?.cancel()
        pending = Task {
            try? await Task.sleep(for: .milliseconds(900))
            guard !Task.isCancelled else { return }
            await load()
        }
    }

    #if DEBUG
    private func loadDemo() {
        let cal = Calendar.current
        let month = MonthKey.current
        let last = cal.range(of: .day, in: .month, for: month.firstDay)?.count ?? 30
        let today = cal.component(.day, from: .now)
        func date(_ ahead: Int) -> String { String(format: "%04d-%02d-%02d", month.year, month.month, min(today + ahead, last)) }
        let upcoming: [Forecast.Upcoming] = [
            .init(label: "Spotify", date: date(0), amount: 11.99, type: .expense, categoryId: "c8", source: .detected),
            .init(label: "Palestra", date: date(1), amount: 49, type: .expense, categoryId: "c6", source: .template),
            .init(label: "Enel Energia", date: date(1), amount: 84.30, type: .expense, categoryId: "c7", source: .detected),
        ]
        let summary = app.summary(month)
        let bills = upcoming.reduce(0) { $0 + $1.amount }
        // `-forecastOver 1` shows the overspent state.
        let over = UserDefaults.standard.bool(forKey: "forecastOver")
        let available = over ? summary.expenses - 120 : max(app.budgets.limits[Budgets.totalKey] ?? 0, summary.expenses + bills + 212.40)
        let safe = available - summary.expenses - bills
        let left = last - today + 1
        forecast = Forecast(month: DateFormatting.period(.now), basis: .budget, available: available, income: summary.income,
                            expectedIncome: 0, spent: summary.expenses, bills: bills, safe: safe, daysLeft: left,
                            perDay: max(safe, 0) / Double(left), dailyUsual: 38.60,
                            projectedSpent: summary.expenses + bills + 38.60 * Double(left),
                            projectedCash: (BankStore.shared.status?.euroBalance ?? 0) - bills - 38.60 * Double(left), upcoming: upcoming)
    }
    #endif
}

enum PlanningFormat {
    private static let short = Date.FormatStyle(locale: Locale(identifier: "en_GB")).day().month(.abbreviated)

    /// "2027-01-05" -> "5 Jan", as on the web, whatever the phone's region.
    static func day(_ iso: String) -> String { DateFormatting.day(from: iso)?.formatted(short) ?? iso }
}

// MARK: Subscriptions

struct Subscription: Codable, Identifiable, Hashable {
    struct PriceChange: Codable, Hashable { let from: Double; let to: Double; let date: String }

    let key: String
    let label: String
    /// 1, 3 or 12.
    let everyMonths: Int
    let amount: Double
    let fixed: Bool
    let lastDate: String
    let nextDate: String
    let count: Int
    let categoryId: String?
    let paidBy: String?
    let priceChange: PriceChange?
    let yearly: Double
    /// The recurring template that logs it, when there is one.
    var templateId: String?
    var ignored: Bool

    var id: String { key }
    var canRepeat: Bool { everyMonths == 1 && templateId == nil && !ignored }

    var schedule: String {
        let every = switch everyMonths {
        case 1: "Monthly"
        case 12: "Yearly"
        default: "Every \(everyMonths) months"
        }
        return "\(every) · next \(PlanningFormat.day(nextDate))"
    }
}

/// Subscriptions and bank rules. Like Manage, straight to the server: offline
/// a change is refused rather than queued.
@MainActor
enum PlanningAPI {
    private static var api: APIClient { .shared }
    private static var app: AppStore { .shared }

    private struct OK: Decodable { let ok: Bool }

    private static var blockedOffline: Bool {
        guard !app.isDemo, !app.isOnline else { return false }
        app.show(.info("Connect to the internet to change this."))
        return true
    }

    private static func report(_ error: Error) {
        if error is CancellationError || (error as? URLError)?.code == .cancelled { return }
        app.show(AppStore.isNetwork(error) ? .info("Can't reach the server. Try again when you're online.")
                                           : .error(error.localizedDescription))
    }

    // MARK: Subscriptions

    static func subscriptions() async -> [Subscription]? {
        #if DEBUG
        if app.isDemo { return demoSubscriptions }
        #endif
        do { return try await api.get("/subscriptions") } catch { report(error); return nil }
    }

    static func setIgnored(_ item: Subscription, _ ignored: Bool) async -> Bool {
        if blockedOffline { return false }
        if app.isDemo { return true }
        struct Body: Encodable { let key: String; let ignored: Bool }
        do {
            let _: OK = try await api.post("/subscriptions/ignore", Body(key: item.key, ignored: ignored))
            ForecastStore.shared.markStale()
            return true
        } catch { report(error); return false }
    }

    /// Makes it a recurring template; returns the template's id.
    static func track(_ item: Subscription, category: String?) async -> String? {
        if blockedOffline { return nil }
        if app.isDemo { return "demo-\(item.key)" }
        struct Body: Encodable { let key: String; let category: String? }
        do {
            let template: Recurring = try await api.post("/subscriptions/track", Body(key: item.key, category: category))
            ForecastStore.shared.markStale()
            return template.id
        } catch { report(error); return nil }
    }

    // MARK: Bank rules

    static func rules() async -> [BankRule]? {
        #if DEBUG
        if app.isDemo { return demoRules }
        #endif
        do { return try await api.get("/bank/rules") } catch { report(error); return nil }
    }

    /// Creates the rule and returns how many waiting movements it handled.
    static func createRule(pattern: String, type: TransactionType, action: BankRule.Action, category: String?, tag: String?) async -> Int? {
        if blockedOffline { return nil }
        if app.isDemo { return 2 }
        struct Body: Encodable { let pattern: String; let type: TransactionType; let action: BankRule.Action; let category: String?; let tag: String? }
        struct Created: Decodable { let applied: Int }
        do {
            let created: Created = try await api.post("/bank/rules", Body(pattern: pattern, type: type, action: action, category: category, tag: tag))
            return created.applied
        } catch { report(error); return nil }
    }

    static func deleteRule(_ rule: BankRule) async -> Bool {
        if blockedOffline { return false }
        if app.isDemo { return true }
        do {
            try await api.delete("/bank/rules/\(rule.id)")
            return true
        } catch { report(error); return false }
    }

    #if DEBUG
    static var demoSubscriptions: [Subscription] {
        func date(_ days: Int) -> String { DateFormatting.iso(Calendar.current.date(byAdding: .day, value: days, to: .now)!) }
        return [
            Subscription(key: "netflix", label: "Netflix", everyMonths: 1, amount: 15.99, fixed: true, lastDate: date(-24), nextDate: date(6), count: 14,
                         categoryId: "c8", paidBy: "demo", priceChange: .init(from: 13.99, to: 15.99, date: date(-24)), yearly: 191.88, templateId: "r3", ignored: false),
            Subscription(key: "spotify", label: "Spotify", everyMonths: 1, amount: 11.99, fixed: true, lastDate: date(-30), nextDate: date(0), count: 9,
                         categoryId: "c8", paidBy: nil, priceChange: nil, yearly: 143.88, templateId: nil, ignored: false),
            Subscription(key: "enel", label: "Enel Energia", everyMonths: 1, amount: 84.30, fixed: false, lastDate: date(-29), nextDate: date(1), count: 11,
                         categoryId: "c7", paidBy: nil, priceChange: nil, yearly: 1011.60, templateId: nil, ignored: false),
            Subscription(key: "tari", label: "Acqua condominio", everyMonths: 3, amount: 62, fixed: false, lastDate: date(-40), nextDate: date(50), count: 5,
                         categoryId: "c3", paidBy: nil, priceChange: nil, yearly: 248, templateId: nil, ignored: false),
            Subscription(key: "icloud", label: "iCloud+", everyMonths: 1, amount: 2.99, fixed: true, lastDate: date(-12), nextDate: date(18), count: 20,
                         categoryId: nil, paidBy: "demo", priceChange: nil, yearly: 35.88, templateId: nil, ignored: false),
            Subscription(key: "assicurazione", label: "Assicurazione auto", everyMonths: 12, amount: 540, fixed: true, lastDate: date(-200), nextDate: date(165), count: 3,
                         categoryId: "c4", paidBy: "demo2", priceChange: nil, yearly: 540, templateId: nil, ignored: false),
            Subscription(key: "bar", label: "Bar Centrale", everyMonths: 1, amount: 18.50, fixed: false, lastDate: date(-20), nextDate: date(10), count: 4,
                         categoryId: "c2", paidBy: nil, priceChange: nil, yearly: 222, templateId: nil, ignored: true),
        ]
    }

    static let demoRules: [BankRule] = [
        BankRule(id: "b1", pattern: "ESSELUNGA", type: .expense, action: .import, category: "c1", tag: nil),
        BankRule(id: "b2", pattern: "Condominio Via Roma", type: .expense, action: .import, category: "c3", tag: nil),
        BankRule(id: "b3", pattern: "Interest payment", type: .earning, action: .dismiss, category: nil, tag: nil),
    ]
    #endif
}

/// Handles matching bank movements without a tap.
struct BankRule: Codable, Identifiable, Hashable {
    enum Action: String, Codable { case `import`, dismiss }

    let id: String
    let pattern: String
    let type: TransactionType
    let action: Action
    let category: String?
    let tag: String?
}
