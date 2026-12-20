import SwiftUI

struct HomeView: View {
    @Environment(AppStore.self) private var store
    @Environment(Router.self) private var router

    var body: some View {
        let month = router.month
        let summary = store.summary(month)
        let previous = store.summary(month.previous)
        let transactions = store.transactions(in: month)

        ScrollViewReader { proxy in
            ScrollView {
                VStack(spacing: 22) {
                    header
                    // One column on iPhone, two side by side on iPad.
                    AdaptiveColumns(spacing: 22) {
                        hero(summary: summary, previous: previous, month: month)
                        flows(summary)
                        WrappedHomeCard()
                        BankCard()
                        NetWorthCard().id("networth")
                        BudgetsCard(month: month)
                    } trailing: {
                        spending(month: month, total: summary.expenses).id("spending")
                        recent(transactions).id("recent")
                    }
                }
                .padding(.horizontal, Theme.pad)
                .padding(.bottom, 24)
            }
            #if DEBUG
            .onAppear {
                // Simulator screenshots: `-homeAnchor networth|spending|recent`.
                if let anchor = UserDefaults.standard.string(forKey: "homeAnchor") { proxy.scrollTo(anchor, anchor: .top) }
            }
            #endif
        }
        .scrollIndicators(.hidden)
        .refreshable { await store.refresh() }
        .modifier(NetWorthHost())
        .background(Theme.canvas)
    }

    // MARK: Header

    private var header: some View {
        HStack(spacing: 12) {
            Button { Haptics.tap(); router.showProfile = true } label: {
                Text(store.user?.initials ?? "·")
                    .font(.app(16, .bold))
                    .foregroundStyle(Theme.onLime)
                    .frame(width: 46, height: 46)
                    .background(Theme.lime, in: Circle())
            }
            .accessibilityLabel("Profile")
            VStack(alignment: .leading, spacing: 1) {
                Text(greeting).font(.app(13, .medium)).foregroundStyle(Theme.ink2)
                Text(store.user?.firstName ?? "Welcome").font(.app(19, .semibold)).foregroundStyle(Theme.ink)
            }
            Spacer()
            SyncBadge()
            Button { router.open(.activity) } label: { RoundIcon(symbol: "magnifyingglass") }
                .accessibilityLabel("Search")
        }
        .padding(.top, 8)
    }

    private var greeting: String {
        switch Calendar.current.component(.hour, from: .now) {
        case 5..<12: return "Good morning"
        case 12..<18: return "Good afternoon"
        default: return "Good evening"
        }
    }

    // MARK: Hero

    private func hero(summary: MonthSummary, previous: MonthSummary, month: MonthKey) -> some View {
        VStack(spacing: 0) {
            MonthSwitcher(dark: true)
            Text("Balance this month")
                .font(.app(14, .medium))
                .foregroundStyle(Theme.ink2)
                .padding(.top, 20)
            AmountView(value: summary.net, size: 46)
                .padding(.top, 6)
                .animation(.snappy, value: summary.net)
            comparison(summary: summary, previous: previous, month: month)
                .padding(.top, 12)

            HStack(spacing: 10) {
                action("Expense", "arrow.up.right", primary: true) { router.composer = Composer(type: .expense) }
                action("Income", "arrow.down.left") { router.composer = Composer(type: .earning) }
                action("Stats", "chart.bar") { router.open(.stats) }
                action("Search", "magnifyingglass") { router.open(.activity) }
            }
            .padding(.top, 24)
        }
        .frame(maxWidth: .infinity)
        .padding(.top, 16)
        .padding(.bottom, 20)
        .padding(.horizontal, 14)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 32, style: .continuous))
    }

    @ViewBuilder
    private func comparison(summary: MonthSummary, previous: MonthSummary, month: MonthKey) -> some View {
        let hasPrevious = previous.income > 0 || previous.expenses > 0
        let delta = previous.expenses - summary.expenses
        let text: String = {
            guard hasPrevious else { return month.isCurrent ? "First entries of the month" : "No data for \(month.previous.short)" }
            return delta >= 0
                ? "\(Money.compact(delta)) less spent than \(month.previous.name)"
                : "\(Money.compact(-delta)) more spent than \(month.previous.name)"
        }()
        let good = !hasPrevious || delta >= 0
        HStack(spacing: 6) {
            Image(systemName: good ? "arrow.down.right.circle.fill" : "arrow.up.right.circle.fill").font(.app(12, .bold))
            Text(text).lineLimit(1).minimumScaleFactor(0.85)
        }
        .font(.app(13, .medium))
        .foregroundStyle(good ? Theme.violet : Theme.expense)
        .padding(.horizontal, 12)
        .frame(height: 30)
        .background(good ? Theme.violetSoft : Theme.expense.opacity(0.1), in: Capsule())
    }

    private func action(_ title: String, _ symbol: String, primary: Bool = false, run: @escaping () -> Void) -> some View {
        Button {
            Haptics.tap()
            run()
        } label: {
            VStack(spacing: 7) {
                Image(systemName: symbol)
                    .font(.app(18, .semibold))
                    .foregroundStyle(primary ? Theme.onLime : Theme.ink)
                    .frame(maxWidth: .infinity, minHeight: 48)
                    .background(primary ? Theme.lime : Theme.well, in: Capsule())
                Text(title).font(.app(13, .medium)).foregroundStyle(Theme.ink2)
            }
            .foregroundStyle(Theme.ink)
        }
        .buttonStyle(.pressable)
    }

    // MARK: Flows

    private func flows(_ summary: MonthSummary) -> some View {
        HStack(spacing: 12) {
            flowTile("Income", summary.income, symbol: "arrow.down.left", tint: Theme.income,
                     note: summary.savingRate.map { "\(Money.percent(max($0, 0))) saved" } ?? "—")
            flowTile("Expenses", summary.expenses, symbol: "arrow.up.right", tint: Theme.expense,
                     note: summary.income > 0 ? "\(Money.percent(summary.expenses / summary.income)) of income" : "—")
        }
    }

    private func flowTile(_ title: String, _ value: Double, symbol: String, tint: Color, note: String) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Image(systemName: symbol)
                    .font(.app(13, .bold))
                    .foregroundStyle(tint)
                    .frame(width: 32, height: 32)
                    .background(tint.opacity(0.12), in: Circle())
                Spacer()
                Text(note).font(.app(12, .medium)).foregroundStyle(Theme.ink3).lineLimit(1)
            }
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.app(13, .medium)).foregroundStyle(Theme.ink2)
                Text(Money.format(value))
                    .font(.display(21, .semibold))
                    .foregroundStyle(Theme.ink)
                    .lineLimit(1)
                    .minimumScaleFactor(0.6)
                    .contentTransition(.numericText(value: value))
            }
        }
        .card(padding: 16)
    }

    // MARK: Where it went

    private struct CategoryTotal: Identifiable {
        let id: String
        let total: Double
        let count: Int
        let previous: Double
    }

    private func totals(_ month: MonthKey) -> [String: (total: Double, count: Int)] {
        var result: [String: (total: Double, count: Int)] = [:]
        for t in store.transactions(in: month) where t.type == .expense && store.counts(toward: t) {
            result[t.category, default: (0, 0)].total += t.amount
            result[t.category, default: (0, 0)].count += 1
        }
        return result
    }

    /// One dense card: a stacked bar of the month's spending, then the top
    /// categories with how they move against last month.
    @ViewBuilder
    private func spending(month: MonthKey, total: Double) -> some View {
        let current = totals(month)
        let previous = totals(month.previous)
        let ranked = current
            .map { CategoryTotal(id: $0.key, total: $0.value.total, count: $0.value.count, previous: previous[$0.key]?.total ?? 0) }
            .sorted { $0.total > $1.total }
        if !ranked.isEmpty {
            let top = Array(ranked.prefix(5))
            let rest = ranked.dropFirst(5).reduce(0) { $0 + $1.total }
            VStack(alignment: .leading, spacing: 16) {
                HStack(alignment: .firstTextBaseline) {
                    VStack(alignment: .leading, spacing: 3) {
                        Text("Where it went").font(.app(20, .semibold))
                        Text("\(ranked.count) categories · \(ranked.reduce(0) { $0 + $1.count }) expenses")
                            .font(.app(13, .medium)).foregroundStyle(Theme.ink2)
                    }
                    Spacer()
                    Button { router.open(.stats) } label: {
                        HStack(spacing: 2) {
                            Text("Stats")
                            Image(systemName: "chevron.right").font(.app(12, .semibold))
                        }
                        .font(.app(15, .medium))
                        .foregroundStyle(Theme.ink2)
                    }
                }

                StackedBar(segments: top.map { (store.color(of: $0.id), $0.total) } + (rest > 0 ? [(Theme.chip, rest)] : []))
                    .frame(height: 14)

                VStack(spacing: 2) {
                    ForEach(top) { entry in
                        Button {
                            Haptics.tap()
                            router.activityCategory = entry.id
                            router.activityType = .expense
                            router.open(.activity)
                        } label: {
                            categoryLine(entry, share: total > 0 ? entry.total / total : 0)
                        }
                        .buttonStyle(.pressable)
                    }
                }
            }
            .card(padding: 20)
        }
    }

    private func categoryLine(_ entry: CategoryTotal, share: Double) -> some View {
        let category = store.category(entry.id)
        return HStack(spacing: 12) {
            CategoryAvatar(category: category, size: 42)
            VStack(alignment: .leading, spacing: 2) {
                Text(category?.title ?? "Other")
                    .font(.app(15, .semibold)).foregroundStyle(Theme.ink).lineLimit(1)
                Text("\(Money.percent(share)) · \(entry.count) \(entry.count == 1 ? "expense" : "expenses")")
                    .font(.app(12, .medium)).foregroundStyle(Theme.ink2)
            }
            Spacer(minLength: 8)
            VStack(alignment: .trailing, spacing: 3) {
                Text(Money.format(entry.total)).font(.display(15, .semibold)).foregroundStyle(Theme.ink)
                TrendPill(current: entry.total, previous: entry.previous)
            }
        }
        .padding(.vertical, 6)
        .contentShape(Rectangle())
    }

    // MARK: Recent

    private func recent(_ transactions: [Transaction]) -> some View {
        VStack(spacing: 6) {
            SectionHeader(title: "Recent activity", action: "View all") { router.open(.activity) }
            VStack(spacing: 0) {
                if transactions.isEmpty {
                    switch store.yearState(router.month.year) {
                    case .loaded:
                        EmptyState(symbol: "tray", title: "Nothing yet", message: "Tap + to log the first transaction of \(router.month.name).")
                    case .loading:
                        ProgressView().frame(maxWidth: .infinity).padding(.vertical, 40)
                    case .unavailable:
                        EmptyState(symbol: "wifi.slash", title: "Not on this iPhone yet",
                                   message: "\(router.month.yearString) loads the next time you're online.")
                    }
                } else {
                    let rows = Array(transactions.prefix(7))
                    ForEach(Array(rows.enumerated()), id: \.element.id) { index, transaction in
                        if index == 0 || rows[index - 1].date != transaction.date {
                            DayHeader(date: transaction.day)
                        }
                        Button { router.composer = Composer(type: transaction.type, editing: transaction) } label: {
                            TransactionRow(transaction: transaction)
                        }
                        .buttonStyle(.pressable)
                    }
                }
            }
            .padding(.horizontal, 16)
            .padding(.bottom, 8)
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: Theme.radius, style: .continuous))
            .padding(.top, 8)
        }
    }
}

/// Spending more than last month is red, less is green.
struct TrendPill: View {
    let current: Double
    let previous: Double

    var body: some View {
        let (text, color): (String, Color) = {
            guard previous > 0 else { return ("New", Theme.violet) }
            let change = (current - previous) / previous
            if abs(change) < 0.01 { return ("Same", Theme.ink3) }
            let pct = min(abs(change), 9.99)
            return ("\(change > 0 ? "▲" : "▼") \(Money.percent(pct))", change > 0 ? Theme.expense : Theme.income)
        }()
        Text(text)
            .font(.app(11, .bold))
            .foregroundStyle(color)
            .padding(.horizontal, 7)
            .padding(.vertical, 2)
            .background(color.opacity(0.1), in: Capsule())
            .accessibilityLabel(previous > 0 ? "\(text) versus last month" : "New this month")
    }
}

struct StackedBar: View {
    let segments: [(color: Color, value: Double)]

    var body: some View {
        GeometryReader { geo in
            let total = segments.reduce(0) { $0 + $1.value }
            let gaps = CGFloat(max(segments.count - 1, 0)) * 3
            HStack(spacing: 3) {
                ForEach(Array(segments.enumerated()), id: \.offset) { _, segment in
                    RoundedRectangle(cornerRadius: 4, style: .continuous)
                        .fill(segment.color)
                        .frame(width: max(4, (geo.size.width - gaps) * (total > 0 ? segment.value / total : 0)))
                }
            }
        }
        .accessibilityHidden(true)
    }
}

/// Small status in the header: offline, syncing, waiting changes, expired session.
struct SyncBadge: View {
    @Environment(AppStore.self) private var store

    var body: some View {
        Group {
            if store.sessionExpired {
                badge("exclamationmark.triangle.fill", "Sign in", Theme.expense)
                    .onTapGesture { Task { await store.renewSession() } }
            } else if !store.isOnline {
                badge("wifi.slash", store.pendingCount > 0 ? "\(store.pendingCount)" : "Offline", Theme.ink2)
            } else if store.isSyncing || (store.pendingCount > 0) {
                HStack(spacing: 6) {
                    ProgressView().controlSize(.mini)
                    if store.pendingCount > 0 { Text("\(store.pendingCount)") }
                }
                .font(.app(12, .bold))
                .foregroundStyle(Theme.ink2)
                .padding(.horizontal, 10)
                .frame(height: 30)
                .background(Theme.surface, in: Capsule())
            }
        }
        .transition(.scale.combined(with: .opacity))
        .animation(.snappy, value: store.isOnline)
        .animation(.snappy, value: store.pendingCount)
    }

    private func badge(_ symbol: String, _ text: String, _ tint: Color) -> some View {
        HStack(spacing: 5) {
            Image(systemName: symbol)
            Text(text)
        }
        .font(.app(12, .bold))
        .foregroundStyle(tint)
        .padding(.horizontal, 10)
        .frame(height: 30)
        .background(Theme.surface, in: Capsule())
        .accessibilityElement(children: .combine)
    }
}
