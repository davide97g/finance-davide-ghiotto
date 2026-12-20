import CoreTransferable
import Foundation
import UniformTypeIdentifiers

/// Transactions as a spreadsheet file. RFC 4180: comma separated, CRLF line
/// ends, fields quoted when they hold a comma, quote or line break. Amounts
/// are signed with a dot decimal (`-12.50`), which every spreadsheet parses
/// whatever its locale; the UTF-8 BOM makes Excel read accents and emoji
/// right. Same format as the web export (`src/services/export.ts`).
enum CSVExport {
    static let header = ["date", "description", "category", "type", "amount", "tag", "recurring"]
    static let bom = "\u{FEFF}"

    /// Oldest first, the order a spreadsheet reads best.
    static func build(_ transactions: [Transaction],
                      categoryName: (String) -> String?,
                      tagName: (String) -> String?) -> String {
        let sorted = transactions.sorted {
            $0.date != $1.date ? $0.date < $1.date : ($0.createdAt ?? 0) < ($1.createdAt ?? 0)
        }
        var lines = [header.joined(separator: ",")]
        for t in sorted {
            let fields = [
                String(t.date.prefix(10)),
                text(t.description),
                text(categoryName(t.category).map { CategoryName.parse($0).title } ?? ""),
                t.type == .expense ? "expense" : "income",
                amount(t.signedAmount),
                text(t.tag.flatMap(tagName) ?? ""),
                t.recurringId == nil ? "no" : "yes",
            ]
            lines.append(fields.map(quote).joined(separator: ","))
        }
        return bom + lines.joined(separator: "\r\n") + "\r\n"
    }

    /// `-12.5` → `-12.50`, never a thousands separator or a comma decimal.
    static func amount(_ value: Double) -> String {
        let cents = (value * 100).rounded() + 0   // + 0 turns -0 into 0
        return String(format: "%.2f", locale: Locale(identifier: "en_US_POSIX"), cents / 100)
    }

    /// Free text (descriptions come from banks too): a leading `= + - @` would
    /// run as a formula in Excel, so it gets an apostrophe (OWASP CSV injection).
    static func text(_ value: String) -> String {
        guard let first = value.first, "=+-@\t\r".contains(first) else { return value }
        return "'" + value
    }

    static func quote(_ field: String) -> String {
        guard field.contains(where: { $0 == "," || $0 == "\"" || $0 == "\n" || $0 == "\r" }) else { return field }
        return "\"" + field.replacingOccurrences(of: "\"", with: "\"\"") + "\""
    }

    static func fileName(month: MonthKey) -> String { String(format: "finance-%04d-%02d.csv", month.year, month.month) }
    static func fileName(year: Int) -> String { "finance-\(year).csv" }
}

/// A CSV for `ShareLink`. Built only when shared, so a long search result
/// costs nothing while it is on screen.
struct CSVFile: Transferable {
    let name: String
    let transactions: [Transaction]
    let categories: [String: String]
    let tags: [String: String]

    @MainActor
    init(name: String, transactions: [Transaction], store: AppStore) {
        self.name = name
        self.transactions = transactions
        var categories: [String: String] = [:]
        var tags: [String: String] = [:]
        for t in transactions {
            if categories[t.category] == nil, let c = store.category(t.category) { categories[t.category] = c.name }
            if let id = t.tag, tags[id] == nil, let tag = store.tag(id) { tags[id] = tag.name }
        }
        self.categories = categories
        self.tags = tags
    }

    var contents: String {
        CSVExport.build(transactions, categoryName: { categories[$0] }, tagName: { tags[$0] })
    }

    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(exportedContentType: .commaSeparatedText) { file in
            let url = FileManager.default.temporaryDirectory.appendingPathComponent(file.name)
            try Data(file.contents.utf8).write(to: url, options: .atomic)
            return SentTransferredFile(url)
        }
        .suggestedFileName { $0.name }
    }
}
