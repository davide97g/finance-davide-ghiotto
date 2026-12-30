import SwiftUI

/// The real bank movements, read-only, plus the inbox that turns them into
/// transactions. Opened as a sheet from Home or Profile.
struct BankView: View {
    @Environment(BankStore.self) private var bank
    @Environment(AppStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL
    @State private var month = MonthKey.current
    @State private var account: String?
    @State private var query = ""
    @State private var expanded: String?
    @State private var showInbox = false
    @State private var showRules = false
    @State private var reviewing: InboxMovement?

    var body: some View {
        let status = bank.status
        let page = bank.page(month, account: account, query: query)

        ScrollView {
            VStack(spacing: 18) {
                if bank.availability == .off {
                    EmptyState(symbol: "building.columns", title: "Bank feeds are off",
                               message: "The server has no Enable Banking keys yet. Once they're set, your accounts show up here.")
                        .card()
                } else {
                    balanceCard(status)
                    if let status { consentBanner(status) }
                    if let status, !status.accounts.isEmpty { accountChips(status) }
                    inboxButton
                    monthBar
                    if let page { totals(page) }
                    movements(page)
                }
            }
            .padding(.horizontal, Theme.pad)
            .padding(.bottom, 40)
        }
        .scrollIndicators(.hidden)
        .scrollDismissesKeyboard(.interactively)
        .background(Theme.canvas)
        .navigationTitle("Bank")
        .navigationBarTitleDisplayMode(.large)
        .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .automatic), prompt: "Payee or description")
        .toolbar {
            ToolbarItem(placement: .topBarLeading) {
                Button { dismiss() } label: { Image(systemName: "xmark") }.accessibilityLabel("Close")
            }
            ToolbarItem(placement: .topBarTrailing) {
                Button("Rules") { Haptics.tap(); showRules = true }
                    .disabled(bank.availability != .on)
            }
            ToolbarItem(placement: .topBarTrailing) {
                Button { Task { await bank.sync() } } label: {
                    if bank.isSyncing { ProgressView() } else { Image(systemName: "arrow.triangle.2.circlepath") }
                }
                .disabled(bank.isSyncing || bank.availability == .off)
                .accessibilityLabel("Sync now")
            }
        }
        .refreshable { await reload(full: true) }
        .task {
            await reload(full: true)
            #if DEBUG
            // Simulator screenshots: `-initialTab bank -bankReview 1` or `-bankRules 1`.
            if UserDefaults.standard.bool(forKey: "bankRules") { showRules = true }
            if UserDefaults.standard.bool(forKey: "bankReview") { reviewing = bank.inbox.first }
            #endif
        }
        .task(id: "\(month.id)|\(account ?? "")|\(query)") {
            if !query.isEmpty { try? await Task.sleep(for: .milliseconds(300)) }
            guard !Task.isCancelled else { return }
            await bank.loadMonth(month, account: account, query: query)
        }
        .navigationDestination(isPresented: $showInbox) { InboxView() }
        .navigationDestination(isPresented: $showRules) { BankRulesView() }
        .sheet(item: $reviewing) { movement in
            ReviewSheet(movement: movement)
                .presentationDetents([.large])
                .presentationCornerRadius(34)
        }
    }

    private func reload(full: Bool) async {
        await bank.refresh()
        await bank.loadMonth(month, account: account, query: query)
    }

    // MARK: Balance

    private func balanceCard(_ status: BankStatus?) -> some View {
        let selected = status?.accounts.first { $0.id == account }
        let value = selected.map { $0.euros ?? $0.balance ?? 0 } ?? status?.euroBalance ?? 0
        let parts = Money.parts(value)
        return VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text(selected.map { "\($0.name ?? Bank.short($0.aspspName)) balance" } ?? "Across your accounts")
                    .font(.app(14, .medium)).foregroundStyle(Theme.ink2)
                Spacer()
                if let last = status?.lastSync {
                    Text("Synced \(last, format: .relative(presentation: .named))")
                        .font(.app(12, .medium)).foregroundStyle(Theme.ink3)
                }
            }
            HStack(alignment: .firstTextBaseline, spacing: 0) {
                Text(value < 0 ? "−€" : "€").font(.display(26, .medium)).foregroundStyle(Theme.ink3)
                    .padding(.trailing, 4)
                Text(parts.whole).font(.display(44, .semibold))
                Text(",\(parts.cents)").font(.display(44, .semibold)).foregroundStyle(Theme.ink3)
            }
            .lineLimit(1)
            .minimumScaleFactor(0.6)
            .contentTransition(.numericText())
            .animation(.snappy, value: value)
            if let selected, let currency = selected.currency, currency != "EUR" {
                Group {
                    if selected.euros != nil, let balance = selected.balance {
                        Text("\(ForeignAmount(amount: balance, currency: currency).text) at today's ECB rate")
                    } else {
                        Text("Balance in \(currency)")
                    }
                }
                .font(.app(12, .medium)).foregroundStyle(Theme.ink3)
            } else if selected == nil, status?.accounts.contains(where: { $0.enabled && !$0.isEuro }) == true {
                Text("Other currencies converted at the ECB rate").font(.app(12, .medium)).foregroundStyle(Theme.ink3)
            }
            if let error = (selected.map { [$0] } ?? status?.accounts ?? []).compactMap(\.lastSyncError).first {
                Label(error, systemImage: "exclamationmark.triangle.fill")
                    .font(.app(12, .medium)).foregroundStyle(Theme.expense).lineLimit(2)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .card(padding: 20)
    }

    @ViewBuilder
    private func consentBanner(_ status: BankStatus) -> some View {
        let warnings = status.consentWarnings
        if !warnings.isEmpty, let url = bank.connectURL {
            VStack(alignment: .leading, spacing: 10) {
                ForEach(warnings, id: \.bank) { warning in
                    HStack(spacing: 10) {
                        Circle().fill(Bank.color(warning.bank)).frame(width: 10, height: 10)
                        if let session = warning.session, session.isValid, let expiry = session.expiry {
                            Text("\(Bank.short(warning.bank)) access ends \(expiry, format: .relative(presentation: .named))")
                        } else {
                            Text("\(Bank.short(warning.bank)) access expired")
                        }
                    }
                    .font(.app(14, .semibold))
                }
                Button {
                    Haptics.tap()
                    openURL(url)
                } label: {
                    Label("Reconnect on the web", systemImage: "safari")
                        .font(.app(14, .semibold))
                        .foregroundStyle(Theme.onLime)
                        .padding(.horizontal, 14)
                        .frame(height: 36)
                        .background(Theme.lime, in: Capsule())
                }
                .buttonStyle(.pressable)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .card(padding: 16, fill: Color(light: "#FFF4DC", dark: "#3A2E12"))
        }
    }

    private func accountChips(_ status: BankStatus) -> some View {
        ScrollView(.horizontal) {
            HStack(spacing: 8) {
                Chip(title: "All", selected: account == nil) { withAnimation(.snappy) { account = nil } }
                ForEach(status.accounts.filter(\.enabled)) { item in
                    Chip(title: item.label, selected: account == item.id, dot: Bank.color(item.aspspName)) {
                        withAnimation(.snappy) { account = account == item.id ? nil : item.id }
                    }
                }
                if let url = bank.connectURL {
                    Button { openURL(url) } label: {
                        Image(systemName: "plus").font(.app(15, .semibold)).foregroundStyle(Theme.ink2)
                            .frame(width: 40, height: 40)
                            .background(Theme.surface, in: Circle())
                    }
                    .accessibilityLabel("Connect a bank on the web")
                }
            }
            .padding(.horizontal, Theme.pad)
        }
        .scrollIndicators(.hidden)
        .padding(.horizontal, -Theme.pad)
    }

    @ViewBuilder
    private var inboxButton: some View {
        let count = bank.inbox.count
        if count > 0 {
            Button { Haptics.tap(); showInbox = true } label: {
                HStack(spacing: 14) {
                    ZStack {
                        Circle().fill(Theme.lime)
                        Text("\(count)").font(.app(17, .bold)).foregroundStyle(Theme.onLime)
                    }
                    .frame(width: 44, height: 44)
                    VStack(alignment: .leading, spacing: 2) {
                        Text("To review").font(.app(16, .semibold)).foregroundStyle(Theme.ink)
                        Text("Import, link to what you typed, or dismiss").font(.app(13)).foregroundStyle(Theme.ink2)
                    }
                    Spacer()
                    Image(systemName: "chevron.right").font(.app(13, .semibold)).foregroundStyle(Theme.ink3)
                }
                .card(padding: 14)
            }
            .buttonStyle(.pressable)
            .transition(.opacity.combined(with: .scale(scale: 0.97)))
        }
    }

    // MARK: Month

    private var monthBar: some View {
        HStack {
            Text("Movements").font(.app(20, .semibold))
            Spacer()
            HStack(spacing: 4) {
                Button { Haptics.select(); month = month.previous } label: {
                    Image(systemName: "chevron.left").frame(width: 30, height: 30)
                }
                Text("\(month.short) \(String(month.year))").font(.app(14, .semibold)).frame(minWidth: 72)
                    .contentTransition(.numericText())
                Button { Haptics.select(); month = month.next } label: {
                    Image(systemName: "chevron.right").frame(width: 30, height: 30)
                }
                .disabled(month.isCurrent)
                .opacity(month.isCurrent ? 0.3 : 1)
            }
            .font(.app(13, .semibold))
            .foregroundStyle(Theme.ink)
            .padding(.horizontal, 4)
            .frame(height: 38)
            .background(Theme.surface, in: Capsule())
            .animation(.snappy, value: month)
        }
    }

    private func totals(_ page: MovementsPage) -> some View {
        let net = page.totals.in - page.totals.out
        return HStack(spacing: 10) {
            tile("In", Money.compact(page.totals.in), Theme.income)
            tile("Out", Money.compact(page.totals.out), Theme.expense)
            tile("Net", (net > 0 ? "+" : "") + Money.compact(net), net >= 0 ? Theme.income : Theme.expense)
        }
    }

    private func tile(_ title: String, _ value: String, _ tint: Color) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title).font(.app(12, .medium)).foregroundStyle(Theme.ink2)
            Text(value).font(.display(17, .semibold)).foregroundStyle(tint)
                .lineLimit(1).minimumScaleFactor(0.6)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .card(padding: 14)
    }

    // MARK: List

    @ViewBuilder
    private func movements(_ page: MovementsPage?) -> some View {
        if let page, !page.movements.isEmpty {
            let days = Dictionary(grouping: page.movements, by: \.date).sorted { $0.key > $1.key }
            VStack(spacing: 0) {
                ForEach(days, id: \.key) { day, rows in
                    DayHeader(date: DateFormatting.day(from: day) ?? .now,
                              total: rows.filter { $0.eur != nil }.map(\.signed).reduce(0, +))
                        .padding(.horizontal, 4)
                    VStack(spacing: 0) {
                        ForEach(Array(rows.enumerated()), id: \.element.id) { index, movement in
                            if index > 0 { Divider().padding(.leading, 70) }
                            row(movement)
                        }
                    }
                    .background(Theme.surface, in: RoundedRectangle(cornerRadius: Theme.radius, style: .continuous))
                }
            }
        } else if page == nil, bank.isLoading {
            ProgressView().frame(maxWidth: .infinity).padding(.top, 40)
        } else {
            EmptyState(symbol: "tray", title: query.isEmpty ? "No movements" : "Nothing found",
                       message: query.isEmpty ? "Nothing booked in \(month.name) yet." : "Try another payee or word.")
                .padding(.top, 20)
        }
    }

    private func row(_ movement: BankMovement) -> some View {
        let open = expanded == movement.id
        let category = movement.category.flatMap(store.category)
        return VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 12) {
                ZStack {
                    Circle().fill(Bank.color(movement.aspspName).opacity(0.14))
                    if let emoji = category?.emoji {
                        Text(emoji).font(.app(18))
                    } else {
                        Text(String(Bank.short(movement.aspspName).prefix(1)))
                            .font(.app(16, .bold)).foregroundStyle(Bank.color(movement.aspspName))
                    }
                }
                .frame(width: 42, height: 42)
                VStack(alignment: .leading, spacing: 3) {
                    Text(movement.payee).font(.app(15, .semibold)).foregroundStyle(Theme.ink).lineLimit(movement.counterparty?.isEmpty == false ? 1 : 2)
                    if let memo = movement.memo {
                        Text(memo).font(.app(13)).foregroundStyle(Theme.ink2).lineLimit(1)
                    }
                    HStack(spacing: 6) {
                        Text("\(Bank.short(movement.aspspName))\(movement.iban.map { " ·\(String($0.suffix(4)))" } ?? "")")
                        badge(movement, category: category)
                    }
                    .font(.app(12, .medium))
                    .foregroundStyle(Theme.ink3)
                }
                Spacer(minLength: 6)
                VStack(alignment: .trailing, spacing: 2) {
                    Text(movement.amountText)
                        .font(.display(16, .semibold))
                        .foregroundStyle(movement.type == .earning ? Theme.income : Theme.ink)
                        .opacity(movement.status == .dismissed ? 0.45 : 1)
                    if let foreign = movement.foreignText {
                        Text(foreign).font(.app(11, .semibold)).foregroundStyle(Theme.ink3)
                    }
                }
            }
            if open {
                VStack(alignment: .leading, spacing: 6) {
                    detail("Description", movement.description)
                    detail("Account", movement.accountName ?? Bank.short(movement.aspspName))
                    if let iban = movement.iban { detail("IBAN", iban) }
                    detail("Booked", DateFormatting.day(from: movement.date).map { $0.formatted(date: .long, time: .omitted) } ?? movement.date)
                    if movement.eur == nil {
                        detail("Note", "In \(movement.currency), no exchange rate yet: left out of the € totals")
                    } else if let original = movement.original {
                        detail("Paid", movement.isEuro ? "\(original.text), charged in €" : "\(original.text), at the ECB rate of the day")
                    }
                    if let entry = movement.transactionId.flatMap({ id in store.allTransactions.first { $0.id == id } }) {
                        detail("Entry", "\(entry.description.isEmpty ? (store.category(entry.category)?.title ?? "—") : entry.description) · \(Money.format(entry.amount))")
                    }
                    if movement.status == .imported { matchLine(movement) }
                }
                .padding(.leading, 54)
                .transition(.opacity.combined(with: .move(edge: .top)))
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
        .contentShape(Rectangle())
        .onTapGesture {
            Haptics.select()
            if movement.status == .new {
                // The inbox row carries the category guess and the match.
                reviewing = bank.inbox.first { $0.id == movement.id } ?? movement.asInbox
                return
            }
            withAnimation(.snappy) { expanded = open ? nil : movement.id }
        }
        .accessibilityElement(children: open ? .contain : .combine)
        .accessibilityHint(movement.status == .new ? "Opens it to import or dismiss" : open ? "Hides details" : "Shows details")
    }

    /// How the movement got its transaction, and the way back for a link.
    @ViewBuilder
    private func matchLine(_ movement: BankMovement) -> some View {
        let (text, symbol): (String, String) = switch movement.matchedBy {
        case "auto": ("Matched automatically", "sparkles")
        case "manual": ("Linked by you", "link")
        case "rule": ("By rule", "wand.and.stars")
        default: ("Imported", "square.and.arrow.down")
        }
        HStack(spacing: 10) {
            Label(text, systemImage: symbol).font(.app(12, .semibold)).foregroundStyle(Theme.ink2)
            Spacer(minLength: 0)
            if movement.canUnlink {
                Button {
                    withAnimation(.snappy) { bank.unlink(movement) }
                } label: {
                    Label("Unlink", systemImage: "arrow.uturn.backward")
                        .font(.app(12, .semibold))
                        .foregroundStyle(Theme.ink)
                        .padding(.horizontal, 12)
                        .frame(height: 30)
                        .background(Theme.well, in: Capsule())
                }
                .buttonStyle(.pressable)
                .accessibilityHint("Puts it back in To review")
            }
        }
        .padding(.top, 4)
    }

    @ViewBuilder
    private func badge(_ movement: BankMovement, category: Category?) -> some View {
        switch movement.status {
        case .imported:
            HStack(spacing: 4) {
                Circle().fill(Color.named(category?.color) ?? Theme.ink3).frame(width: 6, height: 6)
                Text(category?.title ?? "Imported")
                if movement.matchedBy == "auto" {
                    Image(systemName: "sparkles").font(.app(9, .bold)).accessibilityLabel("matched automatically")
                }
                if movement.matchedBy == "rule" { Text("· By rule") }
            }
        case .new:
            Text("to review")
                .font(.app(11, .bold))
                .foregroundStyle(Color(light: "#9A5B00", dark: "#F2B04A"))
                .padding(.horizontal, 7)
                .padding(.vertical, 2)
                .background(Color(light: "#FFF0D2", dark: "#3A2E12"), in: Capsule())
        case .dismissed:
            switch movement.matchedBy {
            case "transfer": Text("Transfer")
            case "rule": Text("dismissed · By rule")
            default: Text("dismissed")
            }
        }
    }

    private func detail(_ title: String, _ value: String) -> some View {
        HStack(alignment: .top) {
            Text(title).foregroundStyle(Theme.ink3).frame(width: 86, alignment: .leading)
            Text(value).foregroundStyle(Theme.ink2).textSelection(.enabled)
        }
        .font(.app(12, .medium))
    }
}

// MARK: Inbox

struct InboxView: View {
    @Environment(BankStore.self) private var bank
    @Environment(AppStore.self) private var store
    @State private var importing: InboxMovement?
    @State private var showDismissed = false

    var body: some View {
        let rows = showDismissed ? bank.dismissed : bank.inbox
        List {
            if rows.isEmpty {
                EmptyState(symbol: showDismissed ? "tray" : "checkmark.seal",
                           title: showDismissed ? "Nothing dismissed" : "All reviewed",
                           message: showDismissed ? "Dismissed movements show up here." : "New bank movements land here after each sync.")
                    .listRowBackground(Color.clear)
            }
            ForEach(rows) { movement in
                InboxRow(movement: movement, dismissed: showDismissed) { importing = movement }
                    .contentShape(Rectangle())
                    .onTapGesture {
                        Haptics.select()
                        importing = movement
                    }
                    .listRowBackground(Theme.surface)
                    .listRowSeparatorTint(Theme.line)
                    .swipeActions(edge: .trailing) {
                        if showDismissed {
                            Button { Task { await bank.setStatus([movement.id], to: .new) } } label: {
                                Label("Restore", systemImage: "arrow.uturn.backward")
                            }
                            .tint(Theme.violet)
                        } else {
                            Button(role: .destructive) { Task { await bank.setStatus([movement.id], to: .dismissed) } } label: {
                                Label("Dismiss", systemImage: "eye.slash")
                            }
                        }
                    }
                    .swipeActions(edge: .leading) {
                        if !showDismissed {
                            Button { importing = movement } label: { Label("Import", systemImage: "square.and.arrow.down") }
                                .tint(Theme.income)
                        }
                    }
            }
        }
        .listStyle(.insetGrouped)
        .scrollContentBackground(.hidden)
        .background(Theme.canvas)
        .navigationTitle(showDismissed ? "Dismissed" : "To review")
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Menu {
                    Picker("Show", selection: $showDismissed) {
                        Label("To review", systemImage: "tray.full").tag(false)
                        Label("Dismissed", systemImage: "eye.slash").tag(true)
                    }
                    if !showDismissed, !bank.inbox.isEmpty {
                        Button(role: .destructive) {
                            Task { await bank.setStatus(bank.inbox.map(\.id), to: .dismissed) }
                        } label: { Label("Dismiss all", systemImage: "eye.slash") }
                    }
                } label: { Image(systemName: "ellipsis.circle") }
            }
        }
        .refreshable { await showDismissed ? bank.loadDismissed() : bank.loadInbox() }
        .task(id: showDismissed) { await showDismissed ? bank.loadDismissed() : bank.loadInbox() }
        .sheet(item: $importing) { movement in
            ReviewSheet(movement: movement)
                .presentationDetents([.large])
                .presentationCornerRadius(34)
        }
    }
}

private struct InboxRow: View {
    @Environment(BankStore.self) private var bank
    @Environment(AppStore.self) private var store
    let movement: InboxMovement
    let dismissed: Bool
    let onImport: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 12) {
                ZStack {
                    Circle().fill(Bank.color(movement.aspspName).opacity(0.14))
                    Text(String(Bank.short(movement.aspspName).prefix(1)))
                        .font(.app(16, .bold)).foregroundStyle(Bank.color(movement.aspspName))
                }
                .frame(width: 42, height: 42)
                VStack(alignment: .leading, spacing: 3) {
                    Text(movement.payee).font(.app(15, .semibold)).lineLimit(movement.counterparty?.isEmpty == false ? 1 : 2)
                    if let memo = movement.memo {
                        Text(memo).font(.app(13)).foregroundStyle(Theme.ink2).lineLimit(1)
                    }
                    Text("\(Bank.short(movement.aspspName)) · \(DateFormatting.day(from: movement.date)?.formatted(.dateTime.day().month()) ?? movement.date)")
                        .font(.app(12, .medium)).foregroundStyle(Theme.ink3)
                }
                Spacer()
                VStack(alignment: .trailing, spacing: 2) {
                    Text(movement.amountText)
                        .font(.display(16, .semibold))
                        .foregroundStyle(movement.type == .earning ? Theme.income : Theme.ink)
                    if let foreign = movement.foreignText {
                        Text(foreign).font(.app(11, .semibold)).foregroundStyle(Theme.ink3)
                    }
                }
            }
            if !dismissed {
                HStack(spacing: 8) {
                    if let match = movement.match {
                        Button {
                            Task { await bank.link(movement, to: match) }
                        } label: {
                            Label("Same as “\(match.description.isEmpty ? (store.category(match.category)?.title ?? "entry") : match.description)”",
                                  systemImage: "link")
                                .lineLimit(1)
                                .font(.app(13, .semibold))
                                .foregroundStyle(Theme.onLime)
                                .padding(.horizontal, 12)
                                .frame(height: 34)
                                .background(Theme.lime, in: Capsule())
                        }
                        .buttonStyle(.borderless)
                    }
                    Button(action: onImport) {
                        HStack(spacing: 6) {
                            if let suggested = movement.suggestedCategory.flatMap(store.category) {
                                Text(suggested.emoji ?? "•")
                                Text("Import as \(suggested.title)").lineLimit(1)
                            } else {
                                Image(systemName: "square.and.arrow.down")
                                Text("Import")
                            }
                        }
                        .font(.app(13, .semibold))
                        .foregroundStyle(movement.match == nil ? Theme.onLime : Theme.ink)
                        .padding(.horizontal, 12)
                        .frame(height: 34)
                        .background(movement.match == nil ? Theme.lime : Theme.well, in: Capsule())
                    }
                    .buttonStyle(.borderless)
                    Spacer(minLength: 0)
                }
            }
        }
        .padding(.vertical, 6)
    }
}

/// One movement up close: amount, bank, date and the bank's text, with
/// everything that can be done about it. Import takes a category (preselected
/// from the last import of the same payee), description and tag; a dismissed
/// movement can only be restored.
private struct ReviewSheet: View {
    @Environment(BankStore.self) private var bank
    @Environment(AppStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    let movement: InboxMovement
    @State private var category: String?
    @State private var note = ""
    @State private var tag: String?
    @State private var saving = false
    /// Also make a rule out of what is chosen here.
    @State private var always = false

    private var dismissed: Bool { movement.status == .dismissed }
    /// What a rule would match on; the server wants three characters at least.
    private var pattern: String? {
        guard let text = movement.counterparty?.trimmingCharacters(in: .whitespacesAndNewlines), text.count >= 3 else { return nil }
        return text
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    VStack(spacing: 6) {
                        Text(movement.amountText)
                            .font(.display(40, .semibold))
                            .foregroundStyle(movement.type == .earning ? Theme.income : Theme.ink)
                        Text("\(Bank.short(movement.aspspName)) · \(DateFormatting.day(from: movement.date)?.formatted(date: .abbreviated, time: .omitted) ?? movement.date)")
                            .font(.app(13, .medium)).foregroundStyle(Theme.ink2)
                        if movement.eur == nil {
                            Text("Booked in \(movement.currency) with no exchange rate yet: the amount is imported as is.")
                                .font(.app(12, .medium)).foregroundStyle(Theme.expense)
                        } else if let original = movement.original {
                            Text("Paid \(original.text), imported in euros")
                                .font(.app(12, .medium)).foregroundStyle(Theme.ink3)
                        }
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.top, 8)

                    VStack(alignment: .leading, spacing: 4) {
                        Text("From the bank").font(.app(12, .medium)).foregroundStyle(Theme.ink3)
                        Text(movement.description.isEmpty ? "No description" : movement.description)
                            .font(.app(15)).foregroundStyle(Theme.ink)
                            .textSelection(.enabled)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .card(padding: 16)

                    if !dismissed { form }
                }
                .padding(.horizontal, Theme.pad)
                .padding(.bottom, 100)
            }
            .background(Theme.canvas)
            .navigationTitle(movement.payee)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) { Button("Cancel") { dismiss() } }
            }
            .safeAreaInset(edge: .bottom) {
                actions
                .padding(.horizontal, Theme.pad)
                .padding(.bottom, 8)
            }
            .onAppear {
                note = movement.payee
                category = movement.suggestedCategory
            }
        }
    }

    @ViewBuilder
    private var form: some View {
        if let match = movement.match {
            Button {
                run("Linked") { await bank.link(movement, to: match) }
            } label: {
                Label("Same as “\(match.description.isEmpty ? (store.category(match.category)?.title ?? "entry") : match.description)”",
                      systemImage: "link")
                    .lineLimit(1)
                    .font(.app(15, .medium)).foregroundStyle(Theme.ink)
                    .padding(.horizontal, 16).frame(height: 44)
                    .background(Theme.surface, in: Capsule())
            }
            .disabled(saving)
        }

        TextField("", text: $note, prompt: Text("Description").foregroundStyle(Theme.ink3))
            .font(.app(16))
            .padding(.horizontal, 18)
            .frame(height: 52)
            .background(Theme.surface, in: Capsule())

        Text("Category").font(.app(13, .semibold)).foregroundStyle(Theme.ink3)
        LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 10), count: 4), spacing: 14) {
            ForEach(store.categories(for: movement.type)) { item in
                let on = category == item.id
                Button {
                    Haptics.select()
                    category = item.id
                } label: {
                    VStack(spacing: 6) {
                        CategoryAvatar(category: item, size: 50)
                            .overlay(Circle().stroke(on ? Theme.lime : .clear, lineWidth: 3).padding(-3))
                        Text(item.title).font(.app(12, on ? .semibold : .medium))
                            .foregroundStyle(on ? Theme.ink : Theme.ink2).lineLimit(1)
                    }
                }
                .buttonStyle(.pressable)
            }
        }

        if !store.tags.isEmpty {
            Menu {
                Button("No tag") { tag = nil }
                ForEach(store.tags) { item in Button(item.name) { tag = item.id } }
            } label: {
                Label(store.tag(tag)?.name ?? "Add a tag", systemImage: "tag")
                    .font(.app(15, .medium)).foregroundStyle(Theme.ink)
                    .padding(.horizontal, 16).frame(height: 44)
                    .background(Theme.surface, in: Capsule())
            }
        }

        if let pattern {
            Toggle(isOn: $always) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Always do this for “\(pattern)”").font(.app(15, .medium)).foregroundStyle(Theme.ink)
                    if !store.isOnline {
                        Text("Rules need a connection").font(.app(12)).foregroundStyle(Theme.ink2)
                    }
                }
            }
            .tint(Theme.income)
            .disabled(!store.isOnline || saving)
            .padding(.horizontal, 18)
            .padding(.vertical, 12)
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: Theme.radius, style: .continuous))
            .onChange(of: store.isOnline) { _, online in if !online { always = false } }
        }
    }

    @ViewBuilder
    private var actions: some View {
        if dismissed {
            Button("Restore") {
                run("Back in To review") { await bank.setStatus([movement.id], to: .new); return true }
            }
            .buttonStyle(PrimaryButtonStyle())
            .disabled(saving)
        } else {
            HStack(spacing: 10) {
                Button("Dismiss") {
                    run("Dismissed", rule: .dismiss) { await bank.setStatus([movement.id], to: .dismissed); return true }
                }
                .buttonStyle(PrimaryButtonStyle(fill: Theme.surface, ink: Theme.ink))
                .disabled(saving)
                Button {
                    guard let category else { return }
                    run("Imported", rule: .import) {
                        await bank.importMovement(movement, category: category,
                                                  description: note.trimmingCharacters(in: .whitespaces), tag: tag)
                    }
                } label: {
                    if saving { ProgressView().tint(Theme.onLime) } else { Text("Import") }
                }
                .buttonStyle(PrimaryButtonStyle())
                .disabled(category == nil || saving)
            }
        }
    }

    private func run(_ message: String, rule: BankRule.Action? = nil, _ action: @escaping () async -> Bool) {
        saving = true
        Task {
            guard await action() else {
                saving = false
                return
            }
            var text: String? = message
            if let rule, always, let pattern { text = await saveRule(rule, pattern: pattern) }
            saving = false
            // nil: the rule failed and its error is already showing.
            if let text { store.show(.success(text)) }
            dismiss()
        }
    }

    /// After the movement itself is done, so the rule's count is about the others.
    private func saveRule(_ action: BankRule.Action, pattern: String) async -> String? {
        await bank.settled()
        guard let applied = await PlanningAPI.createRule(pattern: pattern, type: movement.type, action: action,
                                                         category: action == .import ? category : nil,
                                                         tag: action == .import ? tag : nil) else { return nil }
        guard applied > 0 else { return "Rule saved" }
        // Our own change is not announced back to us.
        Task {
            await bank.changed()
            await store.reloadTransactions()
        }
        return "Rule saved, \(applied) more handled"
    }
}

/// Home: bank balance and what's waiting in the inbox. Hidden when the
/// server has no bank feeds or no account is linked yet.
struct BankCard: View {
    @Environment(BankStore.self) private var bank
    @Environment(Router.self) private var router

    var body: some View {
        if bank.availability == .on, let status = bank.status, !status.accounts.isEmpty {
            Button { Haptics.tap(); router.showBank = true } label: {
                HStack(spacing: 14) {
                    HStack(spacing: -10) {
                        ForEach(status.banks.prefix(3), id: \.self) { name in
                            Circle().fill(Bank.color(name))
                                .overlay(Text(String(Bank.short(name).prefix(1))).font(.app(14, .bold)).foregroundStyle(.white))
                                .overlay(Circle().stroke(Theme.surface, lineWidth: 2))
                                .frame(width: 34, height: 34)
                        }
                    }
                    VStack(alignment: .leading, spacing: 2) {
                        Text("In the bank").font(.app(13, .medium)).foregroundStyle(Theme.ink2)
                        Text(Money.format(status.euroBalance)).font(.display(20, .semibold)).foregroundStyle(Theme.ink)
                            .lineLimit(1).minimumScaleFactor(0.7)
                    }
                    Spacer(minLength: 6)
                    if status.inbox > 0 {
                        Text("\(status.inbox) to review")
                            .font(.app(13, .bold))
                            .lineLimit(1)
                            .fixedSize()
                            .foregroundStyle(Theme.onLime)
                            .padding(.horizontal, 12)
                            .frame(height: 30)
                            .background(Theme.lime, in: Capsule())
                    } else if !status.consentWarnings.isEmpty {
                        Image(systemName: "exclamationmark.circle.fill").foregroundStyle(Color(light: "#D98A1C", dark: "#F2B04A"))
                    }
                    Image(systemName: "chevron.right").font(.app(13, .semibold)).foregroundStyle(Theme.ink3)
                }
                .card(padding: 16)
            }
            .buttonStyle(.pressable)
        }
    }
}
