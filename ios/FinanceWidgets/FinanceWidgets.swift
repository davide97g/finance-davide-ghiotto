import SwiftUI
import WidgetKit

/// Reads the app's snapshot from the App Group; the app reloads timelines
/// whenever it writes one, and the timeline also rolls at midnight.
struct LedgerEntry: TimelineEntry {
    struct Slice: Identifiable {
        let id: String
        let category: Category?
        let total: Double
        var color: Color { Color.named(category?.color) ?? Theme.ink2 }
    }

    let date: Date
    let month: MonthKey
    let income: Double
    let expenses: Double
    let top: [Slice]
    let budget: Double?
    let signedIn: Bool
    let pending: Int

    var net: Double { income - expenses }

    static let sample = LedgerEntry(
        date: .now, month: .current, income: 4950, expenses: 1809.7,
        top: [Slice(id: "a", category: Category(id: "a", name: "house 🏠", type: .expense, color: "#1d39c4"), total: 950),
              Slice(id: "b", category: Category(id: "b", name: "groceries 🛒", type: .expense, color: "#3f8600"), total: 274.3),
              Slice(id: "c", category: Category(id: "c", name: "restaurants 🍣", type: .expense, color: "#d4380d"), total: 213.15)],
        budget: 2200, signedIn: true, pending: 0)

    static func load(at date: Date = .now) -> LedgerEntry {
        guard let snapshot = SnapshotStore.load(), snapshot.user != nil else {
            return LedgerEntry(date: date, month: .current, income: 0, expenses: 0, top: [], budget: nil, signedIn: false, pending: 0)
        }
        let month = MonthKey(date: date)
        let categories = Dictionary(snapshot.categories.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        var income = 0.0, expenses = 0.0
        var byCategory: [String: Double] = [:]
        for t in snapshot.byYear[month.year] ?? [] where t.month == month.name {
            if categories[t.category]?.excludeFromBudget ?? false { continue }
            if t.type == .earning { income += t.amount } else {
                expenses += t.amount
                byCategory[t.category, default: 0] += t.amount
            }
        }
        let top = byCategory.sorted { $0.value > $1.value }.prefix(3)
            .map { Slice(id: $0.key, category: categories[$0.key], total: $0.value) }
        return LedgerEntry(date: date, month: month, income: income, expenses: expenses, top: Array(top),
                           budget: snapshot.budgets?.limits[Budgets.totalKey], signedIn: true,
                           pending: snapshot.outbox.count)
    }
}

struct LedgerProvider: TimelineProvider {
    func placeholder(in context: Context) -> LedgerEntry { .sample }

    func getSnapshot(in context: Context, completion: @escaping (LedgerEntry) -> Void) {
        completion(context.isPreview ? .sample : .load())
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<LedgerEntry>) -> Void) {
        let midnight = Calendar.current.startOfDay(for: .now.addingTimeInterval(86_400))
        completion(Timeline(entries: [.load()], policy: .after(min(midnight, .now.addingTimeInterval(3600)))))
    }
}

// MARK: Views

struct BalanceWidgetView: View {
    @Environment(\.widgetFamily) private var family
    let entry: LedgerEntry

    var body: some View {
        Group {
            if !entry.signedIn {
                VStack(alignment: .leading, spacing: 6) {
                    Image(systemName: "lock.fill").foregroundStyle(Theme.ink3)
                    Text("Open Finance to sign in").font(.system(size: 14, weight: .semibold))
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
            } else {
                switch family {
                case .systemMedium: medium
                case .accessoryRectangular: rectangular
                case .accessoryCircular: circular
                case .accessoryInline: Text("\(Money.compact(entry.net)) · \(entry.month.name)")
                default: small
                }
            }
        }
        .widgetURL(URL(string: "finance://home"))
    }

    private var small: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .top) {
                Text(entry.month.name).font(.system(size: 13, weight: .semibold)).foregroundStyle(Theme.ink2)
                Spacer()
                addButton(size: 30)
            }
            Spacer(minLength: 4)
            Text("Balance").font(.system(size: 12, weight: .medium)).foregroundStyle(Theme.ink3)
            Text(Money.compact(entry.net))
                .font(.system(size: 28, weight: .semibold).monospacedDigit())
                .foregroundStyle(entry.net >= 0 ? Theme.ink : Theme.expense)
                .minimumScaleFactor(0.5)
                .lineLimit(1)
            Spacer(minLength: 6)
            flowLine
        }
    }

    private var flowLine: some View {
        VStack(alignment: .leading, spacing: 4) {
            if let budget = entry.budget, budget > 0 {
                let ratio = entry.expenses / budget
                GeometryReader { geo in
                    Capsule().fill(Theme.well).overlay(alignment: .leading) {
                        Capsule().fill(ratio >= 1 ? Theme.expense : ratio >= 0.8 ? Color(hex: "#E8A33A") : Theme.lime)
                            .frame(width: max(4, geo.size.width * min(ratio, 1)))
                    }
                }
                .frame(height: 6)
            }
            HStack(spacing: 8) {
                Label(Money.compact(entry.income), systemImage: "arrow.down.left").foregroundStyle(Theme.income)
                Label(Money.compact(entry.expenses), systemImage: "arrow.up.right").foregroundStyle(Theme.expense)
            }
            .labelStyle(.titleAndIcon)
            .font(.system(size: 11, weight: .semibold))
            .lineLimit(1)
            .minimumScaleFactor(0.7)
        }
    }

    private var medium: some View {
        HStack(spacing: 16) {
            small
            VStack(alignment: .leading, spacing: 8) {
                Text("Top spending").font(.system(size: 12, weight: .semibold)).foregroundStyle(Theme.ink3)
                if entry.top.isEmpty {
                    Text("Nothing yet this month").font(.system(size: 13)).foregroundStyle(Theme.ink2)
                }
                ForEach(entry.top) { slice in
                    HStack(spacing: 8) {
                        ZStack {
                            Circle().fill(slice.color.opacity(0.15))
                            if let emoji = slice.category?.emoji { Text(emoji).font(.system(size: 13)) }
                            else { Circle().fill(slice.color).frame(width: 8, height: 8) }
                        }
                        .frame(width: 26, height: 26)
                        Text(slice.category?.title ?? "Other").font(.system(size: 13, weight: .medium)).lineLimit(1)
                        Spacer(minLength: 4)
                        Text(Money.compact(slice.total)).font(.system(size: 13, weight: .semibold).monospacedDigit())
                    }
                    .foregroundStyle(Theme.ink)
                }
                Spacer(minLength: 0)
            }
            .frame(maxWidth: .infinity)
        }
    }

    private var rectangular: some View {
        VStack(alignment: .leading, spacing: 1) {
            Text("Finance · \(entry.month.short)").font(.system(size: 12, weight: .semibold)).widgetAccentable()
            Text(Money.compact(entry.net)).font(.system(size: 20, weight: .bold).monospacedDigit())
            Text("Spent \(Money.compact(entry.expenses))\(entry.budget.map { " of \(Money.compact($0))" } ?? "")")
                .font(.system(size: 12)).lineLimit(1)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var circular: some View {
        let limit = entry.budget ?? entry.income
        return Gauge(value: limit > 0 ? min(entry.expenses / limit, 1) : 0) {
            Image(systemName: "eurosign")
        } currentValueLabel: {
            Text(limit > 0 ? "\(Int((entry.expenses / limit * 100).rounded()))" : "–")
        }
        .gaugeStyle(.accessoryCircularCapacity)
        .widgetAccentable()
    }

    private func addButton(size: CGFloat) -> some View {
        Link(destination: URL(string: "finance://add")!) {
            Image(systemName: "plus")
                .font(.system(size: size * 0.45, weight: .bold))
                .foregroundStyle(Theme.onLime)
                .frame(width: size, height: size)
                .background(Theme.lime, in: Circle())
        }
    }
}

struct BalanceWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "Balance", provider: LedgerProvider()) { entry in
            BalanceWidgetView(entry: entry)
                .containerBackground(Theme.surface, for: .widget)
        }
        .configurationDisplayName("Month balance")
        .description("This month's balance, spending and where it went.")
        .supportedFamilies([.systemSmall, .systemMedium, .accessoryRectangular, .accessoryCircular, .accessoryInline])
    }
}

@main
struct FinanceWidgetBundle: WidgetBundle {
    var body: some Widget {
        BalanceWidget()
    }
}

#Preview(as: .systemMedium) {
    BalanceWidget()
} timeline: {
    LedgerEntry.sample
}
