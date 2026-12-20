import Foundation

/// Turns what a Wallet "Transaction" automation hands to Shortcuts (amount as
/// text like "€12,50" or "12.50 USD", merchant name) into a transaction.
enum CardPayment {
    struct Amount: Equatable {
        let value: Double
        /// ISO code when the text names a currency other than euro.
        let foreignCurrency: String?
    }

    private static let symbols: [String: String] = [
        "€": "EUR", "$": "USD", "£": "GBP", "¥": "JPY", "₣": "CHF", "kr": "SEK", "zł": "PLN",
    ]

    /// Reads "€12,50", "12.50 €", "EUR 1.234,56", "$1,234.56", "-€4,20", "12".
    /// The last `,` or `.` followed by one or two digits is the decimal mark;
    /// any other separator groups thousands.
    static func parseAmount(_ text: String) -> Amount? {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        var currency: String?
        let upper = trimmed.uppercased()
        if let code = upper.range(of: "[A-Z]{3}", options: .regularExpression).map({ String(upper[$0]) }),
           Locale.commonISOCurrencyCodes.contains(code) {
            currency = code
        } else if let hit = symbols.first(where: { trimmed.localizedCaseInsensitiveContains($0.key) }) {
            currency = hit.value
        }

        let number = trimmed.filter { $0.isNumber || $0 == "," || $0 == "." }
        guard !number.isEmpty else { return nil }
        var digits = number
        if let mark = number.lastIndex(where: { $0 == "," || $0 == "." }) {
            let decimals = number[number.index(after: mark)...]
            let whole = number[..<mark].filter(\.isNumber)
            if (1...2).contains(decimals.count) {
                digits = "\(whole).\(decimals)"
            } else {
                digits = number.filter(\.isNumber)
            }
        }
        guard let value = Double(digits), value > 0 else { return nil }
        return Amount(value: (value * 100).rounded() / 100,
                      foreignCurrency: currency == "EUR" ? nil : currency)
    }

    /// "ESSELUNGA SPA  MILANO" → "Esselunga Spa Milano"; keeps mixed-case names as they are.
    static func cleanMerchant(_ text: String) -> String {
        let words = text.split(whereSeparator: \.isWhitespace).joined(separator: " ")
        guard words == words.uppercased(), words.contains(where: \.isLetter) else { return words }
        return words.lowercased().split(separator: " ").map { $0.prefix(1).uppercased() + $0.dropFirst() }.joined(separator: " ")
    }

    /// The category past expenses at this merchant used most, matching on the
    /// description (either containing the other), else nil.
    static func category(for merchant: String, in history: [Transaction]) -> String? {
        let needle = merchant.lowercased().trimmingCharacters(in: .whitespaces)
        guard needle.count >= 3 else { return nil }
        var counts: [String: Int] = [:]
        for t in history where t.type == .expense {
            let description = t.description.lowercased().trimmingCharacters(in: .whitespaces)
            guard description.count >= 3, description.contains(needle) || needle.contains(description) else { continue }
            counts[t.category, default: 0] += 1
        }
        return counts.max { $0.value == $1.value ? $0.key > $1.key : $0.value < $1.value }?.key
    }
}
