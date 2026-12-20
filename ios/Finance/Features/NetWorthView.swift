import Charts
import SwiftUI

// MARK: Home card

/// Home: net worth today, a sparkline and the goal's progress. Hidden until
/// there is at least one point (no bank, no ledger: nothing to show).
struct NetWorthCard: View {
    @Environment(Router.self) private var router
    @State private var netWorth = NetWorthStore.shared
    @State private var investments = InvestmentsStore.shared

    var body: some View {
        if let series = netWorth.series, !series.points.isEmpty {
            VStack(alignment: .leading, spacing: 0) {
                Button { Haptics.tap(); netWorth.isPresented = true } label: { content(series) }
                    .buttonStyle(.pressable)
                    .accessibilityElement(children: .combine)
                if series.hasInvestments || investments.hasHoldings {
                    Divider().overlay(Theme.line).padding(.vertical, 12)
                    Button { Haptics.tap(); router.showInvestments = true } label: { investmentsRow(series) }
                        .buttonStyle(.pressable)
                }
            }
            .card(padding: 16)
        }
    }

    private func content(_ series: NetWorthSeries) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 14) {
                Image(systemName: "chart.line.uptrend.xyaxis")
                    .font(.app(14, .bold))
                    .foregroundStyle(Theme.limeInk)
                    .frame(width: 34, height: 34)
                    .background(Theme.limeSoft, in: Circle())
                VStack(alignment: .leading, spacing: 2) {
                    Text("Net worth").font(.app(13, .medium)).foregroundStyle(Theme.ink2)
                    Text(Money.format(series.current)).font(.display(20, .semibold)).foregroundStyle(Theme.ink)
                        .lineLimit(1).minimumScaleFactor(0.7)
                        .contentTransition(.numericText(value: series.current))
                }
                Spacer(minLength: 6)
                Sparkline(points: Array(series.points.suffix(12)))
                    .frame(width: 92, height: 36)
                Image(systemName: "chevron.right").font(.app(13, .semibold)).foregroundStyle(Theme.ink3)
            }
            if series.hasInvestments {
                SplitLine(cash: series.cashNow, investments: series.investments ?? 0)
            }
            if let goal = netWorth.goal, let progress = netWorth.progress {
                VStack(alignment: .leading, spacing: 7) {
                    GoalBar(fraction: progress.fraction).frame(height: 8)
                    HStack {
                        Text("\(Money.percent(progress.fraction)) of \(goal.title)").lineLimit(1)
                        Spacer()
                        Text(GoalCopy.short(progress)).foregroundStyle(GoalCopy.tint(progress.verdict)).lineLimit(1)
                    }
                    .font(.app(12, .medium))
                    .foregroundStyle(Theme.ink2)
                }
            }
        }
        .contentShape(Rectangle())
    }

    private func investmentsRow(_ series: NetWorthSeries) -> some View {
        let totals = investments.portfolio?.totals
        let value = totals?.value ?? series.investments ?? 0
        return HStack(spacing: 14) {
            Image(systemName: "chart.bar.xaxis.ascending")
                .font(.app(14, .bold))
                .foregroundStyle(Theme.violet)
                .frame(width: 34, height: 34)
                .background(Theme.violetSoft, in: Circle())
            Text("Investments").font(.app(15, .semibold)).foregroundStyle(Theme.ink)
            Spacer(minLength: 6)
            VStack(alignment: .trailing, spacing: 1) {
                Text(Money.format(value)).font(.display(15, .semibold)).foregroundStyle(Theme.ink)
                if let totals, totals.day != 0 {
                    Text("\(Money.format(totals.day, sign: true)) today")
                        .font(.app(12, .medium))
                        .foregroundStyle(totals.day >= 0 ? Theme.income : Theme.expense)
                }
            }
            Image(systemName: "chevron.right").font(.app(13, .semibold)).foregroundStyle(Theme.ink3)
        }
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityHint("Opens your investments")
    }
}

/// "Cash € x · Investments € y", with the colours the Net worth chart uses.
struct SplitLine: View {
    let cash: Double
    let investments: Double

    var body: some View {
        HStack(spacing: 12) {
            part(Theme.lime.mix(with: Theme.ink, by: 0.1), "Cash", cash)
            part(Theme.violet, "Investments", investments)
            Spacer(minLength: 0)
        }
        .font(.app(12, .medium))
        .foregroundStyle(Theme.ink2)
        .lineLimit(1)
        .minimumScaleFactor(0.8)
    }

    private func part(_ color: Color, _ title: String, _ value: Double) -> some View {
        HStack(spacing: 5) {
            Circle().fill(color).frame(width: 8, height: 8)
            Text(title)
            Text(Money.compact(value)).font(.display(12, .semibold)).foregroundStyle(Theme.ink)
        }
    }
}

/// On Home's scroll view: keeps the net worth fresh and presents its screen,
/// whether or not the card is showing.
struct NetWorthHost: ViewModifier {
    @Environment(AppStore.self) private var store
    @Environment(BankStore.self) private var bank
    @State private var netWorth = NetWorthStore.shared

    func body(content: Content) -> some View {
        @Bindable var netWorth = netWorth
        content
            // Re-read after pull to refresh, new transactions and bank syncs.
            .task(id: "\(store.isRefreshing)|\(store.allTransactions.count)|\(bank.status?.lastSync?.timeIntervalSince1970 ?? 0)") {
                guard !store.isRefreshing else { return }
                async let holdings: Void = InvestmentsStore.shared.loadPortfolio()
                await netWorth.load()
                _ = await holdings
            }
            .sheet(isPresented: $netWorth.isPresented) {
                NavigationStack { NetWorthView() }
                    .presentationCornerRadius(34)
            }
            #if DEBUG
            .onAppear { if UserDefaults.standard.string(forKey: "initialTab") == "networth" { netWorth.isPresented = true } }
            #endif
    }
}

struct Sparkline: View {
    let points: [NetWorthPoint]

    var body: some View {
        let domain = Self.domain(points.map(\.value))
        Chart(points) { p in
            LineMark(x: .value("Month", p.date), y: .value("Value", p.value))
                .foregroundStyle(Theme.ink)
                .lineStyle(StrokeStyle(lineWidth: 2, lineCap: .round))
                .interpolationMethod(.monotone)
            // From the bottom of the scale, not zero: the domain doesn't start at zero.
            AreaMark(x: .value("Month", p.date), yStart: .value("Base", domain.lowerBound), yEnd: .value("Value", p.value))
                .foregroundStyle(LinearGradient(colors: [Theme.lime.opacity(0.8), Theme.lime.opacity(0)], startPoint: .top, endPoint: .bottom))
                .interpolationMethod(.monotone)
        }
        .chartXAxis(.hidden)
        .chartYAxis(.hidden)
        .chartYScale(domain: domain)
        .accessibilityHidden(true)
    }

    /// Padded around the data rather than from zero, so the trend shows.
    static func domain(_ values: [Double]) -> ClosedRange<Double> {
        let low = values.min() ?? 0, high = values.max() ?? 1
        let pad = max((high - low) * 0.15, 1)
        return (low - pad)...(high + pad)
    }
}

struct GoalBar: View {
    let fraction: Double

    var body: some View {
        GeometryReader { geo in
            Capsule().fill(Theme.well).overlay(alignment: .leading) {
                Capsule().fill(Theme.lime.mix(with: Theme.income, by: fraction >= 1 ? 0.4 : 0))
                    .frame(width: max(8, geo.size.width * fraction))
            }
        }
        .animation(.smooth, value: fraction)
    }
}

/// Words for the goal, shared by the card and the screen.
enum GoalCopy {
    static func tint(_ verdict: GoalProgress.Verdict) -> Color {
        switch verdict {
        case .reached, .onTrack: return Theme.income
        case .behind, .datePassed: return Theme.expense
        case .noPace: return Theme.ink2
        }
    }

    static func short(_ p: GoalProgress) -> String {
        switch p.verdict {
        case .reached: return "Reached"
        case .onTrack: return p.projected.map { "On track · \($0.short) \($0.yearString)" } ?? "On track"
        case .behind: return "Behind pace"
        case .noPace: return "\(Money.compact(p.remaining)) to go"
        case .datePassed: return "Date passed"
        }
    }

    static func long(_ p: GoalProgress) -> String {
        switch p.verdict {
        case .reached: return "Goal reached. Time for a new one?"
        case .onTrack:
            if let projected = p.projected { return "At this pace you get there by \(projected.title)." }
            return "You're on track."
        case .behind:
            if let needed = p.neededPerMonth, let pace = p.pace {
                return "\(Money.compact(max(needed - pace, 0))) a month short of the target date."
            }
            return "At the current pace the total isn't growing."
        case .noPace: return "Not enough history yet to tell the pace."
        case .datePassed: return "The target date has passed: pick a new one."
        }
    }
}

// MARK: Screen

struct NetWorthView: View {
    @Environment(\.dismiss) private var dismiss
    @State private var netWorth = NetWorthStore.shared
    @State private var investments = InvestmentsStore.shared
    @State private var range = 12
    @State private var selected: Date?
    @State private var editing = false

    var body: some View {
        ScrollViewReader { proxy in
        ScrollView {
            VStack(spacing: 16) {
                if let series = netWorth.series, !series.points.isEmpty {
                    let points = Array(series.points.suffix(range))
                    header(series, points: points)
                    chart(series, points: points)
                    investmentsLink(series)
                    goalCard(series).id("goal")
                } else if netWorth.isLoading {
                    ProgressView().frame(maxWidth: .infinity).padding(.vertical, 60)
                } else {
                    EmptyState(symbol: "chart.line.uptrend.xyaxis", title: "Nothing to chart yet",
                               message: "Link a bank or log a few months of income and expenses.")
                        .card()
                }
            }
            .padding(.horizontal, Theme.pad)
            .padding(.bottom, 40)
        }
        #if DEBUG
        // Simulator screenshots: `-netWorthAnchor goal`.
        .onAppear { if UserDefaults.standard.string(forKey: "netWorthAnchor") == "goal" { proxy.scrollTo("goal", anchor: .bottom) } }
        #endif
        }
        .scrollIndicators(.hidden)
        .background(Theme.canvas)
        .navigationTitle("Net worth")
        .navigationBarTitleDisplayMode(.large)
        .toolbar {
            ToolbarItem(placement: .topBarLeading) {
                Button { dismiss() } label: { Image(systemName: "xmark") }.accessibilityLabel("Close")
            }
        }
        .refreshable { await netWorth.load() }
        .task {
            async let holdings: Void = investments.loadPortfolio()
            await netWorth.load()
            _ = await holdings
        }
        .sheet(isPresented: $editing) {
            NavigationStack { GoalEditor(goal: netWorth.goal) }
                .presentationDetents([.large])
                .presentationCornerRadius(34)
        }
    }

    // MARK: Header

    private func header(_ series: NetWorthSeries, points: [NetWorthPoint]) -> some View {
        let shown = selected.flatMap { date in points.first { MonthKey(date: date) == $0.key } }
        let value = shown?.value ?? series.current
        // Investments appearing for the first time are not growth.
        let change = GoalProgress.change(points)
        return VStack(alignment: .leading, spacing: 8) {
            Text(shown.map { "End of \($0.key.title)\($0.estimated ? " · estimated" : "")" } ?? sourceLine(series))
                .font(.app(13, .medium)).foregroundStyle(Theme.ink2)
                .lineLimit(2)
            AmountView(value: value, size: 40)
                .animation(.snappy, value: value)
            if series.hasInvestments {
                if let shown {
                    SplitLine(cash: shown.cashValue, investments: shown.investments ?? 0)
                } else {
                    SplitLine(cash: series.cashNow, investments: series.investments ?? 0)
                }
            }
            if points.count > 1 {
                HStack(spacing: 6) {
                    Image(systemName: change >= 0 ? "arrow.up.right" : "arrow.down.right").font(.app(11, .bold))
                    Text("\(Money.compact(change)) in \(points.count - 1) months")
                }
                .font(.app(13, .semibold))
                .foregroundStyle(change >= 0 ? Theme.income : Theme.expense)
                .padding(.horizontal, 10)
                .frame(height: 28)
                .background((change >= 0 ? Theme.income : Theme.expense).opacity(0.1), in: Capsule())
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.top, 4)
    }

    private func sourceLine(_ series: NetWorthSeries) -> String {
        switch series.source {
        case .bank:
            let investing = series.hasInvestments ? " and your investments" : ""
            return "Across \(series.accounts) linked account\(series.accounts == 1 ? "" : "s")\(investing), today"
        case .ledger:
            let since = series.since.map { NetWorthPoint(month: $0, value: 0, estimated: false).key.title } ?? "the start"
            return "Savings logged since \(since) · no bank linked"
        }
    }

    // MARK: Chart

    private struct Segment: Identifiable {
        let id: Int
        let from: NetWorthPoint
        let to: NetWorthPoint
        var estimated: Bool { from.estimated || to.estimated }
    }

    private func chart(_ series: NetWorthSeries, points: [NetWorthPoint]) -> some View {
        let segments = zip(points.indices, zip(points, points.dropFirst())).map { Segment(id: $0, from: $1.0, to: $1.1) }
        let selectedPoint = selected.flatMap { date in points.first { MonthKey(date: date) == $0.key } }
        let goal = netWorth.goal?.amount
        let split = series.hasInvestments && points.contains { $0.investments != nil }
        var values = points.map(\.value)
        if split { values += points.map(\.cashValue) }
        // Show the goal line when it's within reach of the chart; otherwise it flattens the trend.
        let high = values.max() ?? 0
        let showGoal = goal.map { $0 <= high * 2 + 1 } ?? false
        if showGoal, let goal { values.append(goal) }
        let domain = Sparkline.domain(values)

        return VStack(alignment: .leading, spacing: 14) {
            HStack {
                Text("Month by month").font(.app(17, .semibold))
                Spacer()
                rangeToggle(available: series.points.count)
            }
            Chart {
                ForEach(points) { p in
                    AreaMark(x: .value("Month", p.date), yStart: .value("Base", domain.lowerBound),
                             yEnd: .value("Cash", split ? p.cashValue : p.value))
                        .foregroundStyle(by: .value("Part", "Cash"))
                        .interpolationMethod(.monotone)
                }
                if split {
                    // Stacked on the cash; zero height before investments were tracked.
                    ForEach(points) { p in
                        AreaMark(x: .value("Month", p.date), yStart: .value("Cash", p.cashValue), yEnd: .value("Value", p.value))
                            .foregroundStyle(by: .value("Part", "Investments"))
                            .interpolationMethod(.monotone)
                    }
                }
                ForEach(segments) { s in
                    ForEach([s.from, s.to]) { p in
                        LineMark(x: .value("Month", p.date), y: .value("Value", p.value), series: .value("Segment", s.id))
                            .foregroundStyle(s.estimated ? Theme.ink3 : Theme.ink)
                            .lineStyle(StrokeStyle(lineWidth: 2.5, lineCap: .round, dash: s.estimated ? [4, 5] : []))
                            .interpolationMethod(.monotone)
                    }
                }
                if showGoal, let goal {
                    RuleMark(y: .value("Goal", goal))
                        .foregroundStyle(Theme.violet)
                        .lineStyle(StrokeStyle(lineWidth: 1.5, dash: [3, 4]))
                        .annotation(position: .top, alignment: .leading) {
                            Text("Goal \(Money.compact(goal))").font(.app(11, .semibold)).foregroundStyle(Theme.violet)
                        }
                }
                if let p = selectedPoint ?? points.last {
                    PointMark(x: .value("Month", p.date), y: .value("Value", p.value))
                        .foregroundStyle(Theme.lime)
                        .symbolSize(110)
                    PointMark(x: .value("Month", p.date), y: .value("Value", p.value))
                        .foregroundStyle(Theme.ink)
                        .symbolSize(30)
                }
            }
            .chartXSelection(value: $selected)
            .chartYScale(domain: domain)
            .chartForegroundStyleScale([
                "Cash": AnyShapeStyle(LinearGradient(colors: [Theme.lime.opacity(0.6), Theme.lime.opacity(0.03)],
                                                     startPoint: .top, endPoint: .bottom)),
                "Investments": AnyShapeStyle(Theme.violet.opacity(0.32)),
            ])
            .chartLegend(.hidden)
            .chartXAxis {
                AxisMarks(values: .stride(by: .month, count: range > 12 ? 4 : 2)) { value in
                    AxisValueLabel {
                        if let date = value.as(Date.self) {
                            let key = MonthKey(date: date)
                            Text(key.month == 1 ? "\(key.short) \(String(key.year % 100))" : key.short)
                                .font(.app(11)).foregroundStyle(Theme.ink3)
                        }
                    }
                }
            }
            .chartYAxis {
                AxisMarks(position: .trailing, values: .automatic(desiredCount: 4)) { value in
                    AxisGridLine().foregroundStyle(Theme.line)
                    AxisValueLabel {
                        if let v = value.as(Double.self) { Text(Money.compact(v)).font(.app(11)).foregroundStyle(Theme.ink3) }
                    }
                }
            }
            .frame(height: 220)
            .onChange(of: selected) { _, value in if value != nil { Haptics.select() } }

            if split || series.hasEstimates || series.source == .ledger {
                HStack(spacing: 14) {
                    if split {
                        swatch(Theme.lime, "Cash")
                        swatch(Theme.violet.opacity(0.6), "Investments")
                    } else {
                        legend(dashed: false, series.source == .bank ? "Bank balances" : "Logged savings")
                    }
                    if series.hasEstimates { legend(dashed: true, "Estimated") }
                }
            }
            if split, points.contains(where: { $0.investments == nil }), let since = series.investmentsSince {
                let month = InvestmentFormat.monthKey(since)
                Text("Investments tracked from \(month.short) \(month.yearString): earlier months are cash only.")
                    .font(.app(12)).foregroundStyle(Theme.ink2)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if series.hasEstimates || series.source == .ledger {
                Text(series.source == .bank
                     ? "Dashed months are estimated: walked back from today's balance with the bank movements, and with your logged income and expenses before the bank history starts. They turn solid as daily balances are recorded."
                     : "No bank is linked, so this is your logged income minus expenses, added up month by month. Categories left out of budgets are left out here too.")
                    .font(.app(12)).foregroundStyle(Theme.ink2)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .card(padding: 20)
    }

    private func rangeToggle(available: Int) -> some View {
        HStack(spacing: 2) {
            ForEach([12, 24], id: \.self) { months in
                let on = range == months
                Button {
                    Haptics.select()
                    withAnimation(.smooth) { range = months }
                } label: {
                    Text(months == 12 ? "1Y" : "2Y")
                        .font(.app(13, .semibold))
                        .foregroundStyle(on ? Theme.onLime : Theme.ink2)
                        .padding(.horizontal, 12)
                        .frame(height: 30)
                        .background { if on { Capsule().fill(Theme.lime) } }
                }
                .buttonStyle(.plain)
                .disabled(months > 12 && available <= 12)
            }
        }
        .padding(3)
        .background(Theme.well, in: Capsule())
        .opacity(available <= 12 ? 0 : 1)
    }

    private func swatch(_ color: Color, _ title: String) -> some View {
        HStack(spacing: 6) {
            RoundedRectangle(cornerRadius: 3).fill(color).frame(width: 14, height: 10)
            Text(title).font(.app(12, .medium)).foregroundStyle(Theme.ink2)
        }
    }

    // MARK: Investments

    private func investmentsLink(_ series: NetWorthSeries) -> some View {
        let totals = investments.portfolio?.totals
        let has = investments.hasHoldings || series.hasInvestments
        return NavigationLink {
            InvestmentsView(closable: false)
        } label: {
            HStack(spacing: 14) {
                RoundIcon(symbol: "chart.bar.xaxis.ascending", size: 44, fill: Theme.violetSoft, tint: Theme.violet)
                VStack(alignment: .leading, spacing: 2) {
                    Text("Investments").font(.app(16, .semibold)).foregroundStyle(Theme.ink)
                    if has, let totals {
                        HStack(spacing: 5) {
                            Text(Money.format(totals.value)).foregroundStyle(Theme.ink2)
                            if totals.day != 0 {
                                Text("\(Money.format(totals.day, sign: true)) today")
                                    .foregroundStyle(totals.day >= 0 ? Theme.income : Theme.expense)
                            }
                        }
                        .font(.app(13, .medium))
                        .lineLimit(1)
                    } else if has, let value = series.investments {
                        Text(Money.format(value)).font(.app(13, .medium)).foregroundStyle(Theme.ink2)
                    } else {
                        Text("Track ETFs and funds, with a projection").font(.app(13)).foregroundStyle(Theme.ink2)
                    }
                }
                Spacer()
                Image(systemName: "chevron.right").font(.app(13, .semibold)).foregroundStyle(Theme.ink3)
            }
            .card(padding: 16)
        }
        .buttonStyle(.pressable)
    }

    private func legend(dashed: Bool, _ title: String) -> some View {
        HStack(spacing: 6) {
            if dashed {
                HStack(spacing: 2) { ForEach(0..<3, id: \.self) { _ in Capsule().fill(Theme.ink3).frame(width: 4, height: 3) } }
            } else {
                Capsule().fill(Theme.ink).frame(width: 16, height: 3)
            }
            Text(title).font(.app(12, .medium)).foregroundStyle(Theme.ink2)
        }
    }

    // MARK: Goal

    @ViewBuilder
    private func goalCard(_ series: NetWorthSeries) -> some View {
        if let goal = netWorth.goal, let p = netWorth.progress {
            VStack(alignment: .leading, spacing: 16) {
                HStack(alignment: .firstTextBaseline) {
                    VStack(alignment: .leading, spacing: 3) {
                        Text(goal.title).font(.app(20, .semibold))
                        Text("\(Money.compact(p.current)) of \(Money.compact(goal.amount))")
                            .font(.app(13, .medium)).foregroundStyle(Theme.ink2)
                    }
                    Spacer()
                    Button("Edit") { Haptics.tap(); editing = true }
                        .font(.app(15, .medium)).foregroundStyle(Theme.ink2)
                }
                HStack(alignment: .lastTextBaseline) {
                    Text(Money.percent(p.fraction)).font(.display(34, .semibold))
                    Spacer()
                    if p.remaining > 0 {
                        Text("\(Money.compact(p.remaining)) to go").font(.app(14, .semibold)).foregroundStyle(Theme.ink2)
                    }
                }
                GoalBar(fraction: p.fraction).frame(height: 12)

                VStack(spacing: 0) {
                    if let date = goal.targetDate {
                        fact("calendar", "Target", "\(MonthKey(date: date).title)\(p.monthsLeft.map { " · \($0) month\($0 == 1 ? "" : "s") left" } ?? "")")
                    }
                    if let needed = p.neededPerMonth, p.remaining > 0 {
                        fact("target", "Needed", "\(Money.compact(needed)) / month")
                    }
                    fact("speedometer", "Your pace", p.pace.map { "\(Money.compact($0)) / month" } ?? "—",
                         note: "Average of the last 6 months")
                }
                .background(Theme.well, in: RoundedRectangle(cornerRadius: 18, style: .continuous))

                HStack(spacing: 8) {
                    Image(systemName: p.verdict == .onTrack || p.verdict == .reached ? "checkmark.circle.fill" : "exclamationmark.circle.fill")
                    Text(GoalCopy.long(p)).fixedSize(horizontal: false, vertical: true)
                }
                .font(.app(14, .semibold))
                .foregroundStyle(GoalCopy.tint(p.verdict))
            }
            .card(padding: 20)
        } else {
            VStack(alignment: .leading, spacing: 12) {
                RoundIcon(symbol: "flag.checkered", size: 46, fill: Theme.violetSoft, tint: Theme.violet)
                Text("Set a savings goal").font(.app(20, .semibold))
                Text("A target amount, and a date if you have one. Finance shows how much you need each month and whether your pace gets you there.")
                    .font(.app(14)).foregroundStyle(Theme.ink2)
                    .fixedSize(horizontal: false, vertical: true)
                Button("Set a goal") { Haptics.tap(); editing = true }
                    .buttonStyle(PrimaryButtonStyle())
                    .padding(.top, 4)
            }
            .card(padding: 20)
        }
    }

    private func fact(_ symbol: String, _ title: String, _ value: String, note: String? = nil) -> some View {
        HStack(spacing: 12) {
            Image(systemName: symbol).font(.app(14, .semibold)).foregroundStyle(Theme.ink2).frame(width: 22)
            VStack(alignment: .leading, spacing: 1) {
                Text(title).font(.app(14, .medium)).foregroundStyle(Theme.ink)
                if let note { Text(note).font(.app(11, .medium)).foregroundStyle(Theme.ink3) }
            }
            Spacer()
            Text(value).font(.display(14, .semibold)).foregroundStyle(Theme.ink).lineLimit(1).minimumScaleFactor(0.8)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 11)
    }
}

// MARK: Goal editor

struct GoalEditor: View {
    @Environment(\.dismiss) private var dismiss
    @State private var netWorth = NetWorthStore.shared
    @State private var amount: String
    @State private var label: String
    @State private var hasDate: Bool
    @State private var date: Date
    @State private var saving = false
    @FocusState private var focused: Bool
    private let existing: SavingsGoal?

    init(goal: SavingsGoal?) {
        existing = goal
        _amount = State(initialValue: goal.map { Keypad.text(for: $0.amount) } ?? "")
        _label = State(initialValue: goal?.label ?? "")
        _hasDate = State(initialValue: goal?.targetDate != nil)
        let nextYear = Calendar.current.date(byAdding: .year, value: 1, to: .now) ?? .now
        _date = State(initialValue: goal?.targetDate ?? nextYear)
    }

    var body: some View {
        ScrollView {
            VStack(spacing: 16) {
                VStack(spacing: 6) {
                    Text("Target").font(.app(14, .medium)).foregroundStyle(Theme.ink2)
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        Text("€").font(.display(28, .semibold)).foregroundStyle(Theme.ink3)
                        TextField("", text: Binding(get: { amount }, set: { amount = Self.clean($0) }),
                                  prompt: Text("0").foregroundStyle(Theme.ink3))
                            .font(.display(44, .semibold))
                            .keyboardType(.decimalPad)
                            .focused($focused)
                            .fixedSize()
                    }
                }
                .frame(maxWidth: .infinity)
                .card(padding: 22)
                .onTapGesture { focused = true }

                VStack(spacing: 0) {
                    HStack(spacing: 12) {
                        Image(systemName: "tag").foregroundStyle(Theme.ink2).frame(width: 22)
                        TextField("Name (e.g. House deposit)", text: $label)
                            .font(.app(16))
                            .submitLabel(.done)
                    }
                    .padding(16)
                    Divider().padding(.leading, 50)
                    Toggle(isOn: $hasDate.animation(.snappy)) {
                        HStack(spacing: 12) {
                            Image(systemName: "calendar").foregroundStyle(Theme.ink2).frame(width: 22)
                            Text("Target date").font(.app(16))
                        }
                    }
                    .tint(Theme.lime.mix(with: Theme.income, by: 0.3))
                    .padding(16)
                    if hasDate {
                        DatePicker("Date", selection: $date, in: Date.now..., displayedComponents: .date)
                            .datePickerStyle(.graphical)
                            .tint(Theme.violet)
                            .padding(.horizontal, 12)
                            .transition(.opacity)
                    }
                }
                .background(Theme.surface, in: RoundedRectangle(cornerRadius: Theme.radius, style: .continuous))

                if existing != nil {
                    Button(role: .destructive) {
                        Task {
                            if await netWorth.save(nil) { dismiss() }
                        }
                    } label: {
                        Text("Remove goal").font(.app(16, .semibold)).foregroundStyle(Theme.expense)
                            .frame(maxWidth: .infinity, minHeight: 50)
                    }
                }
            }
            .padding(.horizontal, Theme.pad)
            .padding(.bottom, 100)
        }
        .scrollDismissesKeyboard(.interactively)
        .background(Theme.canvas)
        .navigationTitle(existing == nil ? "New goal" : "Edit goal")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarLeading) { Button("Cancel") { dismiss() } }
            ToolbarItemGroup(placement: .keyboard) {
                Spacer()
                Button("Done") { focused = false }.fontWeight(.semibold)
            }
        }
        .safeAreaInset(edge: .bottom) {
            Button {
                Task { await save() }
            } label: {
                if saving { ProgressView() } else { Text("Save goal") }
            }
            .buttonStyle(PrimaryButtonStyle())
            .disabled(Keypad.value(of: amount) <= 0 || saving)
            .padding(.horizontal, Theme.pad)
            .padding(.bottom, 8)
        }
        .onAppear { if existing == nil { focused = true } }
    }

    private func save() async {
        focused = false
        saving = true
        defer { saving = false }
        let name = label.trimmingCharacters(in: .whitespacesAndNewlines)
        let goal = SavingsGoal(amount: Keypad.value(of: amount), date: hasDate ? DateFormatting.iso(date) : nil,
                               label: name.isEmpty ? nil : name)
        if await netWorth.save(goal) { dismiss() }
    }

    private static func clean(_ text: String) -> String {
        let allowed = text.replacingOccurrences(of: ".", with: ",").filter { $0.isNumber || $0 == "," }
        let parts = allowed.split(separator: ",", maxSplits: 1, omittingEmptySubsequences: false)
        guard parts.count == 2 else { return String(allowed.prefix(8)) }
        return "\(parts[0].prefix(8)),\(parts[1].filter(\.isNumber).prefix(2))"
    }
}
