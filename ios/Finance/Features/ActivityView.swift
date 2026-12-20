import SwiftUI

struct ActivityView: View {
    @Environment(AppStore.self) private var store
    @Environment(Router.self) private var router
    @State private var query = ""
    @State private var type: TransactionType?
    @State private var categoryId: String?
    @FocusState private var searching: Bool

    private var isSearching: Bool { !query.trimmingCharacters(in: .whitespaces).isEmpty }

    var body: some View {
        let rows = filtered
        let days = Dictionary(grouping: rows, by: \.date).sorted { $0.key > $1.key }

        VStack(spacing: 0) {
            header(rows)
            List {
                if rows.isEmpty {
                    Section {
                        if store.yearState(router.month.year) != .loading || isSearching {
                            EmptyState(symbol: isSearching ? "magnifyingglass" : (store.yearState(router.month.year) == .unavailable ? "wifi.slash" : "tray"),
                                       title: isSearching ? "No matches" : "No transactions",
                                       message: isSearching ? "Nothing in the loaded years matches “\(query)”." : "Nothing matches these filters in \(router.month.name).")
                        } else {
                            ProgressView().frame(maxWidth: .infinity).padding(.vertical, 40)
                        }
                    }
                    .listRowBackground(Theme.surface)
                } else {
                    summaryRow(rows)
                    ForEach(days, id: \.key) { day, items in
                        Section {
                            ForEach(items) { transaction in
                                Button { router.composer = Composer(type: transaction.type, editing: transaction) } label: {
                                    TransactionRow(transaction: transaction, showDate: false)
                                }
                                .buttonStyle(.pressable)
                                .listRowBackground(Theme.surface)
                                .listRowSeparator(.hidden)
                                .listRowInsets(EdgeInsets(top: 0, leading: 16, bottom: 0, trailing: 16))
                                .swipeActions(edge: .trailing) {
                                    Button(role: .destructive) { store.delete(transaction) } label: { Label("Delete", systemImage: "trash") }
                                        .tint(Theme.expense)
                                    Button { router.composer = Composer(type: transaction.type, editing: transaction) } label: {
                                        Label("Edit", systemImage: "pencil")
                                    }
                                    .tint(Theme.ink2)
                                }
                            }
                        } header: {
                            DayHeader(date: DateFormatting.day(from: day) ?? .now,
                                      total: items.reduce(0) { $0 + $1.signedAmount })
                                .padding(.horizontal, -4)
                        }
                    }
                }
            }
            .listStyle(.insetGrouped)
            .listSectionSpacing(6)
            .scrollContentBackground(.hidden)
            .scrollDismissesKeyboard(.immediately)
            .contentMargins(.top, 4, for: .scrollContent)
            .refreshable { await store.refresh() }
        }
        .background(Theme.canvas)
        .onAppear(perform: applyRouterFilter)
        .onChange(of: router.activityCategory) { _, _ in applyRouterFilter() }
        .task(id: isSearching) {
            // Search spans every loaded year; pull last year too so it is useful.
            if isSearching { await store.loadYear(MonthKey.current.year - 1) }
        }
    }

    // MARK: Header

    private func header(_ rows: [Transaction]) -> some View {
        VStack(spacing: 14) {
            HStack(spacing: 8) {
                Text("Activity").font(.app(30, .semibold)).tracking(-0.6)
                Spacer()
                if !isSearching { MonthSwitcher(compact: true) }
                exportLink(rows)
            }
            HStack(spacing: 10) {
                Image(systemName: "magnifyingglass").foregroundStyle(Theme.ink2)
                TextField("", text: $query, prompt: Text("Search description, category, tag").foregroundStyle(Theme.ink3))
                    .focused($searching)
                    .submitLabel(.search)
                    .autocorrectionDisabled()
                if !query.isEmpty {
                    Button { query = "" } label: {
                        Image(systemName: "xmark.circle.fill").foregroundStyle(Theme.ink3)
                    }
                }
            }
            .font(.app(16))
            .padding(.horizontal, 16)
            .frame(height: 48)
            .background(Theme.surface, in: Capsule())

            ScrollView(.horizontal) {
                HStack(spacing: 8) {
                    Chip(title: "All", selected: type == nil && categoryId == nil) { type = nil; categoryId = nil }
                    Chip(title: "Income", selected: type == .earning && categoryId == nil) { type = .earning; categoryId = nil }
                    Chip(title: "Expenses", selected: type == .expense && categoryId == nil) { type = .expense; categoryId = nil }
                    categoryMenu
                }
                .padding(.horizontal, Theme.pad)
            }
            .padding(.horizontal, -Theme.pad)
            .scrollIndicators(.hidden)
        }
        .padding(.horizontal, Theme.pad)
        .padding(.top, 8)
        .padding(.bottom, 4)
        .animation(.snappy, value: isSearching)
    }

    /// Shares exactly what the list shows, as a CSV.
    private func exportLink(_ rows: [Transaction]) -> some View {
        let name = isSearching ? "finance-search.csv" : CSVExport.fileName(month: router.month)
        return ShareLink(item: CSVFile(name: name, transactions: rows, store: store),
                         preview: SharePreview(name)) {
            RoundIcon(symbol: "square.and.arrow.up", size: 40)
        }
        .disabled(rows.isEmpty)
        .opacity(rows.isEmpty ? 0.4 : 1)
        .accessibilityLabel("Export CSV")
    }

    private var categoryMenu: some View {
        let selected = categoryId.flatMap(store.category)
        return Menu {
            if categoryId != nil { Button("Any category") { categoryId = nil } }
            Section("Expenses") {
                ForEach(store.categories(for: .expense)) { c in Button(c.name) { pick(c) } }
            }
            Section("Income") {
                ForEach(store.categories(for: .earning)) { c in Button(c.name) { pick(c) } }
            }
        } label: {
            HStack(spacing: 6) {
                if let selected { Circle().fill(Color.named(selected.color) ?? Theme.ink2).frame(width: 8, height: 8) }
                Text(selected.map { "\($0.emoji ?? "") \($0.title)".trimmingCharacters(in: .whitespaces) } ?? "Category")
                Image(systemName: "chevron.down").font(.app(11, .bold))
            }
            .font(.app(15, selected == nil ? .medium : .semibold))
            .foregroundStyle(selected == nil ? Theme.ink : Theme.onLime)
            .padding(.horizontal, 16)
            .frame(height: 40)
            .background(selected == nil ? Theme.surface : Theme.lime, in: Capsule())
            .overlay(Capsule().stroke(selected == nil ? Theme.line : .clear, lineWidth: 1))
        }
    }

    private func pick(_ category: Category) {
        Haptics.select()
        categoryId = category.id
        type = category.type
    }

    private func applyRouterFilter() {
        guard let id = router.activityCategory else { return }
        categoryId = id
        type = router.activityType
        router.activityCategory = nil
        router.activityType = nil
    }

    // MARK: Data

    private var filtered: [Transaction] {
        let base = isSearching ? store.allTransactions : store.transactions(in: router.month)
        let needle = query.trimmingCharacters(in: .whitespaces).lowercased()
        return base.filter { t in
            if let type, t.type != type { return false }
            if let categoryId, t.category != categoryId { return false }
            guard !needle.isEmpty else { return true }
            return t.description.lowercased().contains(needle)
                || (store.category(t.category)?.name.lowercased().contains(needle) ?? false)
                || (store.tag(t.tag)?.name.lowercased().contains(needle) ?? false)
                || Money.format(t.amount).contains(needle)
        }
    }

    private func summaryRow(_ rows: [Transaction]) -> some View {
        let income = rows.filter { $0.type == .earning }.reduce(0) { $0 + $1.amount }
        let expenses = rows.filter { $0.type == .expense }.reduce(0) { $0 + $1.amount }
        return Section {
            HStack(spacing: 0) {
                stat("In", income, Theme.income)
                Divider().frame(height: 30)
                stat("Out", expenses, Theme.expense)
                Divider().frame(height: 30)
                stat("Count", nil, Theme.ink2, count: rows.count)
            }
            .listRowBackground(Theme.surface)
            .listRowInsets(EdgeInsets(top: 12, leading: 8, bottom: 12, trailing: 8))
        }
    }

    private func stat(_ title: String, _ value: Double?, _ tint: Color, count: Int = 0) -> some View {
        VStack(spacing: 3) {
            Text(title.uppercased()).font(.app(11, .semibold)).tracking(0.6).foregroundStyle(Theme.ink3)
            Text(value.map { Money.compact($0) } ?? "\(count)")
                .font(.display(16, .semibold))
                .foregroundStyle(value == nil ? Theme.ink : tint)
        }
        .frame(maxWidth: .infinity)
    }
}
