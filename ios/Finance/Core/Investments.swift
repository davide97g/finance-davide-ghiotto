import Foundation
import SwiftUI

// Investments typed in by hand and priced from a public quote feed
// (`backend/src/routes/investments.ts`). Writes go straight to the server
// (like Profile › Manage): offline they are refused, not queued. The last
// read is cached on disk so the screen still shows offline.

// MARK: Models

struct Holding: Codable, Hashable, Identifiable {
    enum PriceSource: String, Codable {
        case quote, manual, none

        init(from decoder: Decoder) throws {
            let raw = try decoder.singleValueContainer().decode(String.self)
            self = PriceSource(rawValue: raw) ?? .none
        }
    }

    let id: String
    var ownerId: String?
    var broker: String
    var name: String
    var isin: String?
    var symbol: String?
    var quantity: Double
    var avgPrice: Double?
    var manualPrice: Double?
    /// Per share, in `priceCurrency`.
    var price: Double?
    var priceCurrency: String?
    /// Euros per share actually used: the quote, else the manual price.
    var priceEur: Double?
    var priceAt: String?
    var priceSource: PriceSource
    var value: Double?
    var cost: Double?
    var gain: Double?
    /// Fraction: 0.79 = 79%.
    var gainPct: Double?
    var day: Double?

    /// Same fund across brokers: the ISIN, else the ticker, else the row.
    var fundKey: String { isin?.uppercased() ?? symbol?.uppercased() ?? id }
}

struct Portfolio: Codable, Hashable {
    struct Totals: Codable, Hashable {
        var value: Double
        var cost: Double
        var gain: Double
        var gainPct: Double?
        var day: Double
        var dayPct: Double?
    }

    struct Broker: Codable, Hashable, Identifiable {
        var broker: String
        var value: Double
        var cost: Double
        var gain: Double
        var id: String { broker }
    }

    var asOf: String?
    var totals: Totals
    var brokers: [Broker]
    var holdings: [Holding]

    var asOfDate: Date? { asOf.flatMap(InvestmentFormat.date(fromISO:)) }
    var isEmpty: Bool { holdings.isEmpty }

    /// Broker sections in the server's order (by value), each with its rows.
    var sections: [(broker: Broker, holdings: [Holding])] {
        let grouped = Dictionary(grouping: holdings, by: \.broker)
        var seen = Set<String>()
        var out: [(Broker, [Holding])] = []
        for b in brokers where grouped[b.broker] != nil {
            seen.insert(b.broker)
            out.append((b, grouped[b.broker]!))
        }
        // A broker missing from `brokers` (should not happen) still shows.
        for (name, rows) in grouped where !seen.contains(name) {
            let value = rows.reduce(0) { $0 + ($1.value ?? 0) }
            let cost = rows.reduce(0) { $0 + ($1.cost ?? 0) }
            out.append((Broker(broker: name, value: value, cost: cost, gain: value - cost), rows))
        }
        return out
    }
}

struct LookupResult: Codable, Hashable, Identifiable {
    var symbol: String
    var name: String
    var exchange: String?
    var type: String?
    var price: Double?
    var currency: String?
    var priceEur: Double?
    var id: String { symbol }
}

struct Projection: Codable, Hashable {
    struct Point: Codable, Hashable, Identifiable {
        var offset: Int
        /// "YYYY-MM"
        var month: String
        var p10: Double
        var p25: Double
        var p50: Double
        var p75: Double
        var p90: Double
        var contributed: Double
        var id: Int { offset }
        var date: Date { InvestmentFormat.monthKey(month).firstDay }
    }

    struct Goal: Codable, Hashable {
        var amount: Double
        var date: String?
        var label: String?
        var cash: Double
        var medianMonth: String?
        var probability: Double?
    }

    var start: Double
    var monthly: Double
    var rate: Double
    var years: Int
    var inflation: Double
    var volatility: Double
    var volatilitySource: String
    var historyMonths: Int
    var pastReturn: Double?
    var points: [Point]
    var goal: Goal?
}

/// `settings/investing`: the projection controls, shared by the household.
struct InvestingPrefs: Codable, Hashable {
    var monthly: Double = 0
    var rate: Double = 0.06
    var years: Int = 20
    var inflation: Double = 0

    static let defaults = InvestingPrefs()
    static let horizons = [5, 10, 20, 30]
    static let rates: [(rate: Double, label: String)] = [(0.04, "Cautious"), (0.06, "Middle"), (0.08, "Optimistic")]
    static let inflationRate = 0.02

    var query: String {
        "monthly=\(monthly)&rate=\(rate)&years=\(years)&inflation=\(inflation)"
    }

    /// The setting may be `null`, `{}` or partial.
    struct Document: Decodable {
        var monthly: Double?
        var rate: Double?
        var years: Double?
        var inflation: Double?
        var prefs: InvestingPrefs {
            var p = InvestingPrefs()
            if let monthly { p.monthly = monthly }
            if let rate { p.rate = rate }
            if let years { p.years = Int(years.rounded()) }
            if let inflation { p.inflation = inflation }
            return p
        }
    }
}

/// What the add/edit form sends. `nil` optionals go out as `null`, so a PUT
/// can clear them.
struct HoldingDraft: Encodable, Equatable {
    var broker: String
    var name: String
    var isin: String?
    var symbol: String?
    var quantity: Double
    var avgPrice: Double?
    var manualPrice: Double?
    /// False leaves `symbol` out of a PUT: sending it, even unchanged, makes
    /// the server drop the quote and fetch it again.
    var sendsSymbol = true

    enum CodingKeys: String, CodingKey { case broker, name, isin, symbol, quantity, avgPrice, manualPrice }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(broker, forKey: .broker)
        try c.encode(name, forKey: .name)
        try c.encode(isin, forKey: .isin)
        if sendsSymbol { try c.encode(symbol, forKey: .symbol) }
        try c.encode(quantity, forKey: .quantity)
        try c.encode(avgPrice, forKey: .avgPrice)
        try c.encode(manualPrice, forKey: .manualPrice)
    }

    static func isValidISIN(_ text: String) -> Bool {
        text.range(of: #"^[A-Z]{2}[A-Z0-9]{9}[0-9]$"#, options: .regularExpression) != nil
    }
}

// MARK: Allocation

struct AllocationSlice: Identifiable, Equatable {
    let id: String
    let name: String
    let value: Double
    let fraction: Double
    /// Index in `Allocation.palette`.
    let tone: Int
}

enum Allocation {
    enum Mode: String, CaseIterable { case fund, broker }

    /// Muted, distinct in light and dark; the last one is "Other".
    static let palette: [Color] = [
        Color(light: "#7B6CF6", dark: "#A99FFF"),
        Color(light: "#9BC53D", dark: "#C6EE6A"),
        Color(light: "#2E9C9A", dark: "#4FD1C5"),
        Color(light: "#E39B2D", dark: "#F5B85A"),
        Color(light: "#D0567F", dark: "#F08BAE"),
        Color(light: "#3D7DD8", dark: "#7AAAF0"),
        Color(light: "#A3A79F", dark: "#6F736C"),
    ]

    /// One slice per fund (same ISIN across brokers merged, named once) or
    /// per broker, biggest first; past `limit` the rest is "Other".
    static func slices(_ holdings: [Holding], by mode: Mode, limit: Int = 6) -> [AllocationSlice] {
        var order: [String] = []
        var names: [String: String] = [:]
        var values: [String: Double] = [:]
        // Biggest row first, so a merged fund takes the name of its largest position.
        for h in holdings.sorted(by: { ($0.value ?? 0) > ($1.value ?? 0) }) {
            guard let v = h.value, v > 0 else { continue }
            let key = mode == .fund ? h.fundKey : h.broker
            if values[key] == nil { order.append(key); names[key] = mode == .fund ? h.name : h.broker }
            values[key, default: 0] += v
        }
        let total = values.values.reduce(0, +)
        guard total > 0 else { return [] }
        let sorted = order.sorted { values[$0]! > values[$1]! }
        let shown = sorted.count > limit ? Array(sorted.prefix(limit - 1)) : sorted
        var out = shown.enumerated().map { i, key in
            AllocationSlice(id: key, name: names[key]!, value: values[key]!, fraction: values[key]! / total,
                            tone: min(i, palette.count - 2))
        }
        if shown.count < sorted.count {
            let rest = sorted.dropFirst(shown.count).reduce(0) { $0 + values[$1]! }
            out.append(AllocationSlice(id: "other", name: "Other", value: rest, fraction: rest / total, tone: palette.count - 1))
        }
        return out
    }
}

// MARK: Formatting and parsing

enum InvestmentFormat {
    private static func decimal(_ min: Int, _ max: Int, grouping: Bool = true) -> NumberFormatter {
        let f = NumberFormatter()
        f.locale = Locale(identifier: "de_DE")
        f.numberStyle = .decimal
        f.minimumFractionDigits = min
        f.maximumFractionDigits = max
        f.usesGroupingSeparator = grouping
        return f
    }
    private static let two = decimal(2, 2)
    private static let four = decimal(2, 4)
    private static let one = decimal(1, 1)
    private static let shares = decimal(0, 6)

    static func currencySymbol(_ code: String?) -> String {
        switch code ?? "EUR" {
        case "EUR": return "€"
        case "USD": return "$"
        case "GBP": return "£"
        case "JPY": return "¥"
        case "CHF": return "CHF"
        default: return code ?? "€"
        }
    }

    /// "€ 129,35", "$ 0,8123", "1.234,50 p" (pence).
    static func price(_ value: Double, currency: String?) -> String {
        let body = (abs(value) < 1 ? four : two).string(from: NSNumber(value: value)) ?? "0"
        if currency == "GBp" || currency == "GBX" { return "\(body)\u{2009}p" }
        return "\(currencySymbol(currency))\u{2009}\(body)"
    }

    /// "200", "2,558728"
    static func quantity(_ value: Double) -> String {
        shares.string(from: NSNumber(value: value)) ?? "\(value)"
    }

    /// "+79,3%", "−0,4%"
    static func percent(_ fraction: Double, sign: Bool = true) -> String {
        let value = fraction * 100
        let body = one.string(from: NSNumber(value: abs(value))) ?? "0"
        let prefix = value < -0.05 ? "−" : (sign && value > 0.05 ? "+" : "")
        return "\(prefix)\(body)%"
    }

    /// "€950", "€9,5k", "€313k", "€1,2M"
    static func short(_ value: Double) -> String {
        let a = abs(value)
        let prefix = value < 0 ? "−" : ""
        let body: String
        if a < 1_000 { body = "\(Int(a.rounded()))" }
        else if a < 10_000 { body = "\(one.string(from: NSNumber(value: a / 1_000)) ?? "")k".replacingOccurrences(of: ",0k", with: "k") }
        else if a < 1_000_000 { body = "\(Int((a / 1_000).rounded()))k" }
        else { body = "\(one.string(from: NSNumber(value: a / 1_000_000)) ?? "")M".replacingOccurrences(of: ",0M", with: "M") }
        return "\(prefix)€\(body)"
    }

    static func monthKey(_ month: String) -> MonthKey {
        let parts = month.split(separator: "-").compactMap { Int($0) }
        return MonthKey(year: parts.first ?? 2000, month: parts.count > 1 ? parts[1] : 1)
    }

    private static let isoFractional: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f
    }()
    private static let isoPlain = ISO8601DateFormatter()

    static func date(fromISO text: String) -> Date? {
        isoFractional.date(from: text) ?? isoPlain.date(from: text)
    }
}

/// Share quantities: up to six decimals, typed with a comma or a dot.
enum Quantity {
    /// Keeps digits and one decimal separator (shown as a comma), at most `decimals` after it.
    static func clean(_ text: String, decimals: Int = 6) -> String {
        let allowed = text.replacingOccurrences(of: ".", with: ",").filter { $0.isNumber || $0 == "," }
        let parts = allowed.split(separator: ",", maxSplits: 1, omittingEmptySubsequences: false)
        guard parts.count == 2 else { return String(allowed.prefix(10)) }
        return "\(parts[0].prefix(10)),\(parts[1].filter(\.isNumber).prefix(decimals))"
    }

    /// "2,558728" and "2.558728" both read 2.558728; "1.234,5" reads 1234.5.
    static func parse(_ text: String) -> Double? {
        var s = text.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: " ", with: "")
        guard !s.isEmpty else { return nil }
        if s.contains(","), s.contains(".") {
            // The last separator is the decimal one; the other groups thousands.
            let decimal: Character = s.lastIndex(of: ",")! > s.lastIndex(of: ".")! ? "," : "."
            s = s.filter { $0 != (decimal == "," ? "." : ",") }
        }
        s = s.replacingOccurrences(of: ",", with: ".")
        guard s.filter({ $0 == "." }).count <= 1, let v = Double(s), v.isFinite, v >= 0 else { return nil }
        return v
    }

    /// For an edit field: "2,558728", "200".
    static func text(_ value: Double, decimals: Int = 6) -> String {
        let f = NumberFormatter()
        f.locale = Locale(identifier: "de_DE")
        f.numberStyle = .decimal
        f.usesGroupingSeparator = false
        f.maximumFractionDigits = decimals
        return f.string(from: NSNumber(value: value)) ?? ""
    }
}

// MARK: Store

@MainActor @Observable
final class InvestmentsStore {
    static let shared = InvestmentsStore()

    private(set) var portfolio: Portfolio?
    private(set) var projection: Projection?
    private(set) var prefs = InvestingPrefs.defaults
    private(set) var isLoading = false
    private(set) var isRefreshing = false
    private(set) var isProjecting = false

    private let api = APIClient.shared
    private var app: AppStore { AppStore.shared }
    private var prefsLoaded = false
    private var projectionTask: Task<Void, Never>?
    private var prefsTask: Task<Void, Never>?

    init() { restore() }

    var hasHoldings: Bool { !(portfolio?.holdings.isEmpty ?? true) }

    /// Every broker in use plus the two the household has, for the form's menu.
    var brokerChoices: [String] {
        var list = portfolio?.brokers.map(\.broker) ?? []
        for name in ["Trade Republic", "Degiro"] where !list.contains(name) { list.append(name) }
        return list
    }

    // MARK: Cache

    private struct Cache: Codable {
        var portfolio: Portfolio?
        var projection: Projection?
        var prefs: InvestingPrefs?
    }

    private static var cacheURL: URL? {
        FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: SnapshotStore.appGroup)?
            .appendingPathComponent("Library/Application Support/investments.json")
    }

    private func restore() {
        #if DEBUG
        if AppStore.isDemo { return }
        #endif
        guard let url = Self.cacheURL, let data = try? Data(contentsOf: url),
              let cache = try? JSONDecoder().decode(Cache.self, from: data) else { return }
        portfolio = cache.portfolio
        projection = cache.projection
        if let p = cache.prefs { prefs = p }
    }

    private func persist() {
        guard !app.isDemo, let url = Self.cacheURL else { return }
        let cache = Cache(portfolio: portfolio, projection: projection, prefs: prefs)
        Task.detached(priority: .utility) {
            guard let data = try? JSONEncoder().encode(cache) else { return }
            try? FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            try? data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        }
    }

    func wipe() {
        portfolio = nil
        projection = nil
        prefs = .defaults
        prefsLoaded = false
        if let url = Self.cacheURL { try? FileManager.default.removeItem(at: url) }
    }

    // MARK: Reads

    /// Holdings only: Home's card needs no projection.
    func loadPortfolio() async {
        #if DEBUG
        if app.isDemo { if portfolio == nil { loadDemo() }; return }
        #endif
        guard app.isOnline, !isLoading else { return }
        isLoading = true
        defer { isLoading = false }
        if let fresh: Portfolio = try? await api.get("/investments") {
            withAnimation(.snappy) { portfolio = fresh }
            persist()
        }
    }

    /// Everything the screen shows.
    func load() async {
        async let holdings: Void = loadPortfolio()
        if !prefsLoaded { await loadPrefs() }
        await loadProjection()
        _ = await holdings
    }

    /// SSE "investments": someone else changed a holding.
    func changed() async {
        await load()
        await NetWorthStore.shared.load()
    }

    func refresh() async {
        #if DEBUG
        if app.isDemo {
            isRefreshing = true
            try? await Task.sleep(for: .milliseconds(600))
            isRefreshing = false
            return
        }
        #endif
        guard app.isOnline else {
            app.show(.info("Prices need a connection."))
            return
        }
        isRefreshing = true
        defer { isRefreshing = false }
        do {
            let fresh: Portfolio = try await api.post("/investments/refresh", [String: String]())
            withAnimation(.snappy) { portfolio = fresh }
            persist()
            await loadProjection()
            await NetWorthStore.shared.load()
        } catch {
            report(error)
        }
    }

    private func loadPrefs() async {
        #if DEBUG
        if app.isDemo { prefsLoaded = true; if prefs == .defaults { prefs.monthly = 500 }; return }
        #endif
        guard app.isOnline else { return }
        do {
            let document: InvestingPrefs.Document? = try await api.get("/settings/investing")
            if let document { prefs = document.prefs }
            prefsLoaded = true
        } catch {}
    }

    func loadProjection() async {
        #if DEBUG
        if app.isDemo { projection = Self.demoProjection(start: portfolio?.totals.value ?? 0, prefs: prefs); return }
        #endif
        guard app.isOnline else { return }
        isProjecting = true
        defer { isProjecting = false }
        if let fresh: Projection = try? await api.get("/investments/projection?\(prefs.query)") {
            projection = fresh
            persist()
        }
    }

    /// The controls moved: redraw soon, save a little later.
    func update(_ change: (inout InvestingPrefs) -> Void) {
        var next = prefs
        change(&next)
        guard next != prefs else { return }
        prefs = next
        projectionTask?.cancel()
        projectionTask = Task {
            try? await Task.sleep(for: .milliseconds(350))
            guard !Task.isCancelled else { return }
            await loadProjection()
        }
        prefsTask?.cancel()
        prefsTask = Task {
            try? await Task.sleep(for: .milliseconds(900))
            guard !Task.isCancelled, !app.isDemo, app.isOnline else { return }
            let _: InvestingPrefs? = try? await api.put("/settings/investing", next)
        }
    }

    func lookup(_ query: String) async throws -> [LookupResult] {
        let q = query.trimmingCharacters(in: .whitespaces)
        guard q.count >= 2 else { return [] }
        #if DEBUG
        if app.isDemo { try? await Task.sleep(for: .milliseconds(250)); return Self.demoLookup(q) }
        #endif
        struct Response: Decodable { var results: [LookupResult] }
        let encoded = q.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed.subtracting(CharacterSet(charactersIn: "&+=?"))) ?? q
        let response: Response = try await api.get("/investments/lookup?q=\(encoded)")
        return response.results
    }

    // MARK: Writes

    private func blockedOffline() -> Bool {
        guard !app.isDemo, !app.isOnline else { return false }
        app.show(.info("Connect to the internet to change this."))
        Haptics.error()
        return true
    }

    private func report(_ error: Error) {
        if AppStore.isNetwork(error) {
            app.show(.info("Can't reach the server. Try again when you're online."))
        } else {
            app.show(.error(error.localizedDescription))
        }
    }

    /// Creates when `id` is nil. Returns whether it saved.
    @discardableResult
    func save(_ draft: HoldingDraft, id: String?) async -> Bool {
        if blockedOffline() { return false }
        #if DEBUG
        if app.isDemo { saveDemo(draft, id: id); return true }
        #endif
        do {
            if let id {
                let _: Holding = try await api.put("/investments/\(id)", draft)
            } else {
                let _: Holding = try await api.post("/investments", draft)
            }
            await afterWrite()
            return true
        } catch {
            report(error)
            return false
        }
    }

    @discardableResult
    func delete(_ holding: Holding) async -> Bool {
        if blockedOffline() { return false }
        #if DEBUG
        if app.isDemo {
            withAnimation(.snappy) { portfolio = Self.demoPortfolio(portfolio?.holdings.filter { $0.id != holding.id } ?? []) }
            return true
        }
        #endif
        do {
            try await api.delete("/investments/\(holding.id)")
            if var p = portfolio {
                p.holdings.removeAll { $0.id == holding.id }
                withAnimation(.snappy) { portfolio = p }
            }
            await afterWrite()
            return true
        } catch {
            report(error)
            return false
        }
    }

    private func afterWrite() async {
        if let fresh: Portfolio = try? await api.get("/investments") {
            withAnimation(.snappy) { portfolio = fresh }
            persist()
        }
        await loadProjection()
        await NetWorthStore.shared.load()
    }

    // MARK: Demo

    #if DEBUG
    func loadDemo() {
        if UserDefaults.standard.bool(forKey: "investmentsEmpty") {
            portfolio = Self.demoPortfolio([])
            return
        }
        func row(_ id: String, _ broker: String, _ name: String, _ isin: String, _ symbol: String,
                 _ qty: Double, _ avg: Double, _ price: Double, dayPct: Double) -> Holding {
            Self.valuate(Holding(id: id, broker: broker, name: name, isin: isin, symbol: symbol, quantity: qty,
                                 avgPrice: avg, price: price, priceCurrency: "EUR", priceEur: price,
                                 priceAt: ISO8601DateFormatter().string(from: .now.addingTimeInterval(-25 * 60)),
                                 priceSource: .quote), previous: price / (1 + dayPct))
        }
        let nasdaq = "iShares NASDAQ 100 UCITS ETF USD (Acc)"
        portfolio = Self.demoPortfolio([
            row("h1", "Degiro", "Vanguard S&P 500 UCITS ETF USD Dis", "IE00B3XXRP09", "VUSA.AS", 200, 72.1434, 129.349, dayPct: 0.0042),
            row("h2", "Degiro", nasdaq, "IE00B53SZB19", "SXRV.DE", 5, 636.122, 1490.4, dayPct: 0.0081),
            row("h3", "Trade Republic", nasdaq, "IE00B53SZB19", "SXRV.DE", 2.558728, 1185.22, 1490.4, dayPct: 0.0081),
            row("h4", "Trade Republic", "Vanguard FTSE All-World UCITS ETF USD (Acc)", "IE00BK5BQT80", "VWCE.DE",
                25.810977, 141.03, 169.28, dayPct: -0.0035),
        ])
    }

    private static func round2(_ v: Double) -> Double { (v * 100).rounded() / 100 }

    private static func valuate(_ h: Holding, previous: Double?) -> Holding {
        var h = h
        h.value = h.priceEur.map { round2(h.quantity * $0) }
        h.cost = h.avgPrice.map { round2(h.quantity * $0) }
        if let v = h.value, let c = h.cost { h.gain = round2(v - c); h.gainPct = c > 0 ? (v - c) / c : nil }
        if let p = h.priceEur, let previous { h.day = round2(h.quantity * (p - previous)) }
        return h
    }

    /// Totals and broker split worked out like the server does.
    static func demoPortfolio(_ rows: [Holding]) -> Portfolio {
        let rows = rows.sorted { ($0.value ?? 0) > ($1.value ?? 0) }
        var value = 0.0, cost = 0.0, day = 0.0, costKnown = 0.0
        for h in rows {
            value += h.value ?? 0
            day += h.day ?? 0
            if let c = h.cost, let v = h.value { cost += c; costKnown += v }
        }
        var brokers: [String: (Double, Double)] = [:]
        for h in rows { brokers[h.broker, default: (0, 0)].0 += h.value ?? 0; brokers[h.broker, default: (0, 0)].1 += h.cost ?? 0 }
        let gain = costKnown - cost
        return Portfolio(
            asOf: rows.compactMap(\.priceAt).max(),
            totals: .init(value: round2(value), cost: round2(cost), gain: round2(gain), gainPct: cost > 0 ? gain / cost : nil,
                          day: round2(day), dayPct: value - day != 0 ? day / (value - day) : nil),
            brokers: brokers.map { Portfolio.Broker(broker: $0.key, value: round2($0.value.0), cost: round2($0.value.1),
                                                     gain: round2($0.value.0 - $0.value.1)) }
                .sorted { $0.value > $1.value },
            holdings: rows)
    }

    private func saveDemo(_ draft: HoldingDraft, id: String?) {
        var rows = portfolio?.holdings ?? []
        let listing = draft.symbol.flatMap { s in Self.demoLookup(s).first { $0.symbol == s } }
        let existing = rows.first { $0.id == id }
        let priceEur = listing?.priceEur ?? (draft.symbol != nil && draft.symbol == existing?.symbol ? existing?.priceEur : nil)
        var h = Holding(id: id ?? "h\(Int(Date.now.timeIntervalSince1970))", broker: draft.broker, name: draft.name,
                        isin: draft.isin, symbol: draft.symbol, quantity: draft.quantity, avgPrice: draft.avgPrice,
                        manualPrice: draft.manualPrice, price: listing?.price ?? (priceEur == nil ? nil : existing?.price),
                        priceCurrency: listing?.currency ?? existing?.priceCurrency,
                        priceEur: priceEur ?? draft.manualPrice,
                        priceAt: priceEur == nil ? nil : ISO8601DateFormatter().string(from: .now),
                        priceSource: priceEur != nil ? .quote : (draft.manualPrice != nil ? .manual : .none))
        h = Self.valuate(h, previous: nil)
        rows.removeAll { $0.id == h.id }
        rows.append(h)
        withAnimation(.snappy) { portfolio = Self.demoPortfolio(rows) }
        projection = Self.demoProjection(start: portfolio?.totals.value ?? 0, prefs: prefs)
    }

    static func demoLookup(_ query: String) -> [LookupResult] {
        let all = [
            LookupResult(symbol: "VWCE.DE", name: "Vanguard FTSE All-World UCITS ETF USD Acc", exchange: "XETRA", type: "ETF",
                         price: 169.28, currency: "EUR", priceEur: 169.28),
            LookupResult(symbol: "VWCE.MI", name: "Vanguard FTSE All-World UCITS ETF USD Acc", exchange: "Milan", type: "ETF",
                         price: 169.34, currency: "EUR", priceEur: 169.34),
            LookupResult(symbol: "VWRA.L", name: "Vanguard FTSE All-World UCITS ETF USD Acc", exchange: "London", type: "ETF",
                         price: 198.62, currency: "USD", priceEur: 169.21),
            LookupResult(symbol: "VUSA.AS", name: "Vanguard S&P 500 UCITS ETF USD Dis", exchange: "Amsterdam", type: "ETF",
                         price: 129.349, currency: "EUR", priceEur: 129.349),
            LookupResult(symbol: "VUSA.L", name: "Vanguard S&P 500 UCITS ETF USD Dis", exchange: "London", type: "ETF",
                         price: 11_052.5, currency: "GBp", priceEur: 129.42),
            LookupResult(symbol: "SXRV.DE", name: "iShares NASDAQ 100 UCITS ETF USD (Acc)", exchange: "XETRA", type: "ETF",
                         price: 1490.4, currency: "EUR", priceEur: 1490.4),
            LookupResult(symbol: "CNDX.L", name: "iShares NASDAQ 100 UCITS ETF USD (Acc)", exchange: "London", type: "ETF",
                         price: 1745.1, currency: "USD", priceEur: 1486.8),
        ]
        let q = query.lowercased()
        let words = q.split(separator: " ").map(String.init)
        let hits = all.filter { r in
            let hay = "\(r.symbol) \(r.name)".lowercased()
            return words.allSatisfy { hay.contains($0) }
        }
        if !hits.isEmpty { return hits }
        // An ISIN in the demo finds the fund it belongs to.
        switch query.uppercased() {
        case "IE00BK5BQT80": return Array(all.prefix(3))
        case "IE00B3XXRP09": return Array(all[3...4])
        case "IE00B53SZB19": return Array(all[5...6])
        default: return []
        }
    }

    /// A deterministic stand-in for the server's Monte Carlo: the median
    /// compounds at the rate, the bands spread log-normally at 15% a year.
    static func demoProjection(start: Double, prefs: InvestingPrefs) -> Projection {
        let sigma = 0.15
        let months = prefs.years * 12
        let monthlyRate = pow(1 + prefs.rate, 1.0 / 12) - 1
        var median = start
        var points: [Projection.Point] = []
        var month = MonthKey.current
        for m in 0...months {
            if m > 0 { median = median * (1 + monthlyRate) + prefs.monthly; month = month.next }
            let t = Double(m) / 12
            let deflate = pow(1 + prefs.inflation, t)
            let spread = { (z: Double) in round2(median * exp(z * sigma * sqrt(t)) / deflate) }
            points.append(.init(offset: m, month: String(format: "%04d-%02d", month.year, month.month),
                                p10: spread(-1.2816), p25: spread(-0.6745), p50: round2(median / deflate),
                                p75: spread(0.6745), p90: spread(1.2816), contributed: round2(start + prefs.monthly * Double(m))))
        }
        var goal: Projection.Goal?
        if NetWorthStore.shared.series == nil { NetWorthStore.shared.loadDemo() }
        if let g = NetWorthStore.shared.goal {
            let cash = NetWorthStore.shared.series?.cash ?? 0
            let needed = g.amount - cash
            let hit = points.first { $0.p50 >= needed }
            var probability: Double?
            if let date = g.targetDate {
                let target = MonthKey(date: date), now = MonthKey.current
                let offset = min((target.year - now.year) * 12 + target.month - now.month, months)
                if offset > 0 {
                    let p = points[offset]
                    let z = log(max(needed, 1) / p.p50) / (sigma * sqrt(Double(offset) / 12))
                    probability = 0.5 * erfc(z / 2.0.squareRoot())
                }
            }
            goal = .init(amount: g.amount, date: g.date, label: g.label, cash: cash, medianMonth: hit?.month, probability: probability)
        }
        return Projection(start: start, monthly: prefs.monthly, rate: prefs.rate, years: prefs.years, inflation: prefs.inflation,
                          volatility: sigma, volatilitySource: "history", historyMonths: 119, pastReturn: 0.121,
                          points: points, goal: goal)
    }
    #endif
}
