import SwiftUI

/// Monthly limits per category plus an overall one. Shared with the other
/// person through the server (`settings/budgets`), editable offline.
struct BudgetsView: View {
    @Environment(AppStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var drafts: [String: String] = [:]
    @State private var loaded = false
    @FocusState private var focused: String?

    var body: some View {
        let categories = store.categories(for: .expense).filter { !($0.excludeFromBudget ?? false) }
        let averages = threeMonthAverages()

        ScrollView {
            VStack(spacing: 16) {
                VStack(alignment: .leading, spacing: 6) {
                    Text("Set a monthly limit and Finance tells you at 80% and when you go over.")
                        .font(.app(14)).foregroundStyle(Theme.ink2)
                    Button {
                        Haptics.tap()
                        for category in categories where (drafts[category.id] ?? "").isEmpty {
                            if let avg = averages[category.id], avg > 0 { drafts[category.id] = Keypad.text(for: roundUp(avg)) }
                        }
                        if (drafts[Budgets.totalKey] ?? "").isEmpty, let avg = averages[Budgets.totalKey], avg > 0 {
                            drafts[Budgets.totalKey] = Keypad.text(for: roundUp(avg))
                        }
                    } label: {
                        Label("Fill empty ones with my 3-month average", systemImage: "wand.and.stars")
                            .font(.app(14, .semibold))
                    }
                    .foregroundStyle(Theme.violet)
                    .padding(.top, 4)
                }
                .frame(maxWidth: .infinity, alignment: .leading)

                VStack(spacing: 0) {
                    row(key: Budgets.totalKey, title: "Whole month", subtitle: averageText(averages[Budgets.totalKey])) {
                        RoundIcon(symbol: "calendar", size: 42, fill: Theme.limeSoft, tint: Theme.limeInk)
                    }
                }
                .background(Theme.surface, in: RoundedRectangle(cornerRadius: Theme.radius, style: .continuous))

                VStack(spacing: 0) {
                    ForEach(Array(categories.enumerated()), id: \.element.id) { index, category in
                        if index > 0 { Divider().padding(.leading, 72) }
                        row(key: category.id, title: category.title, subtitle: averageText(averages[category.id])) {
                            CategoryAvatar(category: category, size: 42)
                        }
                    }
                }
                .background(Theme.surface, in: RoundedRectangle(cornerRadius: Theme.radius, style: .continuous))
            }
            .padding(.horizontal, Theme.pad)
            .padding(.bottom, 100)
        }
        .scrollDismissesKeyboard(.interactively)
        .background(Theme.canvas)
        .navigationTitle("Budgets")
        .navigationBarTitleDisplayMode(.large)
        .safeAreaInset(edge: .bottom) {
            Button("Save budgets", action: save)
                .buttonStyle(PrimaryButtonStyle())
                .padding(.horizontal, Theme.pad)
                .padding(.bottom, 8)
        }
        .toolbar {
            ToolbarItemGroup(placement: .keyboard) {
                Spacer()
                Button("Done") { focused = nil }.fontWeight(.semibold)
            }
        }
        .onAppear {
            guard !loaded else { return }
            loaded = true
            drafts = store.budgets.limits.mapValues { Keypad.text(for: $0) }
        }
    }

    private func row<Leading: View>(key: String, title: String, subtitle: String, @ViewBuilder leading: () -> Leading) -> some View {
        HStack(spacing: 14) {
            leading()
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.app(15, .semibold)).foregroundStyle(Theme.ink)
                Text(subtitle).font(.app(12, .medium)).foregroundStyle(Theme.ink2)
            }
            Spacer(minLength: 8)
            HStack(spacing: 4) {
                Text("€").foregroundStyle(Theme.ink3)
                TextField("", text: Binding(get: { drafts[key] ?? "" }, set: { drafts[key] = Self.clean($0) }),
                          prompt: Text("—").foregroundStyle(Theme.ink3))
                    .keyboardType(.decimalPad)
                    .multilineTextAlignment(.trailing)
                    .focused($focused, equals: key)
                    .frame(width: 84)
            }
            .font(.display(17, .semibold))
            .padding(.horizontal, 12)
            .frame(height: 40)
            .background(Theme.well, in: Capsule())
            .onTapGesture { focused = key }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 10)
    }

    private func averageText(_ value: Double?) -> String {
        guard let value, value > 0 else { return "No spending lately" }
        return "Avg \(Money.compact(value)) / month"
    }

    /// Average of the last three full months.
    private func threeMonthAverages() -> [String: Double] {
        var month = MonthKey.current.previous
        var sums: [String: Double] = [:]
        for _ in 0..<3 {
            for (key, value) in store.budgetUsage(in: month) { sums[key, default: 0] += value }
            month = month.previous
        }
        return sums.mapValues { $0 / 3 }
    }

    private func roundUp(_ value: Double) -> Double {
        let step: Double = value >= 500 ? 50 : 10
        return (value / step).rounded(.up) * step
    }

    private static func clean(_ text: String) -> String {
        let allowed = text.replacingOccurrences(of: ".", with: ",").filter { $0.isNumber || $0 == "," }
        let parts = allowed.split(separator: ",", maxSplits: 1, omittingEmptySubsequences: false)
        guard parts.count == 2 else { return String(allowed.prefix(7)) }
        return "\(parts[0].prefix(7)),\(parts[1].filter(\.isNumber).prefix(2))"
    }

    private func save() {
        focused = nil
        var limits: [String: Double] = [:]
        for (key, text) in drafts {
            let value = Keypad.value(of: text)
            if value > 0 { limits[key] = value }
        }
        store.setBudgets(limits)
        Haptics.success()
        store.show(.success(limits.isEmpty ? "Budgets cleared" : "Budgets saved"))
        dismiss()
    }
}

/// Home card: overall progress plus a ring per budgeted category.
struct BudgetsCard: View {
    @Environment(AppStore.self) private var store
    @Environment(Router.self) private var router
    let month: MonthKey

    var body: some View {
        let limits = store.budgets.limits
        let spent = store.budgetUsage(in: month)
        let categoryKeys = limits.keys.filter { $0 != Budgets.totalKey && store.category($0) != nil }
            .sorted { (spent[$0] ?? 0) / limits[$0]! > (spent[$1] ?? 0) / limits[$1]! }

        if limits.isEmpty {
            Button { router.showBudgets = true } label: {
                HStack(spacing: 14) {
                    RoundIcon(symbol: "target", size: 46, fill: Theme.limeSoft, tint: Theme.limeInk)
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Set monthly budgets").font(.app(16, .semibold)).foregroundStyle(Theme.ink)
                        Text("Get a heads-up at 80% and when you go over.").font(.app(13)).foregroundStyle(Theme.ink2)
                    }
                    Spacer()
                    Image(systemName: "chevron.right").font(.app(13, .semibold)).foregroundStyle(Theme.ink3)
                }
                .card(padding: 16)
            }
            .buttonStyle(.pressable)
        } else {
            VStack(alignment: .leading, spacing: 16) {
                HStack {
                    Text("Budgets").font(.app(20, .semibold))
                    Spacer()
                    Button { router.showBudgets = true } label: {
                        Text("Edit").font(.app(15, .medium)).foregroundStyle(Theme.ink2)
                    }
                }
                if let total = limits[Budgets.totalKey] { totalBar(spent: spent[Budgets.totalKey] ?? 0, limit: total) }
                if !categoryKeys.isEmpty {
                    LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 8), count: 3), spacing: 16) {
                        ForEach(categoryKeys, id: \.self) { key in
                            ring(category: store.category(key), spent: spent[key] ?? 0, limit: limits[key]!)
                                .onTapGesture {
                                    Haptics.tap()
                                    router.activityCategory = key
                                    router.activityType = .expense
                                    router.open(.activity)
                                }
                        }
                    }
                }
            }
            .card(padding: 20)
        }
    }

    static func tint(_ ratio: Double) -> Color {
        ratio >= 1 ? Theme.expense : ratio >= 0.8 ? Color(light: "#D98A1C", dark: "#F2B04A") : Theme.income
    }

    private func totalBar(spent: Double, limit: Double) -> some View {
        let ratio = limit > 0 ? spent / limit : 0
        let daysLeft: Int? = month.isCurrent ? {
            let cal = Calendar.current
            let days = cal.range(of: .day, in: .month, for: .now)?.count ?? 30
            return days - cal.component(.day, from: .now) + 1
        }() : nil
        return VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline) {
                Text(Money.compact(spent)).font(.display(22, .semibold))
                Text("of \(Money.compact(limit))").font(.app(14, .medium)).foregroundStyle(Theme.ink2)
                Spacer()
                Text(Money.percent(ratio)).font(.app(14, .bold)).foregroundStyle(Self.tint(ratio))
            }
            GeometryReader { geo in
                Capsule().fill(Theme.well)
                    .overlay(alignment: .leading) {
                        Capsule().fill(Self.tint(ratio)).frame(width: max(8, geo.size.width * min(ratio, 1)))
                    }
            }
            .frame(height: 10)
            if let daysLeft {
                let left = limit - spent
                Text(left >= 0
                     ? "\(Money.compact(left)) left · \(Money.compact(left / Double(max(daysLeft, 1)))) a day for \(daysLeft) days"
                     : "Over by \(Money.compact(-left)) with \(daysLeft) days to go")
                    .font(.app(13, .medium))
                    .foregroundStyle(left >= 0 ? Theme.ink2 : Theme.expense)
            }
        }
    }

    private func ring(category: Category?, spent: Double, limit: Double) -> some View {
        let ratio = limit > 0 ? spent / limit : 0
        return VStack(spacing: 8) {
            ZStack {
                Circle().stroke(Theme.well, lineWidth: 7)
                Circle()
                    .trim(from: 0, to: min(ratio, 1))
                    .stroke(Self.tint(ratio), style: StrokeStyle(lineWidth: 7, lineCap: .round))
                    .rotationEffect(.degrees(-90))
                    .animation(.smooth, value: ratio)
                if let emoji = category?.emoji {
                    Text(emoji).font(.app(22))
                } else {
                    Text(Money.percent(ratio)).font(.app(13, .bold))
                }
            }
            .frame(width: 66, height: 66)
            VStack(spacing: 1) {
                Text(category?.title ?? "—").font(.app(13, .semibold)).foregroundStyle(Theme.ink).lineLimit(1)
                Text(spent <= limit ? "\(Money.compact(limit - spent)) left" : "\(Money.compact(spent - limit)) over")
                    .font(.app(11, .medium))
                    .foregroundStyle(spent <= limit ? Theme.ink2 : Theme.expense)
                    .lineLimit(1)
            }
        }
        .accessibilityElement(children: .combine)
    }
}
