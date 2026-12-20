import Charts
import SwiftUI

/// Holdings at every broker, priced daily, with where they could go. Opened
/// from the Home net worth card, the Net worth sheet or the iPad sidebar.
struct InvestmentsView: View {
    /// A sheet's root shows a close button; pushed from Net worth it doesn't.
    var closable = true
    @Environment(\.dismiss) private var dismiss
    @State private var store = InvestmentsStore.shared
    @State private var mode: Allocation.Mode = .fund
    @State private var editing: EditorTarget?
    @State private var deleting: Holding?

    struct EditorTarget: Identifiable {
        let id = UUID()
        var holding: Holding?
        var query = ""
    }

    var body: some View {
        ScrollViewReader { proxy in
            List {
                if let p = store.portfolio, !p.isEmpty {
                    Section { header(p) }.plainRow()
                    Section { allocation(p) }.plainRow()
                    holdings(p)
                    Section { ProjectionCard() }.plainRow().id("projection")
                } else if store.portfolio == nil, store.isLoading {
                    Section { ProgressView().frame(maxWidth: .infinity).padding(.vertical, 60) }.plainRow()
                } else {
                    Section { empty }.plainRow()
                }
            }
            .listStyle(.insetGrouped)
            .listSectionSpacing(16)
            .scrollContentBackground(.hidden)
            .scrollIndicators(.hidden)
            .scrollDismissesKeyboard(.interactively)
            #if DEBUG
            // Simulator screenshots: `-investmentsAnchor holdings|projection|projectionEnd`.
            .task {
                guard let anchor = UserDefaults.standard.string(forKey: "investmentsAnchor") else { return }
                try? await Task.sleep(for: .milliseconds(500))
                if anchor == "projectionEnd" { proxy.scrollTo("projection", anchor: .bottom) } else { proxy.scrollTo(anchor, anchor: .top) }
            }
            #endif
        }
        .background(Theme.canvas)
        .navigationTitle("Investments")
        .navigationBarTitleDisplayMode(.large)
        .toolbar {
            if closable {
                ToolbarItem(placement: .topBarLeading) {
                    Button { dismiss() } label: { Image(systemName: "xmark") }.accessibilityLabel("Close")
                }
            }
            ToolbarItem(placement: .topBarTrailing) {
                Button { Haptics.tap(); editing = EditorTarget() } label: { Image(systemName: "plus") }
                    .accessibilityLabel("Add investment")
            }
        }
        .refreshable { await store.refresh() }
        .task { await store.load() }
        .sheet(item: $editing) { target in
            HoldingEditor(original: target.holding, initialQuery: target.query)
                .presentationDetents([.large])
                .presentationCornerRadius(34)
        }
        .confirmationDialog("Delete \(deleting?.name ?? "")?", isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }),
                            titleVisibility: .visible, presenting: deleting) { holding in
            Button("Delete", role: .destructive) {
                Task {
                    if await store.delete(holding) {
                        Haptics.success()
                        AppStore.shared.show(.success("Investment deleted"))
                    }
                }
            }
        } message: { holding in
            Text("\(holding.broker) · \(InvestmentFormat.quantity(holding.quantity)) shares. It comes off the portfolio and net worth from today.")
        }
        #if DEBUG
        // `-investmentsAdd <query>` opens the add sheet searching for it; `-investmentsEdit 1` edits the first row.
        .onAppear {
            guard editing == nil else { return }
            if let query = UserDefaults.standard.string(forKey: "investmentsAdd") {
                editing = EditorTarget(query: query == "1" ? "" : query)
            } else if UserDefaults.standard.bool(forKey: "investmentsEdit"), let first = store.portfolio?.holdings.first {
                editing = EditorTarget(holding: first)
            }
        }
        #endif
    }

    // MARK: Header

    private func header(_ p: Portfolio) -> some View {
        let funds = Set(p.holdings.map(\.fundKey)).count
        return VStack(alignment: .leading, spacing: 14) {
            VStack(alignment: .leading, spacing: 8) {
                Text("\(funds) fund\(funds == 1 ? "" : "s") at \(p.brokers.count) broker\(p.brokers.count == 1 ? "" : "s")")
                    .font(.app(13, .medium)).foregroundStyle(Theme.ink2)
                AmountView(value: p.totals.value, size: 40)
                    .animation(.snappy, value: p.totals.value)
                asOf(p)
            }
            .padding(.horizontal, 4)
            HStack(spacing: 12) {
                tile("Today", p.totals.day, p.totals.dayPct, symbol: "clock")
                tile("Total gain", p.totals.gain, p.totals.gainPct, symbol: "chart.line.uptrend.xyaxis",
                     note: p.totals.cost > 0 ? "on \(Money.compact(p.totals.cost)) paid" : nil)
            }
        }
        .padding(.top, 4)
    }

    private func asOf(_ p: Portfolio) -> some View {
        HStack(spacing: 6) {
            if let date = p.asOfDate {
                Text("Prices as of \(Self.stamp(date))")
            } else {
                Text("No prices yet")
            }
            Text("·").foregroundStyle(Theme.ink3)
            Button {
                Haptics.tap()
                Task { await store.refresh() }
            } label: {
                HStack(spacing: 4) {
                    if store.isRefreshing { ProgressView().controlSize(.mini) } else { Image(systemName: "arrow.clockwise").font(.app(11, .bold)) }
                    Text("Refresh")
                }
                .foregroundStyle(Theme.ink)
            }
            .buttonStyle(.plain)
            .disabled(store.isRefreshing)
        }
        .font(.app(13, .medium))
        .foregroundStyle(Theme.ink2)
    }

    static func stamp(_ date: Date) -> String {
        let time = date.formatted(date: .omitted, time: .shortened)
        if Calendar.current.isDateInToday(date) { return "today, \(time)" }
        if Calendar.current.isDateInYesterday(date) { return "yesterday, \(time)" }
        return "\(date.formatted(.dateTime.day().month(.abbreviated))), \(time)"
    }

    private func tile(_ title: String, _ value: Double, _ pct: Double?, symbol: String, note: String? = nil) -> some View {
        let tint = value >= 0 ? Theme.income : Theme.expense
        return VStack(alignment: .leading, spacing: 10) {
            HStack {
                Image(systemName: value >= 0 ? "arrow.up.right" : "arrow.down.right")
                    .font(.app(13, .bold))
                    .foregroundStyle(tint)
                    .frame(width: 32, height: 32)
                    .background(tint.opacity(0.12), in: Circle())
                Spacer()
                if let pct {
                    Text(InvestmentFormat.percent(pct)).font(.app(13, .semibold)).foregroundStyle(tint)
                }
            }
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.app(13, .medium)).foregroundStyle(Theme.ink2)
                Text(Money.format(value, sign: true))
                    .font(.display(19, .semibold))
                    .foregroundStyle(Theme.ink)
                    .lineLimit(1)
                    .minimumScaleFactor(0.6)
                    .contentTransition(.numericText(value: value))
                Text(note ?? " ").font(.app(12, .medium)).foregroundStyle(Theme.ink3).lineLimit(1)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .card(padding: 16)
        .accessibilityElement(children: .combine)
    }

    // MARK: Allocation

    private func allocation(_ p: Portfolio) -> some View {
        let slices = Allocation.slices(p.holdings, by: mode)
        return VStack(alignment: .leading, spacing: 16) {
            HStack {
                Text("Allocation").font(.app(17, .semibold))
                Spacer()
                Segments(options: [(Allocation.Mode.fund, "By fund"), (.broker, "By broker")], selection: mode) { value in
                    withAnimation(.smooth) { mode = value }
                }
            }
            AllocationBar(slices: slices).frame(height: 14)
            VStack(spacing: 11) {
                ForEach(slices) { s in
                    HStack(spacing: 10) {
                        Circle().fill(Allocation.palette[s.tone]).frame(width: 10, height: 10)
                        Text(s.name).font(.app(14, .medium)).foregroundStyle(Theme.ink).lineLimit(1)
                        Spacer(minLength: 8)
                        Text(Money.compact(s.value)).font(.display(13, .medium)).foregroundStyle(Theme.ink3)
                        Text(Money.percent(s.fraction)).font(.display(14, .semibold)).foregroundStyle(Theme.ink)
                            .frame(minWidth: 40, alignment: .trailing)
                    }
                    .accessibilityElement(children: .combine)
                }
            }
        }
        .card(padding: 20)
    }

    // MARK: Holdings

    @ViewBuilder
    private func holdings(_ p: Portfolio) -> some View {
        let tones = Dictionary(uniqueKeysWithValues: Allocation.slices(p.holdings, by: .fund, limit: 99).map { ($0.id, $0.tone) })
        ForEach(Array(p.sections.enumerated()), id: \.element.broker.id) { index, section in
            Section {
                ForEach(section.holdings) { holding in
                    Button { Haptics.tap(); editing = EditorTarget(holding: holding) } label: {
                        HoldingRow(holding: holding, tone: Allocation.palette[min(tones[holding.fundKey] ?? 6, 6)])
                    }
                    .buttonStyle(.pressable)
                    .listRowBackground(Theme.surface)
                    .listRowSeparatorTint(Theme.line)
                    .listRowInsets(EdgeInsets(top: 0, leading: 16, bottom: 0, trailing: 16))
                    .swipeActions(edge: .trailing) {
                        Button { deleting = holding } label: { Label("Delete", systemImage: "trash") }
                            .tint(Theme.expense)
                        Button { editing = EditorTarget(holding: holding) } label: { Label("Edit", systemImage: "pencil") }
                            .tint(Theme.ink2)
                    }
                }
            } header: {
                brokerHeader(section.broker)
            }
            .id(index == 0 ? "holdings" : section.broker.id)
        }
    }

    private func brokerHeader(_ b: Portfolio.Broker) -> some View {
        HStack(spacing: 8) {
            Text(b.broker.uppercased()).lineLimit(1)
            Spacer()
            Text(Money.format(b.value))
            if b.cost > 0 {
                Text(Money.format(b.gain, sign: true)).foregroundStyle(b.gain >= 0 ? Theme.income : Theme.expense)
            }
        }
        .font(.app(12, .semibold))
        .tracking(0.4)
        .foregroundStyle(Theme.ink3)
        .padding(.horizontal, -4)
        .padding(.bottom, 2)
    }

    // MARK: Empty

    private var empty: some View {
        VStack(spacing: 14) {
            RoundIcon(symbol: "chart.bar.xaxis.ascending", size: 60, fill: Theme.limeSoft, tint: Theme.limeInk)
            Text("Track your investments").font(.app(20, .semibold)).foregroundStyle(Theme.ink)
            Text("Add the ETFs and funds you hold at Trade Republic, Degiro or any other broker. Finance prices them every day and counts them in your net worth.")
                .font(.app(14)).foregroundStyle(Theme.ink2)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
            Button { Haptics.tap(); editing = EditorTarget() } label: { Label("Add investment", systemImage: "plus") }
                .buttonStyle(PrimaryButtonStyle())
                .padding(.top, 6)
        }
        .frame(maxWidth: .infinity)
        .card(padding: 24)
        .padding(.top, 8)
    }
}

private extension View {
    /// A card row in the List: no row background, no insets, no separator.
    func plainRow() -> some View {
        listRowBackground(Color.clear)
            .listRowInsets(EdgeInsets())
            .listRowSeparator(.hidden)
    }
}

// MARK: Row

struct HoldingRow: View {
    let holding: Holding
    var tone: Color = Theme.ink2

    var body: some View {
        HStack(spacing: 14) {
            Text(badge)
                .font(.app(badge.count > 3 ? 11 : 13, .bold))
                .foregroundStyle(tone)
                .lineLimit(1)
                .minimumScaleFactor(0.7)
                .frame(width: 44, height: 44)
                .background(tone.opacity(0.16), in: Circle())
            VStack(alignment: .leading, spacing: 4) {
                Text(holding.name)
                    .font(.app(15, .semibold))
                    .foregroundStyle(Theme.ink)
                    .lineLimit(2)
                    .fixedSize(horizontal: false, vertical: true)
                subline
            }
            Spacer(minLength: 8)
            VStack(alignment: .trailing, spacing: 3) {
                Text(holding.value.map { Money.format($0) } ?? "—")
                    .font(.display(16, .semibold))
                    .foregroundStyle(Theme.ink)
                    .lineLimit(1)
                if let pct = holding.gainPct {
                    Text(InvestmentFormat.percent(pct))
                        .font(.app(13, .semibold))
                        .foregroundStyle(pct >= 0 ? Theme.income : Theme.expense)
                }
            }
            .fixedSize()
        }
        .padding(.vertical, 11)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityHint("Opens the investment")
    }

    /// The ticker without its exchange suffix, else initials.
    private var badge: String {
        if let symbol = holding.symbol?.split(separator: ".").first, !symbol.isEmpty { return String(symbol.prefix(4)) }
        return CategorySymbol.initials(holding.name)
    }

    @ViewBuilder
    private var subline: some View {
        HStack(spacing: 6) {
            switch holding.priceSource {
            case .quote:
                Text(priceLine).lineLimit(1).minimumScaleFactor(0.85)
            case .manual:
                Text("\(InvestmentFormat.quantity(holding.quantity)) × \(Money.format(holding.priceEur ?? 0))").lineLimit(1)
                tag("manual price")
            case .none:
                Text("\(InvestmentFormat.quantity(holding.quantity)) shares").lineLimit(1)
                tag("no price", tint: Theme.expense)
            }
        }
        .font(.app(13, .medium))
        .foregroundStyle(Theme.ink2)
    }

    private var priceLine: String {
        let qty = InvestmentFormat.quantity(holding.quantity)
        guard let price = holding.price else { return "\(qty) × \(Money.format(holding.priceEur ?? 0))" }
        let line = "\(qty) × \(InvestmentFormat.price(price, currency: holding.priceCurrency))"
        if (holding.priceCurrency ?? "EUR") != "EUR", let eur = holding.priceEur {
            return "\(line) · \(InvestmentFormat.price(eur, currency: "EUR"))"
        }
        return line
    }

    private func tag(_ text: String, tint: Color = Theme.violet) -> some View {
        Text(text)
            .font(.app(11, .semibold))
            .foregroundStyle(tint)
            .padding(.horizontal, 7)
            .frame(height: 20)
            .background(tint.opacity(0.12), in: Capsule())
            .fixedSize()
    }
}

// MARK: Pieces

struct AllocationBar: View {
    let slices: [AllocationSlice]

    var body: some View {
        GeometryReader { geo in
            let gap: CGFloat = 3
            let usable = max(geo.size.width - gap * CGFloat(max(slices.count - 1, 0)), 0)
            HStack(spacing: gap) {
                ForEach(slices) { s in
                    Rectangle()
                        .fill(Allocation.palette[s.tone])
                        .frame(width: max(3, usable * s.fraction))
                }
            }
            .frame(width: geo.size.width, alignment: .leading)
        }
        .clipShape(Capsule())
        .animation(.smooth, value: slices)
        .accessibilityHidden(true)
    }
}

/// The lime capsule toggle the Net worth chart uses for 1Y / 2Y.
struct Segments<Value: Hashable>: View {
    let options: [(Value, String)]
    let selection: Value
    var stretch = false
    let onSelect: (Value) -> Void

    var body: some View {
        HStack(spacing: 2) {
            ForEach(options, id: \.0) { value, title in
                let on = value == selection
                Button {
                    guard !on else { return }
                    Haptics.select()
                    onSelect(value)
                } label: {
                    Text(title)
                        .font(.app(13, .semibold))
                        .foregroundStyle(on ? Theme.onLime : Theme.ink2)
                        .lineLimit(1)
                        .padding(.horizontal, 12)
                        .frame(maxWidth: stretch ? .infinity : nil)
                        .frame(height: 30)
                        .background { if on { Capsule().fill(Theme.lime) } }
                        .contentShape(Capsule())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(on ? .isSelected : [])
            }
        }
        .padding(3)
        .background(Theme.well, in: Capsule())
    }
}

// MARK: Projection

struct ProjectionCard: View {
    @State private var store = InvestmentsStore.shared
    @State private var monthly = ""
    @FocusState private var editingMonthly: Bool

    var body: some View {
        let prefs = store.prefs
        VStack(alignment: .leading, spacing: 18) {
            VStack(alignment: .leading, spacing: 3) {
                Text("Projection").font(.app(17, .semibold))
                Text("Where the portfolio could go, adding \(prefs.monthly > 0 ? "\(Money.compact(prefs.monthly)) a month" : "nothing more")")
                    .font(.app(13, .medium)).foregroundStyle(Theme.ink2)
            }

            if let projection = store.projection, let last = projection.points.last {
                summary(projection, last)
                chart(projection)
                legend
            } else {
                ProgressView().frame(maxWidth: .infinity, minHeight: 200)
            }

            controls(prefs)

            if let projection = store.projection {
                notes(projection)
                if let goal = projection.goal { goalRow(goal, projection) }
            }

            Text("Illustration, not financial advice.")
                .font(.app(12, .medium)).foregroundStyle(Theme.ink3)
        }
        .card(padding: 20)
        .onAppear { monthly = prefs.monthly > 0 ? Keypad.text(for: prefs.monthly) : "" }
        .onChange(of: store.prefs.monthly) { _, value in
            if !editingMonthly { monthly = value > 0 ? Keypad.text(for: value) : "" }
        }
        .toolbar {
            ToolbarItemGroup(placement: .keyboard) {
                Spacer()
                Button("Done") { editingMonthly = false }.fontWeight(.semibold)
            }
        }
    }

    // MARK: Summary and chart

    private func summary(_ projection: Projection, _ last: Projection.Point) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("In \(projection.years) years").font(.app(13, .medium)).foregroundStyle(Theme.ink2)
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Text("about").font(.app(17, .medium)).foregroundStyle(Theme.ink2)
                Text(InvestmentFormat.short(last.p50)).font(.display(34, .semibold)).foregroundStyle(Theme.ink)
                    .contentTransition(.numericText(value: last.p50))
                if projection.inflation > 0 {
                    Text("in today's euros").font(.app(13, .medium)).foregroundStyle(Theme.ink3)
                }
            }
            Text("8 in 10 outcomes between \(InvestmentFormat.short(last.p10)) and \(InvestmentFormat.short(last.p90))")
                .font(.app(13, .medium)).foregroundStyle(Theme.ink2)
        }
        .animation(.snappy, value: last.p50)
    }

    private func chart(_ projection: Projection) -> some View {
        let points = projection.points
        let stride = projection.years <= 5 ? 1 : projection.years <= 10 ? 2 : projection.years <= 20 ? 5 : 10
        return Chart {
            ForEach(points) { p in
                AreaMark(x: .value("Month", p.date), yStart: .value("Low", p.p10), yEnd: .value("High", p.p90))
                    .foregroundStyle(by: .value("Band", "outer"))
                    .interpolationMethod(.monotone)
            }
            ForEach(points) { p in
                AreaMark(x: .value("Month", p.date), yStart: .value("Low", p.p25), yEnd: .value("High", p.p75))
                    .foregroundStyle(by: .value("Band", "inner"))
                    .interpolationMethod(.monotone)
            }
            ForEach(points) { p in
                LineMark(x: .value("Month", p.date), y: .value("Contributed", p.contributed), series: .value("Line", "contributed"))
                    .foregroundStyle(Theme.ink3)
                    .lineStyle(StrokeStyle(lineWidth: 1.5, lineCap: .round, dash: [4, 4]))
            }
            ForEach(points) { p in
                LineMark(x: .value("Month", p.date), y: .value("Median", p.p50), series: .value("Line", "median"))
                    .foregroundStyle(Theme.ink)
                    .lineStyle(StrokeStyle(lineWidth: 2.5, lineCap: .round))
                    .interpolationMethod(.monotone)
            }
        }
        .chartForegroundStyleScale(["outer": Theme.violet.opacity(0.16), "inner": Theme.violet.opacity(0.34)])
        .chartLegend(.hidden)
        .chartXAxis {
            AxisMarks(values: Self.yearMarks(points, every: stride)) { value in
                AxisValueLabel {
                    if let date = value.as(Date.self) {
                        Text(String(Calendar.current.component(.year, from: date))).font(.app(11)).foregroundStyle(Theme.ink3)
                    }
                }
            }
        }
        .chartYAxis {
            AxisMarks(position: .trailing, values: .automatic(desiredCount: 4)) { value in
                AxisGridLine().foregroundStyle(Theme.line)
                AxisValueLabel {
                    if let v = value.as(Double.self) { Text(InvestmentFormat.short(v)).font(.app(11)).foregroundStyle(Theme.ink3) }
                }
            }
        }
        .frame(height: 210)
        .animation(.smooth, value: projection)
        .accessibilityLabel("Projection chart")
    }

    /// January of every `every`th year, none in the last few months (its label would clip at the edge).
    static func yearMarks(_ points: [Projection.Point], every: Int) -> [Date] {
        guard let first = points.first.map({ InvestmentFormat.monthKey($0.month) }),
              let last = points.last.map({ InvestmentFormat.monthKey($0.month) }) else { return [] }
        let end = last.year * 12 + last.month - max(6, points.count * 3 / 20)
        var year = first.year + 1
        while year % every != 0 { year += 1 }
        var marks: [Date] = []
        while year * 12 + 1 <= end {
            marks.append(MonthKey(year: year, month: 1).firstDay)
            year += every
        }
        return marks
    }

    private var legend: some View {
        HStack(spacing: 14) {
            HStack(spacing: 6) {
                RoundedRectangle(cornerRadius: 3).fill(Theme.violet.opacity(0.34)).frame(width: 16, height: 10)
                Text("Likely range")
            }
            HStack(spacing: 6) {
                Capsule().fill(Theme.ink).frame(width: 16, height: 3)
                Text("Median")
            }
            HStack(spacing: 6) {
                HStack(spacing: 2) { ForEach(0..<3, id: \.self) { _ in Capsule().fill(Theme.ink3).frame(width: 4, height: 2) } }
                Text("Paid in")
            }
        }
        .font(.app(12, .medium))
        .foregroundStyle(Theme.ink2)
    }

    // MARK: Controls

    private func controls(_ prefs: InvestingPrefs) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 10) {
                Text("Each month").font(.app(15, .medium))
                Spacer()
                stepButton("minus") { step(-50) }
                    .disabled(prefs.monthly <= 0)
                HStack(spacing: 2) {
                    Text("€").foregroundStyle(Theme.ink3)
                    TextField("", text: $monthly, prompt: Text("0").foregroundStyle(Theme.ink3))
                        .keyboardType(.decimalPad)
                        .focused($editingMonthly)
                        .fixedSize()
                        .onChange(of: monthly) { _, text in
                            let clean = Self.clean(text)
                            if clean != text { monthly = clean; return }
                            store.update { $0.monthly = Keypad.value(of: clean) }
                        }
                }
                .font(.display(16, .semibold))
                .padding(.horizontal, 12)
                .frame(minWidth: 84, minHeight: 38)
                .background(Theme.well, in: Capsule())
                .onTapGesture { editingMonthly = true }
                stepButton("plus") { step(50) }
            }

            VStack(alignment: .leading, spacing: 8) {
                Text("Horizon").font(.app(15, .medium))
                Segments(options: InvestingPrefs.horizons.map { ($0, "\($0) years") }, selection: prefs.years, stretch: true) { years in
                    store.update { $0.years = years }
                }
            }

            VStack(alignment: .leading, spacing: 8) {
                Text("Expected return").font(.app(15, .medium))
                HStack(spacing: 8) {
                    ForEach(InvestingPrefs.rates, id: \.rate) { option in
                        rateButton(option.rate, option.label, selected: abs(prefs.rate - option.rate) < 0.0001)
                    }
                }
            }

            Toggle(isOn: Binding(get: { prefs.inflation > 0 },
                                 set: { on in store.update { $0.inflation = on ? InvestingPrefs.inflationRate : 0 } })) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("In today's euros").font(.app(15, .medium))
                    Text("Takes off 2% inflation a year").font(.app(12, .medium)).foregroundStyle(Theme.ink3)
                }
            }
            .tint(Theme.lime.mix(with: Theme.income, by: 0.3))
        }
        .foregroundStyle(Theme.ink)
    }

    private func stepButton(_ symbol: String, action: @escaping () -> Void) -> some View {
        Button {
            Haptics.select()
            action()
        } label: {
            Image(systemName: symbol)
                .font(.app(14, .bold))
                .foregroundStyle(Theme.ink)
                .frame(width: 38, height: 38)
                .background(Theme.well, in: Circle())
        }
        .buttonStyle(.pressable)
        .accessibilityLabel(symbol == "plus" ? "Add 50 euros" : "Remove 50 euros")
    }

    private func step(_ delta: Double) {
        editingMonthly = false
        let next = max(0, ((store.prefs.monthly + delta) / 50).rounded() * 50)
        monthly = next > 0 ? Keypad.text(for: next) : ""
        store.update { $0.monthly = next }
    }

    private func rateButton(_ rate: Double, _ label: String, selected: Bool) -> some View {
        Button {
            guard !selected else { return }
            Haptics.select()
            store.update { $0.rate = rate }
        } label: {
            VStack(spacing: 1) {
                Text("\(Int((rate * 100).rounded()))%").font(.display(16, .semibold))
                Text(label).font(.app(12, .medium)).opacity(0.75)
            }
            .foregroundStyle(selected ? Theme.onLime : Theme.ink)
            .frame(maxWidth: .infinity, minHeight: 52)
            .background(selected ? Theme.lime : Theme.well, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        }
        .buttonStyle(.pressable)
        .accessibilityLabel("\(label), \(Int((rate * 100).rounded())) percent a year")
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

    private static func clean(_ text: String) -> String {
        let allowed = text.replacingOccurrences(of: ".", with: ",").filter { $0.isNumber || $0 == "," }
        let parts = allowed.split(separator: ",", maxSplits: 1, omittingEmptySubsequences: false)
        guard parts.count == 2 else { return String(allowed.prefix(7)) }
        return "\(parts[0].prefix(7)),\(parts[1].filter(\.isNumber).prefix(2))"
    }

    // MARK: Notes and goal

    private func notes(_ projection: Projection) -> some View {
        let vol = Money.percent(projection.volatility)
        let years = max(1, Int((Double(projection.historyMonths) / 12).rounded()))
        return VStack(alignment: .leading, spacing: 6) {
            Text(projection.volatilitySource == "history"
                 ? "Spread from your mix's last \(projection.historyMonths) months (\(vol) yearly volatility)."
                 : "Spread from a standard \(vol) yearly volatility: not enough price history yet.")
            if let past = projection.pastReturn, projection.volatilitySource == "history" {
                Text("Past \(years) year\(years == 1 ? "" : "s") returned \(InvestmentFormat.percent(past, sign: false)) a year: history, not a forecast.")
            }
        }
        .font(.app(12, .medium))
        .foregroundStyle(Theme.ink2)
        .fixedSize(horizontal: false, vertical: true)
    }

    private func goalRow(_ goal: Projection.Goal, _ projection: Projection) -> some View {
        let title = (goal.label?.isEmpty == false ? goal.label! : "Savings goal")
        let reach = goal.medianMonth.map { "median reaches it \(InvestmentFormat.monthKey($0).short) \(InvestmentFormat.monthKey($0).yearString)" }
            ?? "not within \(projection.years) years"
        return HStack(alignment: .top, spacing: 12) {
            Image(systemName: "flag.checkered")
                .font(.app(13, .bold))
                .foregroundStyle(Theme.violet)
                .frame(width: 32, height: 32)
                .background(Theme.violetSoft, in: Circle())
            VStack(alignment: .leading, spacing: 3) {
                Text("\(title) \(InvestmentFormat.short(goal.amount)): \(reach)")
                    .font(.app(14, .semibold)).foregroundStyle(Theme.ink)
                    .fixedSize(horizontal: false, vertical: true)
                if let probability = goal.probability, let by = probabilityDate(goal, projection) {
                    Text("\(Money.percent(probability)) chance by \(by)")
                        .font(.app(13, .medium)).foregroundStyle(probability >= 0.5 ? Theme.income : Theme.ink2)
                }
                Text("Counts today's \(Money.compact(goal.cash)) cash, held flat.")
                    .font(.app(12, .medium)).foregroundStyle(Theme.ink3)
            }
            Spacer(minLength: 0)
        }
        .padding(14)
        .background(Theme.well, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
    }

    /// The goal's date, or the end of the horizon when that comes first (as the server does).
    private func probabilityDate(_ goal: Projection.Goal, _ projection: Projection) -> String? {
        guard let date = goal.date.flatMap(DateFormatting.day(from:)) else { return nil }
        var month = MonthKey(date: date)
        if let last = projection.points.last.map({ InvestmentFormat.monthKey($0.month) }), last < month { month = last }
        return "\(month.short) \(month.yearString)"
    }
}
