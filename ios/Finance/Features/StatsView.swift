import Charts
import SwiftUI

struct StatsView: View {
    @Environment(AppStore.self) private var store
    @Environment(Router.self) private var router

    enum Scope: String, CaseIterable { case month = "Month", year = "Year" }

    @State private var scope: Scope = .month
    @State private var kind: TransactionType = .expense
    @State private var year = MonthKey.current.year
    @State private var selectedAngle: Double?

    var body: some View {
        ScrollViewReader { proxy in
        ScrollView {
            VStack(spacing: 16) {
                header
                if scope == .month { monthContent } else { yearContent }
            }
            .padding(.horizontal, Theme.pad)
            .padding(.bottom, 24)
            .animation(.smooth, value: scope)
            .animation(.smooth, value: kind)
        }
        #if DEBUG
        // Simulator screenshots: `-statsAnchor paid`.
        .onAppear { if let anchor = UserDefaults.standard.string(forKey: "statsAnchor") { proxy.scrollTo(anchor, anchor: .center) } }
        #endif
        }
        .scrollIndicators(.hidden)
        .background(Theme.canvas)
        .refreshable { await store.refresh() }
        .task(id: year) { await store.loadYear(year) }
    }

    private var header: some View {
        VStack(spacing: 14) {
            HStack {
                Text("Statistics").font(.app(30, .semibold)).tracking(-0.6)
                Spacer()
                pillToggle(Scope.allCases, selection: $scope) { $0.rawValue }
            }
            HStack {
                if scope == .month { MonthSwitcher(compact: true) } else { yearSwitcher }
                Spacer()
                if scope == .month {
                    pillToggle([TransactionType.expense, .earning], selection: $kind) { $0 == .expense ? "Out" : "In" }
                } else {
                    yearExport
                }
            }
        }
        .padding(.top, 8)
    }

    private func pillToggle<T: Hashable>(_ options: [T], selection: Binding<T>, label: @escaping (T) -> String) -> some View {
        HStack(spacing: 2) {
            ForEach(options, id: \.self) { option in
                let on = selection.wrappedValue == option
                Button {
                    Haptics.select()
                    selection.wrappedValue = option
                } label: {
                    Text(label(option))
                        .font(.app(14, .semibold))
                        .foregroundStyle(on ? Theme.onLime : Theme.ink2)
                        .padding(.horizontal, 14)
                        .frame(height: 34)
                        .background { if on { Capsule().fill(Theme.lime) } }
                }
                .buttonStyle(.plain)
            }
        }
        .padding(3)
        .background(Theme.surface, in: Capsule())
    }

    private var yearSwitcher: some View {
        HStack(spacing: 4) {
            Button { year -= 1; Haptics.select() } label: { Image(systemName: "chevron.left").frame(width: 30, height: 30) }
            Text(String(year)).font(.app(15, .semibold)).frame(minWidth: 60)
                .contentTransition(.numericText(value: Double(year)))
            Button { year += 1; Haptics.select() } label: { Image(systemName: "chevron.right").frame(width: 30, height: 30) }
                .disabled(year >= MonthKey.current.year)
                .opacity(year >= MonthKey.current.year ? 0.3 : 1)
        }
        .font(.app(13, .bold))
        .foregroundStyle(Theme.ink)
        .padding(.horizontal, 6)
        .frame(height: 40)
        .background(Theme.surface, in: Capsule())
        .animation(.snappy, value: year)
    }

    /// Every transaction of the year, as a CSV.
    private var yearExport: some View {
        let rows = store.transactions(year: year)
        let name = CSVExport.fileName(year: year)
        return ShareLink(item: CSVFile(name: name, transactions: rows, store: store),
                         preview: SharePreview(name)) {
            Label("Export", systemImage: "square.and.arrow.up")
                .font(.app(14, .semibold))
                .foregroundStyle(Theme.ink)
                .padding(.horizontal, 14)
                .frame(height: 40)
                .background(Theme.surface, in: Capsule())
        }
        .disabled(rows.isEmpty)
        .opacity(rows.isEmpty ? 0.4 : 1)
        .accessibilityLabel("Export \(String(year)) as CSV")
    }

    // MARK: Month

    private struct Slice: Identifiable {
        let id: String
        let category: Category?
        let total: Double
        var color: Color { Color.named(category?.color) ?? Theme.ink2 }
    }

    private func slices(_ rows: [Transaction]) -> [Slice] {
        Dictionary(grouping: rows, by: \.category)
            .map { Slice(id: $0.key, category: store.category($0.key), total: $0.value.reduce(0) { $0 + $1.amount }) }
            .sorted { $0.total > $1.total }
    }

    @ViewBuilder
    private var monthContent: some View {
        let month = router.month
        let rows = store.transactions(in: month).filter { $0.type == kind && store.counts(toward: $0) }
        let data = slices(rows)
        let total = data.reduce(0) { $0 + $1.total }

        donut(data, total: total)
        if kind == .expense {
            WhoPaidCard(expenses: rows).id("paid")
            pace(month)
        }
        breakdown(data, total: total)
    }

    private func donut(_ data: [Slice], total: Double) -> some View {
        let selected = selectedSlice(in: data)
        return VStack(spacing: 18) {
            if data.isEmpty {
                EmptyState(symbol: "chart.pie", title: "No \(kind == .expense ? "expenses" : "income")",
                           message: "Nothing logged for \(router.month.title).")
            } else {
                Chart(data) { slice in
                    SectorMark(angle: .value("Total", slice.total),
                               innerRadius: .ratio(0.66),
                               angularInset: 2)
                        .cornerRadius(5)
                        .foregroundStyle(slice.color)
                        .opacity(selected == nil || selected?.id == slice.id ? 1 : 0.3)
                }
                .chartAngleSelection(value: $selectedAngle)
                .chartBackground { _ in
                    VStack(spacing: 4) {
                        Text(selected?.category?.title ?? (kind == .expense ? "Spent" : "Received"))
                            .font(.app(14, .medium)).foregroundStyle(Theme.ink2)
                            .lineLimit(1)
                        Text(Money.format(selected?.total ?? total))
                            .font(.display(24, .semibold)).foregroundStyle(Theme.ink)
                            .contentTransition(.numericText())
                        if let selected, total > 0 {
                            Text(Money.percent(selected.total / total)).font(.app(13, .semibold)).foregroundStyle(Theme.ink3)
                        }
                    }
                    .frame(maxWidth: 150)
                }
                .frame(height: 240)
                .animation(.snappy, value: selected?.id)
                .onChange(of: selectedAngle) { _, value in if value != nil { Haptics.select() } }
            }
        }
        .frame(maxWidth: .infinity)
        .card(padding: 22)
    }

    private func selectedSlice(in data: [Slice]) -> Slice? {
        guard let angle = selectedAngle else { return nil }
        var running = 0.0
        for slice in data {
            running += slice.total
            if angle <= running { return slice }
        }
        return nil
    }

    /// Cumulative spend through the month, against the previous month.
    private func pace(_ month: MonthKey) -> some View {
        struct Point: Identifiable { let id = UUID(); let day: Int; let total: Double; let series: String }
        func cumulative(_ m: MonthKey, label: String, upTo limit: Int?) -> [Point] {
            let rows = store.transactions(in: m).filter { $0.type == .expense && store.counts(toward: $0) }
            let byDay = Dictionary(grouping: rows) { Calendar.current.component(.day, from: $0.day) }
                .mapValues { $0.reduce(0) { $0 + $1.amount } }
            let days = Calendar.current.range(of: .day, in: .month, for: m.firstDay)?.count ?? 30
            var running = 0.0
            return (1...(limit ?? days)).map { day in
                running += byDay[day] ?? 0
                return Point(day: day, total: running, series: label)
            }
        }
        let today = month.isCurrent ? Calendar.current.component(.day, from: .now) : nil
        let current = cumulative(month, label: month.short, upTo: today)
        let previous = cumulative(month.previous, label: month.previous.short, upTo: nil)
        let now = current.last?.total ?? 0
        let then = previous.first { $0.day == (today ?? previous.count) }?.total ?? previous.last?.total ?? 0

        return VStack(alignment: .leading, spacing: 14) {
            HStack(alignment: .firstTextBaseline) {
                VStack(alignment: .leading, spacing: 3) {
                    Text("Spending pace").font(.app(17, .semibold))
                    Text(then > 0
                         ? "\(now <= then ? "Below" : "Above") \(month.previous.name) by \(Money.compact(abs(now - then)))"
                         : "Cumulative, day by day")
                        .font(.app(13, .medium))
                        .foregroundStyle(then > 0 && now > then ? Theme.expense : Theme.ink2)
                }
                Spacer()
            }
            Chart {
                ForEach(previous) { p in
                    LineMark(x: .value("Day", p.day), y: .value("Total", p.total), series: .value("Month", p.series))
                        .foregroundStyle(Theme.ink3)
                        .lineStyle(StrokeStyle(lineWidth: 2, dash: [4, 4]))
                        .interpolationMethod(.monotone)
                }
                ForEach(current) { p in
                    AreaMark(x: .value("Day", p.day), y: .value("Total", p.total), series: .value("Month", p.series))
                        .foregroundStyle(LinearGradient(colors: [Theme.lime.opacity(0.7), Theme.lime.opacity(0.05)], startPoint: .top, endPoint: .bottom))
                        .interpolationMethod(.monotone)
                    LineMark(x: .value("Day", p.day), y: .value("Total", p.total), series: .value("Month", p.series))
                        .foregroundStyle(Theme.ink)
                        .lineStyle(StrokeStyle(lineWidth: 2.5, lineCap: .round))
                        .interpolationMethod(.monotone)
                }
            }
            .chartXScale(domain: 1...31)
            .chartXAxis {
                AxisMarks(values: [1, 8, 15, 22, 29]) { _ in
                    AxisValueLabel().font(.app(11)).foregroundStyle(Theme.ink3)
                }
            }
            .chartYAxis {
                AxisMarks(position: .trailing, values: .automatic(desiredCount: 3)) { value in
                    AxisGridLine().foregroundStyle(Theme.line)
                    AxisValueLabel {
                        if let v = value.as(Double.self) { Text(Money.compact(v)).font(.app(11)).foregroundStyle(Theme.ink3) }
                    }
                }
            }
            .frame(height: 170)
            HStack(spacing: 16) {
                legend(Theme.ink, month.name, dashed: false)
                legend(Theme.ink3, month.previous.name, dashed: true)
            }
        }
        .card(padding: 20)
    }

    private func legend(_ color: Color, _ title: String, dashed: Bool) -> some View {
        HStack(spacing: 6) {
            Capsule().fill(color).frame(width: 16, height: 3).opacity(dashed ? 0.6 : 1)
            Text(title).font(.app(12, .medium)).foregroundStyle(Theme.ink2)
        }
    }

    private func breakdown(_ data: [Slice], total: Double) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            if !data.isEmpty {
                Text("By category").font(.app(17, .semibold)).padding(.bottom, 8)
                ForEach(data) { slice in
                    Button {
                        Haptics.tap()
                        router.activityCategory = slice.id
                        router.activityType = kind
                        router.open(.activity)
                    } label: {
                        HStack(spacing: 14) {
                            CategoryAvatar(category: slice.category, size: 42)
                            VStack(alignment: .leading, spacing: 7) {
                                HStack {
                                    Text(slice.category?.title ?? "Other").font(.app(15, .semibold))
                                    Spacer()
                                    Text(Money.format(slice.total)).font(.display(15, .semibold))
                                }
                                GeometryReader { geo in
                                    Capsule().fill(Theme.well).overlay(alignment: .leading) {
                                        Capsule().fill(slice.color)
                                            .frame(width: max(5, geo.size.width * (total > 0 ? slice.total / total : 0)))
                                    }
                                }
                                .frame(height: 6)
                            }
                            Text(total > 0 ? Money.percent(slice.total / total) : "–")
                                .font(.app(13, .semibold))
                                .foregroundStyle(Theme.ink3)
                                .frame(width: 40, alignment: .trailing)
                        }
                        .foregroundStyle(Theme.ink)
                        .padding(.vertical, 8)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.pressable)
                }
            }
        }
        .card(padding: 20)
        .opacity(data.isEmpty ? 0 : 1)
    }

    // MARK: Year

    @ViewBuilder
    private var yearContent: some View {
        let summary = store.summary(year: year)
        let rows = store.transactions(year: year).filter(store.counts(toward:))

        WrappedRow(year: year)
        LazyVGrid(columns: [GridItem(.flexible(), spacing: 12), GridItem(.flexible(), spacing: 12)], spacing: 12) {
            kpi("Income", Money.compact(summary.income), Theme.income)
            kpi("Expenses", Money.compact(summary.expenses), Theme.expense)
            kpi("Net", Money.compact(summary.net), summary.net >= 0 ? Theme.ink : Theme.expense)
            kpi("Saving rate", summary.savingRate.map(Money.percent) ?? "–", Theme.violet)
        }
        monthlyBars(rows)
        yearCategories(rows.filter { $0.type == .expense })
    }

    private func kpi(_ title: String, _ value: String, _ tint: Color) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title).font(.app(13, .medium)).foregroundStyle(Theme.ink2)
            Text(value).font(.display(22, .semibold)).foregroundStyle(tint).lineLimit(1).minimumScaleFactor(0.6)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .card(padding: 16)
    }

    private func monthlyBars(_ rows: [Transaction]) -> some View {
        struct Bar: Identifiable { let id = UUID(); let month: String; let index: Int; let kind: String; let total: Double }
        var bars: [Bar] = []
        for (index, name) in DateFormatting.months.enumerated() {
            let inMonth = rows.filter { $0.month == name }
            bars.append(Bar(month: String(name.prefix(1)), index: index, kind: "Income",
                            total: inMonth.filter { $0.type == .earning }.reduce(0) { $0 + $1.amount }))
            bars.append(Bar(month: String(name.prefix(1)), index: index, kind: "Expenses",
                            total: inMonth.filter { $0.type == .expense }.reduce(0) { $0 + $1.amount }))
        }
        return VStack(alignment: .leading, spacing: 14) {
            Text("Month by month").font(.app(17, .semibold))
            Chart(bars) { bar in
                BarMark(x: .value("Month", bar.index), y: .value("Total", bar.total), width: .fixed(8))
                    .foregroundStyle(by: .value("Kind", bar.kind))
                    .position(by: .value("Kind", bar.kind), axis: .horizontal, span: .ratio(0.7))
                    .cornerRadius(4)
            }
            .chartForegroundStyleScale(["Income": Theme.lime.mix(with: Theme.income, by: 0.35), "Expenses": Theme.ink2])
            .chartXAxis {
                AxisMarks(values: Array(0..<12)) { value in
                    AxisValueLabel {
                        if let i = value.as(Int.self) { Text(String(DateFormatting.months[i].prefix(1))).font(.app(11)).foregroundStyle(Theme.ink3) }
                    }
                }
            }
            .chartYAxis {
                AxisMarks(position: .trailing, values: .automatic(desiredCount: 3)) { value in
                    AxisGridLine().foregroundStyle(Theme.line)
                    AxisValueLabel {
                        if let v = value.as(Double.self) { Text(Money.compact(v)).font(.app(11)).foregroundStyle(Theme.ink3) }
                    }
                }
            }
            .chartLegend(position: .bottom, alignment: .leading)
            .frame(height: 210)
        }
        .card(padding: 20)
    }

    private func yearCategories(_ rows: [Transaction]) -> some View {
        let data = slices(rows).prefix(8)
        let total = rows.reduce(0) { $0 + $1.amount }
        let months = max(1, year == MonthKey.current.year ? MonthKey.current.month : 12)
        return VStack(alignment: .leading, spacing: 4) {
            Text("Top spending").font(.app(17, .semibold)).padding(.bottom, 8)
            if data.isEmpty {
                Text("No expenses in \(String(year)).").font(.app(14)).foregroundStyle(Theme.ink2)
            }
            ForEach(Array(data)) { slice in
                HStack(spacing: 14) {
                    CategoryAvatar(category: slice.category, size: 42)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(slice.category?.title ?? "Other").font(.app(15, .semibold))
                        Text("\(Money.compact(slice.total / Double(months))) / month")
                            .font(.app(13, .medium)).foregroundStyle(Theme.ink2)
                    }
                    Spacer()
                    VStack(alignment: .trailing, spacing: 2) {
                        Text(Money.compact(slice.total)).font(.display(15, .semibold))
                        Text(total > 0 ? Money.percent(slice.total / total) : "–")
                            .font(.app(13, .medium)).foregroundStyle(Theme.ink3)
                    }
                }
                .padding(.vertical, 8)
            }
        }
        .card(padding: 20)
    }
}
