import SwiftUI

// MARK: Home card

/// Home, current month: what is safe to spend until the month ends.
struct ForecastCard: View {
    @State private var store = ForecastStore.shared

    var body: some View {
        if let forecast = store.forecast, forecast.isCurrent {
            Button { Haptics.tap(); store.isPresented = true } label: { content(forecast) }
                .buttonStyle(.pressable)
                .accessibilityElement(children: .combine)
                .accessibilityHint("Opens the rest of the month")
        }
    }

    private func content(_ f: Forecast) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 14) {
                Image(systemName: "gauge.with.dots.needle.33percent")
                    .font(.app(14, .bold))
                    .foregroundStyle(Theme.limeInk)
                    .frame(width: 34, height: 34)
                    .background(Theme.limeSoft, in: Circle())
                VStack(alignment: .leading, spacing: 2) {
                    Text(f.safe < 0 ? "Over by" : "Safe to spend").font(.app(13, .medium)).foregroundStyle(Theme.ink2)
                    Text(Money.format(abs(f.safe))).font(.display(20, .semibold))
                        .foregroundStyle(f.safe < 0 ? Theme.expense : Theme.ink)
                        .lineLimit(1).minimumScaleFactor(0.7)
                        .contentTransition(.numericText(value: f.safe))
                }
                Spacer(minLength: 6)
                VStack(alignment: .trailing, spacing: 2) {
                    Text("\(Money.compact(f.perDay)) a day").font(.display(15, .semibold)).foregroundStyle(Theme.ink)
                    Text(ForecastCopy.daysLeft(f)).font(.app(12, .medium)).foregroundStyle(Theme.ink2)
                }
                .lineLimit(1)
                Image(systemName: "chevron.right").font(.app(13, .semibold)).foregroundStyle(Theme.ink3)
            }
            ForecastBar(forecast: f).frame(height: 8)
        }
        .card(padding: 16)
    }
}

enum ForecastCopy {
    static func daysLeft(_ f: Forecast) -> String { f.daysLeft == 1 ? "last day" : "\(f.daysLeft) days left" }
}

/// Spent, bills still to come, and what is left.
struct ForecastBar: View {
    let forecast: Forecast

    var body: some View {
        let parts: [(color: Color, value: Double)] = [
            (Theme.ink, forecast.spent), (Theme.ink3, forecast.bills), (Theme.lime, max(forecast.safe, 0)),
        ]
        StackedBar(segments: parts.filter { $0.value > 0 })
    }
}

/// On Home's scroll view: keeps the forecast fresh and presents its sheet.
struct ForecastHost: ViewModifier {
    @Environment(AppStore.self) private var app
    @State private var store = ForecastStore.shared

    func body(content: Content) -> some View {
        @Bindable var store = store
        content
            .task(id: "\(app.isRefreshing)|\(app.isOnline)") {
                guard !app.isRefreshing else { return }
                await store.load()
            }
            .sheet(isPresented: $store.isPresented) {
                NavigationStack { RestOfMonthView() }
                    .presentationCornerRadius(34)
            }
            #if DEBUG
            .onAppear { if UserDefaults.standard.string(forKey: "initialTab") == "forecast" { store.isPresented = true } }
            #endif
    }
}

// MARK: Sheet

struct RestOfMonthView: View {
    @Environment(AppStore.self) private var app
    @Environment(\.dismiss) private var dismiss
    @State private var store = ForecastStore.shared

    var body: some View {
        ScrollView {
            VStack(spacing: 16) {
                if let f = store.forecast {
                    hero(f)
                    if !f.upcoming.isEmpty { comingUp(f) }
                    projection(f)
                }
                subscriptionsLink
            }
            .padding(.horizontal, Theme.pad)
            .padding(.bottom, 40)
        }
        .scrollIndicators(.hidden)
        .background(Theme.canvas)
        .navigationTitle("Rest of the month")
        .navigationBarTitleDisplayMode(.large)
        .toolbar {
            ToolbarItem(placement: .topBarLeading) {
                Button { dismiss() } label: { Image(systemName: "xmark") }.accessibilityLabel("Close")
            }
        }
        .refreshable { await store.load() }
        .task { await store.load() }
    }

    private func hero(_ f: Forecast) -> some View {
        VStack(alignment: .leading, spacing: 16) {
            VStack(alignment: .leading, spacing: 4) {
                Text(f.safe < 0 ? "Over by" : "Safe to spend").font(.app(14, .medium)).foregroundStyle(Theme.ink2)
                AmountView(value: abs(f.safe), size: 44, color: f.safe < 0 ? Theme.expense : Theme.ink)
                Text("\(Money.compact(f.perDay)) a day · \(ForecastCopy.daysLeft(f))")
                    .font(.app(13, .medium)).foregroundStyle(Theme.ink2)
            }
            ForecastBar(forecast: f).frame(height: 12)
            VStack(spacing: 12) {
                if f.basis == .budget {
                    line("Budget", f.available)
                } else {
                    line("Income so far", f.income)
                    line("Still expected", f.expectedIncome)
                }
                line("Spent so far", -f.spent, dot: Theme.ink)
                line("Bills to come", -f.bills, dot: Theme.ink3)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .card(padding: 20)
    }

    private func line(_ title: String, _ value: Double, dot: Color? = nil) -> some View {
        HStack(spacing: 8) {
            if let dot { Circle().fill(dot).frame(width: 8, height: 8) }
            Text(title).font(.app(15, .medium)).foregroundStyle(Theme.ink2)
            Spacer()
            Text(Money.format(value)).font(.display(15, .semibold)).foregroundStyle(Theme.ink)
        }
    }

    private func comingUp(_ f: Forecast) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("Coming up").font(.app(17, .semibold)).padding(.bottom, 4)
            ForEach(Array(f.upcoming.enumerated()), id: \.offset) { _, item in
                HStack(spacing: 14) {
                    CategoryAvatar(category: item.categoryId.flatMap(app.category), size: 42)
                    VStack(alignment: .leading, spacing: 3) {
                        Text(item.label).font(.app(15, .semibold)).foregroundStyle(Theme.ink).lineLimit(1)
                        Text("\(PlanningFormat.day(item.date)) · \(item.source == .template ? "Recurring" : "Recognised")")
                            .font(.app(13, .medium)).foregroundStyle(Theme.ink2)
                    }
                    Spacer(minLength: 8)
                    Text(Money.format(item.type == .expense ? -item.amount : item.amount, sign: true))
                        .font(.display(15, .semibold))
                        .foregroundStyle(item.type == .earning ? Theme.income : Theme.ink)
                }
                .padding(.vertical, 5)
                .accessibilityElement(children: .combine)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .card(padding: 20)
    }

    private func projection(_ f: Forecast) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("If you spend as usual").font(.app(17, .semibold))
            line("Spending by month end", f.projectedSpent)
            if let cash = f.projectedCash { line("In the bank at month end", cash) }
            Text("Everyday spending has been \(Money.compact(f.dailyUsual)) a day lately, bills aside.")
                .font(.app(12)).foregroundStyle(Theme.ink2)
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .card(padding: 20)
    }

    private var subscriptionsLink: some View {
        NavigationLink { SubscriptionsView() } label: {
            HStack(spacing: 14) {
                RoundIcon(symbol: "calendar.badge.clock", size: 44, fill: Theme.violetSoft, tint: Theme.violet)
                Text("Subscriptions and bills").font(.app(16, .semibold)).foregroundStyle(Theme.ink)
                Spacer()
                Image(systemName: "chevron.right").font(.app(13, .semibold)).foregroundStyle(Theme.ink3)
            }
            .card(padding: 16)
        }
        .buttonStyle(.pressable)
    }
}
