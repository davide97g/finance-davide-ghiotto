import XCTest
@testable import Finance

/// The CSV export: RFC 4180 quoting, signed dot-decimal amounts, BOM.
final class CSVTests: XCTestCase {
    private func tx(_ id: String, _ date: String, _ amount: Double, _ description: String,
                    type: TransactionType = .expense, category: String = "food", tag: String? = nil,
                    recurring: String? = nil, createdAt: Double? = nil) -> Transaction {
        Transaction(id: id, date: date, month: "December", year: "2026", amount: amount, description: description,
                    category: category, type: type, tag: tag, recurringId: recurring, createdAt: createdAt)
    }

    private func csv(_ rows: [Transaction]) -> String {
        CSVExport.build(rows,
                        categoryName: { ["food": "food 🍔", "salary": "salary, net 💶"][$0] },
                        tagName: { ["t1": "Trip \"Rome\""][$0] })
    }

    private func lines(_ text: String) -> [String] {
        text.dropFirst().components(separatedBy: "\r\n").filter { !$0.isEmpty }
    }

    func testStartsWithBOMAndHeader() {
        let text = csv([])
        XCTAssertTrue(text.hasPrefix("\u{FEFF}date,description,category,type,amount,tag,recurring\r\n"))
        XCTAssertEqual(lines(text).count, 1)
    }

    func testSignsAndDotDecimals() {
        let out = lines(csv([
            tx("a", "2026-12-01", 12.5, "Lunch"),
            tx("b", "2026-12-02", 1234.567, "Pay", type: .earning, category: "salary"),
        ]))
        XCTAssertEqual(out[1], "2026-12-01,Lunch,Food,expense,-12.50,,no")
        XCTAssertEqual(out[2], "2026-12-02,Pay,\"Salary, net\",income,1234.57,,no")
    }

    func testQuotesCommasQuotesAndNewlines() {
        let text = csv([tx("a", "2026-12-03", 3, "Bread, milk\nand \"eggs\"", tag: "t1", recurring: "r1")])
        XCTAssertTrue(text.hasSuffix("2026-12-03,\"Bread, milk\nand \"\"eggs\"\"\",Food,expense,-3.00,\"Trip \"\"Rome\"\"\",yes\r\n"))
    }

    func testFormulaLikeTextIsNeutralized() {
        let out = lines(csv([tx("a", "2026-12-04", 1, "=HYPERLINK(\"x\")")]))
        XCTAssertEqual(out[1], "2026-12-04,\"'=HYPERLINK(\"\"x\"\")\",Food,expense,-1.00,,no")
    }

    func testOldestFirstAndUnknownCategoryIsBlank() {
        let out = lines(csv([
            tx("late", "2026-12-09", 1, "Late"),
            tx("b", "2026-12-01", 1, "Second", createdAt: 2),
            tx("a", "2026-12-01", 1, "First", category: "gone", createdAt: 1),
        ]))
        XCTAssertEqual(out.dropFirst().map { $0.split(separator: ",", omittingEmptySubsequences: false)[1] },
                       ["First", "Second", "Late"])
        XCTAssertEqual(out[1], "2026-12-01,First,,expense,-1.00,,no")
    }

    func testFileNames() {
        XCTAssertEqual(CSVExport.fileName(month: MonthKey(year: 2026, month: 3)), "finance-2026-03.csv")
        XCTAssertEqual(CSVExport.fileName(year: 2026), "finance-2026.csv")
    }

    func testAmountIgnoresLocaleAndRoundsHalfCents() {
        XCTAssertEqual(CSVExport.amount(-0.004), "0.00")
        XCTAssertEqual(CSVExport.amount(1_000_000), "1000000.00")
        XCTAssertEqual(CSVExport.amount(0.1 + 0.2), "0.30")
    }
}
