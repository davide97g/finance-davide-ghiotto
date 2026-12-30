#if DEBUG
import Foundation

/// Sample ledger for the simulator: launch with `-demo` to skip sign-in and
/// the network. Compiled out of release builds.
extension AppStore {
    static var isDemo: Bool { ProcessInfo.processInfo.arguments.contains("-demo") }

    static let demoRecurring: [Recurring] = [
        Recurring(id: "r1", description: "Affitto", amount: 950, category: "c3", type: .expense,
                  dayOfMonth: 1, active: true, lastPeriod: DateFormatting.period(.now)),
        Recurring(id: "r2", description: "Stipendio", amount: 2850, category: "e1", type: .earning,
                  dayOfMonth: 10, active: true, lastPeriod: DateFormatting.period(.now)),
        Recurring(id: "r3", description: "Netflix", amount: 13.99, category: "c8", type: .expense,
                  dayOfMonth: 5, active: true, lastPeriod: DateFormatting.period(.now), paidBy: "demo"),
        Recurring(id: "r4", description: "Palestra", amount: 49, category: "c6", type: .expense,
                  dayOfMonth: 15, active: false, lastPeriod: "2026-03"),
    ]

    func loadDemo() {
        user = AppUser(uid: "demo", email: "davide@example.com", displayName: "Davide Ghiotto", photoURL: ProfilePhoto.demoSample(), isAdmin: true)
        categories = [
            Category(id: "c1", name: "groceries 🛒", type: .expense, color: "#3f8600"),
            Category(id: "c2", name: "restaurants 🍣", type: .expense, color: "#d4380d"),
            Category(id: "c3", name: "house 🏠", type: .expense, color: "#1d39c4"),
            Category(id: "c4", name: "car 🚗", type: .expense, color: "#531dab"),
            Category(id: "c5", name: "fun 🎉", type: .expense, color: "#c41d7f"),
            Category(id: "c6", name: "health 💊", type: .expense, color: "#08979c"),
            Category(id: "c7", name: "bills ⚡️", type: .expense, color: "#d48806"),
            Category(id: "c8", name: "subscriptions 📺", type: .expense, color: "#595959"),
            Category(id: "e1", name: "salary 💼", type: .earning, color: "#389e0d"),
            Category(id: "e2", name: "refunds ↩️", type: .earning, color: "#0958d9"),
        ]
        tags = [Tag(id: "t1", name: "Vacanze"), Tag(id: "t2", name: "Regali")]
        BankStore.shared.loadDemo(categories: categories)
        usage = ["c1": 40, "c2": 22, "c5": 12, "c4": 10, "c3": 6, "e1": 12]

        var rng = SeededGenerator(seed: 7)
        let samples: [(String, String, ClosedRange<Double>)] = [
            ("c1", "Esselunga", 25...95), ("c1", "Mercato", 10...30), ("c2", "Sushi", 30...70),
            ("c2", "Pizzeria", 20...45), ("c5", "Cinema", 12...24), ("c4", "Benzina", 50...80),
            ("c6", "Farmacia", 8...35), ("c8", "Netflix", 13...13), ("c5", "Concerto", 40...90),
        ]
        var rows: [Int: [Transaction]] = [:]
        var month = MonthKey.current
        for back in 0..<14 {
            let lastDay = back == 0 ? Calendar.current.component(.day, from: .now)
                : (Calendar.current.range(of: .day, in: .month, for: month.firstDay)?.count ?? 28)
            func add(_ day: Int, _ cat: String, _ text: String, _ amount: Double, _ type: TransactionType, tag: String? = nil, recurring: Bool = false,
                     paidBy: String? = nil, split: String? = nil) {
                guard day <= lastDay else { return }
                let date = Calendar.current.date(from: DateComponents(year: month.year, month: month.month, day: day))!
                let t = Transaction(id: UUID().uuidString, date: DateFormatting.iso(date), month: month.name, year: month.yearString,
                                    amount: (amount * 100).rounded() / 100, description: text, category: cat, type: type,
                                    tag: tag, recurringId: recurring ? "r1" : nil, createdAt: Double(day * 1000 + Int.random(in: 0...999, using: &rng)),
                                    paidBy: paidBy, splitId: split)
                rows[month.year, default: []].append(t)
            }
            add(1, "c3", "Affitto", 950, .expense, recurring: true)
            add(5, "c7", "Luce e gas", Double.random(in: 70...140, using: &rng), .expense)
            add(10, "e1", "Stipendio", 2850, .earning, recurring: true, paidBy: "demo")
            add(10, "e1", "Stipendio Giulia", 2100, .earning, recurring: true, paidBy: "demo2")
            // One receipt, two categories.
            add(lastDay, "c1", "Ipermercato", 58.40, .expense, paidBy: "demo2", split: "s\(back)")
            add(lastDay, "c6", "Ipermercato", 21.90, .expense, paidBy: "demo2", split: "s\(back)")
            if back % 3 == 1 { add(18, "e2", "Rimborso spese", Double.random(in: 60...240, using: &rng), .earning) }
            for _ in 0..<(18 + Int.random(in: 0...8, using: &rng)) {
                let s = samples.randomElement(using: &rng)!
                let day = Int.random(in: 1...28, using: &rng), amount = Double.random(in: s.2, using: &rng)
                let tag = Int.random(in: 0...9, using: &rng) == 0 ? "t1" : nil
                // Payers from the day, so the amounts stay the ones they were.
                add(day, s.0, s.1, amount, .expense, tag: tag, paidBy: day % 5 == 0 ? nil : day % 2 == 0 ? "demo2" : "demo")
            }
            month = month.previous
        }
        let items = ["Milk", "Eggs", "Basil", "Parmigiano", "Coffee beans", "Lemons"]
        byYearForDemo(rows.mapValues { $0.sorted(by: Self.newestFirst) },
                      groceries: items.enumerated().map { ChecklistItem(id: "g\($0)", label: $1, checked: $0 >= 4, note: $0 == 0 ? "Lactose-free, 2 bottles" : nil,
                                                                              photoURL: $0 == 0 ? ProfilePhoto.demoSample() : nil) },
                      todos: [ChecklistItem(id: "t1", label: "Pay condo fees", checked: false),
                              ChecklistItem(id: "t2", label: "Book car service", checked: false)],
                      budgets: Budgets(limits: ["total": 2200, "c1": 320, "c2": 180, "c5": 150, "c4": 140]),
                      household: Household(members: [HouseholdMember(uid: "demo", name: "Davide", photoURL: nil),
                                                     HouseholdMember(uid: "demo2", name: "Giulia", photoURL: nil)],
                                           settleUp: UserDefaults.standard.bool(forKey: "settleUp"), settledAt: nil,
                                           paid: ["demo": 412.50, "demo2": 372.50],
                                           transfers: [.init(from: "demo2", to: "demo", amount: 20)]))
        phase = .signedIn
    }
}

struct SeededGenerator: RandomNumberGenerator {
    private var state: UInt64
    init(seed: UInt64) { state = seed &* 0x9E3779B97F4A7C15 }
    mutating func next() -> UInt64 {
        state &+= 0x9E3779B97F4A7C15
        var z = state
        z = (z ^ (z >> 30)) &* 0xBF58476D1CE4E5B9
        z = (z ^ (z >> 27)) &* 0x94D049BB133111EB
        return z ^ (z >> 31)
    }
}
#endif
