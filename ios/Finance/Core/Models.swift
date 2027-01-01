import Foundation

/// Mirrors `src/models/*` in the web app. The API serializes exactly these
/// shapes (see `backend/src/lib/serialize.ts`): optional fields are omitted,
/// never null, and `amount` is always a positive number.

enum TransactionType: String, Codable, CaseIterable, Identifiable {
    case expense
    case earning

    var id: String { rawValue }
    var label: String { self == .expense ? "Expense" : "Income" }
}

struct AppUser: Codable, Equatable {
    let uid: String
    let email: String?
    let displayName: String?
    let photoURL: String?
    let isAdmin: Bool?

    var firstName: String {
        let name = displayName ?? email ?? ""
        return name.split(separator: " ").first.map(String.init)
            ?? name.split(separator: "@").first.map(String.init) ?? ""
    }

    var initials: String {
        let source = displayName ?? email ?? "?"
        let parts = source.split(separator: " ").prefix(2)
        return parts.compactMap(\.first).map(String.init).joined().uppercased()
    }
}

struct Transaction: Codable, Identifiable, Hashable {
    var id: String
    var date: String          // YYYY-MM-DD
    var month: String         // "January" … "December"
    var year: String          // "2026"
    var amount: Double
    var description: String
    var category: String      // category id
    var type: TransactionType
    var tag: String?
    var recurringId: String?
    var createdAt: Double?
    /// Household member who paid; nil means shared (or never set).
    var paidBy: String? = nil
    /// Links the parts of one payment split across categories.
    var splitId: String? = nil

    var day: Date { DateFormatting.day(from: date) ?? .distantPast }
    var signedAmount: Double { type == .expense ? -amount : amount }
    var yearValue: Int { Int(year) ?? 0 }
    /// Created on this device and not on the server yet.
    var isLocal: Bool { id.hasPrefix(Transaction.localPrefix) }

    static let localPrefix = "local-"

    init(id: String, date: String, month: String, year: String, amount: Double, description: String,
         category: String, type: TransactionType, tag: String? = nil, recurringId: String? = nil, createdAt: Double? = nil,
         paidBy: String? = nil, splitId: String? = nil) {
        self.id = id; self.date = date; self.month = month; self.year = year; self.amount = amount
        self.description = description; self.category = category; self.type = type; self.tag = tag
        self.recurringId = recurringId; self.createdAt = createdAt
        self.paidBy = paidBy; self.splitId = splitId
    }

    init(id: String, payload p: TransactionPayload) {
        self.init(id: id, date: p.date, month: p.month, year: p.year, amount: p.amount, description: p.description,
                  category: p.category, type: p.type, tag: p.tag, recurringId: p.recurringId,
                  createdAt: p.createdAt.map(Double.init),
                  paidBy: p.paidBy.flatMap { $0.isEmpty ? nil : $0 }, splitId: p.splitId.flatMap { $0.isEmpty ? nil : $0 })
    }
}

/// Body for create/update; the API takes the transaction without its id.
struct TransactionPayload: Codable, Hashable {
    var date: String
    var month: String
    var year: String
    var amount: Double
    var description: String
    var category: String
    var type: TransactionType
    var tag: String?
    var recurringId: String?
    /// Unix ms. A whole number: the column is `bigint`, and a fractional value
    /// makes Postgres reject the insert (500).
    var createdAt: Int64?
    /// A member's uid, or "" for shared. nil is left out of the body, and the
    /// server then assumes the caller (create) or keeps what it has (update).
    var paidBy: String? = nil
    var splitId: String? = nil

    init(date: Date, amount: Double, description: String, category: String,
         type: TransactionType, tag: String?, recurringId: String? = nil, createdAt: Double? = nil,
         paidBy: String? = nil, splitId: String? = nil) {
        self.date = DateFormatting.iso(date)
        self.month = DateFormatting.monthName(of: date)
        self.year = String(Calendar.current.component(.year, from: date))
        self.amount = (amount * 100).rounded() / 100
        self.description = description
        self.category = category
        self.type = type
        self.tag = tag
        self.recurringId = recurringId
        self.createdAt = createdAt.map { Int64($0.rounded()) }
        self.paidBy = paidBy
        self.splitId = splitId
    }

    init(_ t: Transaction) {
        date = t.date; month = t.month; year = t.year; amount = t.amount; description = t.description
        category = t.category; type = t.type; tag = t.tag; recurringId = t.recurringId
        createdAt = t.createdAt.map { Int64($0.rounded()) }
        // Spelled out, so putting a shared row back does not name a payer.
        paidBy = t.paidBy ?? ""
        splitId = t.splitId
    }
}

struct Category: Codable, Identifiable, Hashable {
    var id: String
    var name: String
    var type: TransactionType
    var color: String?
    var description: String?
    var excludeFromBudget: Bool?
}

struct Tag: Codable, Identifiable, Hashable {
    var id: String
    var name: String
    var color: String?
    var description: String?
}

struct RecurringPayload: Codable, Hashable {
    var description: String
    var amount: Double
    var category: String
    var type: TransactionType
    var tag: String?
    var dayOfMonth: Int
    var active: Bool
    var lastPeriod: String   // YYYY-MM
    var createdAt: Int64
    /// Same rule as `TransactionPayload.paidBy`.
    var paidBy: String? = nil
}

struct Recurring: Codable, Identifiable {
    var id: String
    var description: String
    var amount: Double
    var category: String
    var type: TransactionType
    var tag: String?
    var dayOfMonth: Int
    var active: Bool
    var lastPeriod: String
    var createdAt: Int64?
    /// Who pays it; nil means shared. Left out of an update, the server keeps it.
    var paidBy: String? = nil
}

struct HouseholdMember: Codable, Identifiable, Hashable {
    let uid: String
    /// First name.
    let name: String
    var photoURL: String?

    var id: String { uid }
}

/// `GET /api/household`: who shares the ledger, and the optional settle-up.
struct Household: Codable, Hashable {
    struct Transfer: Codable, Hashable { let from: String; let to: String; let amount: Double }

    var members: [HouseholdMember]
    var settleUp: Bool
    /// Unix ms the count started from.
    var settledAt: Double?
    var paid: [String: Double]
    var transfers: [Transfer]
}

/// Groceries and to-dos: the same shape (`backend/src/routes/checklists.ts`).
enum ChecklistKind: String, Codable, CaseIterable, Identifiable {
    case groceries
    case todo

    var id: String { rawValue }
    var title: String { self == .groceries ? "Groceries" : "To-do" }
    var placeholder: String { self == .groceries ? "Search or add an item…" : "Search or add a task…" }
}

struct ChecklistItem: Codable, Identifiable, Hashable {
    var id: String
    var label: String
    var checked: Bool
    var category: String?
    var note: String?
    /// Versioned path on the server, or `local-…` while the upload is queued.
    var photoURL: String?

    var isLocal: Bool { id.hasPrefix(Transaction.localPrefix) }
}

/// Matching for the lists' search field (`src/features/lists/search.ts` on the web).
enum ChecklistSearch {
    /// Case, accents and extra spaces don't count: "  CAFFE" finds "Caffè".
    static func normalize(_ text: String) -> String {
        text.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: nil)
            .split(whereSeparator: \.isWhitespace).joined(separator: " ")
    }

    /// A to Z: case and accents don't count, and "Pile 2" comes before "Pile 10".
    static func alphabetical(_ items: [ChecklistItem]) -> [ChecklistItem] {
        func compare(_ a: ChecklistItem, _ b: ChecklistItem) -> ComparisonResult {
            a.label.trimmingCharacters(in: .whitespaces).compare(
                b.label.trimmingCharacters(in: .whitespaces),
                options: [.caseInsensitive, .diacriticInsensitive, .numeric], locale: Locale(identifier: "it"))
        }
        return items.sorted {
            let order = compare($0, $1)
            return order == .orderedSame ? $0.id < $1.id : order == .orderedAscending
        }
    }

    /// Items whose label contains the query, like SQL's `LIKE '%query%'`.
    static func filter(_ items: [ChecklistItem], _ query: String) -> [ChecklistItem] {
        let needle = normalize(query)
        return needle.isEmpty ? items : items.filter { normalize($0.label).contains(needle) }
    }

    /// The item already carrying this name, one still to buy first.
    static func same(_ items: [ChecklistItem], as label: String) -> ChecklistItem? {
        let name = normalize(label)
        let same = items.filter { normalize($0.label) == name }
        return same.first { !$0.checked } ?? same.first
    }
}

struct ChecklistPayload: Codable, Hashable {
    var label: String
    var checked: Bool
    var category: String?
    /// Sent only when it changed here (empty clears it), so ticking an item
    /// never overwrites a note just written on another device.
    var note: String?
}

/// Monthly limits, shared by the household through `settings/budgets`.
/// Keys are category ids, plus `total` for the whole month.
struct Budgets: Codable, Hashable {
    static let totalKey = "total"
    var limits: [String: Double] = [:]
}

struct CategoryUsage: Codable {
    var counts: [String: Int]
    var lastRefreshed: String?
}

/// A calendar month the app can show; `year`/`month` match the API's strings.
struct MonthKey: Hashable, Comparable, Identifiable {
    let year: Int
    let month: Int   // 1…12

    var id: String { "\(year)-\(month)" }
    static var current: MonthKey {
        let c = Calendar.current.dateComponents([.year, .month], from: .now)
        return MonthKey(year: c.year!, month: c.month!)
    }

    init(year: Int, month: Int) { self.year = year; self.month = month }
    init(date: Date) {
        let c = Calendar.current.dateComponents([.year, .month], from: date)
        self.init(year: c.year!, month: c.month!)
    }

    var name: String { DateFormatting.months[month - 1] }
    var short: String { String(name.prefix(3)) }
    var yearString: String { String(year) }
    var title: String { "\(name) \(year)" }
    var isCurrent: Bool { self == .current }

    var previous: MonthKey { month == 1 ? MonthKey(year: year - 1, month: 12) : MonthKey(year: year, month: month - 1) }
    var next: MonthKey { month == 12 ? MonthKey(year: year + 1, month: 1) : MonthKey(year: year, month: month + 1) }

    var firstDay: Date { Calendar.current.date(from: DateComponents(year: year, month: month, day: 1))! }

    static func < (a: MonthKey, b: MonthKey) -> Bool { (a.year, a.month) < (b.year, b.month) }
}

enum DateFormatting {
    static let months = ["January", "February", "March", "April", "May", "June", "July",
                         "August", "September", "October", "November", "December"]
    static let monthIndex = Dictionary(uniqueKeysWithValues: months.enumerated().map { ($1, $0) })

    private static let isoFormatter: DateFormatter = {
        let f = DateFormatter()
        f.calendar = Calendar(identifier: .gregorian)
        f.locale = Locale(identifier: "en_US_POSIX")
        f.timeZone = .current
        f.dateFormat = "yyyy-MM-dd"
        return f
    }()

    static func iso(_ date: Date) -> String { isoFormatter.string(from: date) }
    static func day(from iso: String) -> Date? { isoFormatter.date(from: String(iso.prefix(10))) }
    static func monthName(of date: Date) -> String { months[Calendar.current.component(.month, from: date) - 1] }

    static func period(_ date: Date) -> String {
        let c = Calendar.current.dateComponents([.year, .month], from: date)
        return String(format: "%04d-%02d", c.year!, c.month!)
    }

    /// "Today", "Yesterday", or "Mon 14 Dec".
    static func sectionTitle(_ date: Date) -> String {
        let cal = Calendar.current
        if cal.isDateInToday(date) { return "Today" }
        if cal.isDateInYesterday(date) { return "Yesterday" }
        return date.formatted(.dateTime.weekday(.abbreviated).day().month(.abbreviated))
    }
}

/// Names like "travel ✈️": the emoji becomes the avatar, the words the label.
extension Category {
    var emoji: String? { CategoryName.parse(name).emoji }
    var title: String { CategoryName.parse(name).title }
}

enum CategoryName {
    struct Parts { let emoji: String?; let title: String }
    nonisolated(unsafe) private static var cache: [String: Parts] = [:]

    static func parse(_ name: String) -> Parts {
        if let hit = cache[name] { return hit }
        var emoji = ""
        var text = ""
        for character in name {
            if character.isEmojiGlyph { emoji.append(character) } else { text.append(character) }
        }
        let words = text.split(whereSeparator: \.isWhitespace).joined(separator: " ")
        let title = words.isEmpty ? name : words.prefix(1).uppercased() + words.dropFirst()
        let parts = Parts(emoji: emoji.isEmpty ? nil : String(emoji.prefix(1)), title: title)
        cache[name] = parts
        return parts
    }
}

extension Character {
    var isEmojiGlyph: Bool {
        guard let first = unicodeScalars.first else { return false }
        return first.properties.isEmojiPresentation || (unicodeScalars.count > 1 && first.properties.isEmoji && first.value > 0x238C)
    }
}

