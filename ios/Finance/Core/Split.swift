import Foundation

/// One payment across several categories. Amounts are compared in cents, so
/// "adds up" means to the cent.
struct SplitPart: Identifiable, Hashable {
    /// Category id.
    var id: String
    /// As typed ("12,50"). Ignored on the first part, which takes the rest.
    var text = ""
}

enum SplitMath {
    static func cents(_ value: Double) -> Int { Int((value * 100).rounded()) }

    /// Each part's amount in order: the first takes what the others leave.
    static func amounts(total: Double, others: [Double]) -> [Double] {
        let rest = cents(total) - others.reduce(0) { $0 + cents($1) }
        return ([rest] + others.map(cents)).map { Double($0) / 100 }
    }

    /// Two or more parts, all above zero, adding up to the total.
    static func isValid(total: Double, amounts: [Double]) -> Bool {
        amounts.count >= 2 && amounts.allSatisfy { cents($0) > 0 }
            && amounts.reduce(0) { $0 + cents($1) } == cents(total)
    }

    /// The payment as one payload per part, sharing `splitId`. Only the first
    /// keeps the recurring link; `createdAt` steps by a millisecond, so the
    /// parts keep their order and none is mistaken for another.
    static func payloads(of base: TransactionPayload, categories: [String], amounts: [Double],
                         splitId: String = newId()) -> [TransactionPayload] {
        zip(categories, amounts).enumerated().map { index, part in
            var payload = base
            payload.category = part.0
            payload.amount = Double(cents(part.1)) / 100
            payload.splitId = splitId
            if index > 0 {
                payload.recurringId = nil
                payload.createdAt = base.createdAt.map { $0 + Int64(index) }
            }
            return payload
        }
    }

    static func newId() -> String { UUID().uuidString.replacingOccurrences(of: "-", with: "").lowercased() }
}
