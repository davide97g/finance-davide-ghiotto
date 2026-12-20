import AppIntents
import Foundation

/// Siri and Shortcuts: "Add an expense in Finance", "What's my balance in
/// Finance". They run in the app's process and go through the same offline
/// outbox, so they work without a network too.

struct CategoryEntity: AppEntity {
    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Category"
    static let defaultQuery = CategoryQuery()

    let id: String
    let title: String
    let emoji: String?
    let isIncome: Bool

    var displayRepresentation: DisplayRepresentation {
        DisplayRepresentation(title: "\(emoji.map { "\($0) " } ?? "")\(title)",
                              subtitle: isIncome ? "Income" : "Expense")
    }

    init(_ category: Category) {
        id = category.id
        title = category.title
        emoji = category.emoji
        isIncome = category.type == .earning
    }
}

struct CategoryQuery: EntityStringQuery {
    @MainActor
    func entities(for identifiers: [String]) async throws -> [CategoryEntity] {
        AppStore.shared.prepareForIntent()
        return identifiers.compactMap { AppStore.shared.category($0) }.map(CategoryEntity.init)
    }

    @MainActor
    func entities(matching string: String) async throws -> [CategoryEntity] {
        AppStore.shared.prepareForIntent()
        let needle = string.lowercased()
        return AppStore.shared.categories
            .filter { $0.title.lowercased().contains(needle) }
            .map(CategoryEntity.init)
    }

    @MainActor
    func suggestedEntities() async throws -> [CategoryEntity] {
        AppStore.shared.prepareForIntent()
        let store = AppStore.shared
        return (store.categories(for: .expense) + store.categories(for: .earning)).map(CategoryEntity.init)
    }
}

enum IntentFailure: Error, CustomLocalizedStringResourceConvertible {
    case signedOut
    case badAmount
    case noCategory

    var localizedStringResource: LocalizedStringResource {
        switch self {
        case .signedOut: return "Open Finance and sign in first."
        case .badAmount: return "The amount must be more than zero."
        case .noCategory: return "Add an expense category in Finance first."
        }
    }
}

struct AddTransactionIntent: AppIntent {
    static let title: LocalizedStringResource = "Add Transaction"
    static let description = IntentDescription("Logs an expense or income in Finance. Works offline; it syncs later.")
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @Parameter(title: "Amount", description: "In euros", inclusiveRange: (0.01, 1_000_000))
    var amount: Double

    @Parameter(title: "Category")
    var category: CategoryEntity

    @Parameter(title: "Description")
    var note: String?

    static var parameterSummary: some ParameterSummary {
        Summary("Add €\(\.$amount) to \(\.$category)") {
            \.$note
        }
    }

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog {
        let store = AppStore.shared
        store.prepareForIntent()
        guard store.user != nil else { throw IntentFailure.signedOut }
        guard amount > 0 else { throw IntentFailure.badAmount }
        let type: TransactionType = (store.category(category.id)?.type) ?? (category.isIncome ? .earning : .expense)
        let payload = TransactionPayload(date: .now, amount: amount, description: note ?? "", category: category.id,
                                         type: type, tag: nil, createdAt: Date.now.timeIntervalSince1970 * 1000)
        let alert = store.save(payload, editing: nil, repeatMonthly: false)
        await store.persistNow()
        await store.flush()

        var line = "Added \(Money.format(amount)) to \(category.title)."
        if let alert { line += " \(alert.message)." }
        if store.pendingCount > 0 { line += " It syncs when you're online." }
        return .result(dialog: IntentDialog(stringLiteral: line))
    }
}

/// For a Shortcuts personal automation on Wallet ("When I tap any of my
/// cards"): pass the trigger's Amount and Merchant and every Apple Pay payment
/// is logged on its own. The category comes from past expenses at the same
/// merchant, else the one chosen in the automation, else the most used.
struct LogCardPaymentIntent: AppIntent {
    static let title: LocalizedStringResource = "Log Card Payment"
    static let description = IntentDescription(
        "Logs a card payment as an expense. Use it in a Wallet transaction automation with the Amount and Merchant it provides.")
    // Runs right after a payment, when the phone may already be locked again;
    // it can only add an expense, nothing is read back.
    static let authenticationPolicy: IntentAuthenticationPolicy = .alwaysAllowed
    static let openAppWhenRun = false

    @Parameter(title: "Amount", description: "The automation's Amount, e.g. €12,50")
    var amount: String

    @Parameter(title: "Merchant")
    var merchant: String?

    @Parameter(title: "Category if unknown",
               description: "Used when this merchant has no past expenses to learn from.")
    var fallback: CategoryEntity?

    static var parameterSummary: some ParameterSummary {
        Summary("Log \(\.$amount) at \(\.$merchant)") {
            \.$fallback
        }
    }

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog {
        let store = AppStore.shared
        store.prepareForIntent()
        guard store.user != nil else { throw IntentFailure.signedOut }
        guard let parsed = CardPayment.parseAmount(amount) else { throw IntentFailure.badAmount }

        let name = CardPayment.cleanMerchant(merchant ?? "")
        let mostUsed = store.categories(for: .expense).first?.id
        guard let category = CardPayment.category(for: name, in: store.allTransactions)
                ?? fallback?.id ?? mostUsed else { throw IntentFailure.noCategory }
        var description = name.isEmpty ? "Card payment" : name
        // Not converted: the bank movement brings the euro amount later.
        if let code = parsed.foreignCurrency { description += " (\(Keypad.text(for: parsed.value)) \(code))" }

        let payload = TransactionPayload(date: .now, amount: parsed.value, description: description, category: category,
                                         type: .expense, tag: nil, createdAt: Date.now.timeIntervalSince1970 * 1000)
        let alert = store.save(payload, editing: nil, repeatMonthly: false)
        await store.persistNow()
        await store.flush()

        let title = store.category(category)?.title ?? "Expenses"
        var line = "Logged \(Money.format(parsed.value)) at \(description) in \(title)."
        if let alert { line += " \(alert.message)." }
        return .result(dialog: IntentDialog(stringLiteral: line))
    }
}

struct MonthBalanceIntent: AppIntent {
    static let title: LocalizedStringResource = "Month Balance"
    static let description = IntentDescription("This month's balance, income and spending.")
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog & ReturnsValue<Double> {
        let store = AppStore.shared
        store.prepareForIntent()
        guard store.user != nil else { throw IntentFailure.signedOut }
        let month = MonthKey.current
        let summary = store.summary(month)
        var line = "\(month.name): balance \(Money.compact(summary.net)), in \(Money.compact(summary.income)), out \(Money.compact(summary.expenses))."
        if let limit = store.budgets.limits[Budgets.totalKey], limit > 0 {
            let left = limit - summary.expenses
            line += left >= 0 ? " \(Money.compact(left)) left in the budget." : " Over budget by \(Money.compact(-left))."
        }
        return .result(value: summary.net, dialog: IntentDialog(stringLiteral: line))
    }
}

struct FinanceShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(intent: AddTransactionIntent(),
                    phrases: ["Add an expense in \(.applicationName)",
                              "Log an expense in \(.applicationName)",
                              "Add to \(\.$category) in \(.applicationName)"],
                    shortTitle: "Add Expense",
                    systemImageName: "plus.circle.fill")
        AppShortcut(intent: LogCardPaymentIntent(),
                    phrases: ["Log a card payment in \(.applicationName)"],
                    shortTitle: "Log Card Payment",
                    systemImageName: "creditcard.fill")
        AppShortcut(intent: MonthBalanceIntent(),
                    phrases: ["What's my balance in \(.applicationName)",
                              "\(.applicationName) balance"],
                    shortTitle: "Month Balance",
                    systemImageName: "eurosign.circle.fill")
    }
}
