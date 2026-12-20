import SwiftUI

/// Add or edit a holding. New ones start with a search (ISIN, ticker or
/// name) that picks the listing to price it from; "Enter manually" skips it
/// and asks for a price instead. Saves straight to the server.
struct HoldingEditor: View {
    @Environment(\.dismiss) private var dismiss
    @State private var store = InvestmentsStore.shared
    let original: Holding?

    private enum Step { case search, form }
    private enum Field: Hashable { case search, broker, name, isin, quantity, avg, manual }

    /// What the holding is priced from.
    private struct Listing: Equatable {
        var symbol: String
        var name: String?
        var exchange: String?
        var price: Double?
        var currency: String?
        var priceEur: Double?
    }

    @State private var step: Step
    @State private var query: String
    @State private var results: [LookupResult] = []
    @State private var searching = false
    @State private var searchError: String?
    @State private var listing: Listing?
    @State private var broker: String
    @State private var customBroker = false
    @State private var name: String
    @State private var isin: String
    @State private var quantity: String
    @State private var avgPrice: String
    @State private var manualPrice: String
    @State private var busy = false
    @State private var confirmDelete = false
    @FocusState private var focus: Field?

    init(original: Holding?, initialQuery: String = "") {
        self.original = original
        _step = State(initialValue: original == nil ? .search : .form)
        _query = State(initialValue: initialQuery)
        _listing = State(initialValue: original?.symbol.map {
            Listing(symbol: $0, price: original?.price, currency: original?.priceCurrency,
                    priceEur: original?.priceSource == .quote ? original?.priceEur : nil)
        })
        _broker = State(initialValue: original?.broker ?? InvestmentsStore.shared.brokerChoices.first ?? "Trade Republic")
        _name = State(initialValue: original?.name ?? "")
        _isin = State(initialValue: original?.isin ?? "")
        _quantity = State(initialValue: original.map { Quantity.text($0.quantity) } ?? "")
        _avgPrice = State(initialValue: original?.avgPrice.map { Quantity.text($0, decimals: 4) } ?? "")
        _manualPrice = State(initialValue: original?.manualPrice.map { Quantity.text($0, decimals: 4) } ?? "")
    }

    private var isNew: Bool { original == nil }

    var body: some View {
        VStack(spacing: 0) {
            topBar
            ScrollView {
                VStack(spacing: 14) {
                    switch step {
                    case .search: searchContent
                    case .form: formContent
                    }
                }
                .padding(.horizontal, Theme.pad)
                .padding(.bottom, 16)
                .animation(.snappy, value: results)
            }
            .scrollDismissesKeyboard(.interactively)
            bottomButton
                .padding(.horizontal, Theme.pad)
                .padding(.bottom, 8)
        }
        .background(Theme.canvas)
        .presentationCornerRadius(30)
        .task(id: query) { await search() }
        .onAppear { if step == .search { focus = .search } }
        .confirmationDialog("Delete \(original?.name ?? "")?", isPresented: $confirmDelete, titleVisibility: .visible) {
            Button("Delete", role: .destructive) {
                guard let original else { return }
                Task {
                    busy = true
                    if await store.delete(original) {
                        Haptics.success()
                        AppStore.shared.show(.success("Investment deleted"))
                        dismiss()
                    }
                    busy = false
                }
            }
        } message: {
            Text("It comes off the portfolio and net worth from today.")
        }
    }

    // MARK: Chrome

    private var title: String {
        switch (step, isNew) {
        case (.search, true), (.form, true): return "Add investment"
        case (.search, false): return "Change listing"
        case (.form, false): return "Edit investment"
        }
    }

    private var topBar: some View {
        HStack(spacing: 12) {
            if step == .form, isNew {
                Button { withAnimation(.snappy) { step = .search }; focus = .search } label: {
                    RoundIcon(symbol: "chevron.left", size: 36, fill: Theme.well)
                }
                .accessibilityLabel("Back to search")
            } else if step == .search, !isNew {
                Button { withAnimation(.snappy) { step = .form } } label: {
                    RoundIcon(symbol: "chevron.left", size: 36, fill: Theme.well)
                }
                .accessibilityLabel("Back")
            }
            Text(title).font(.app(22, .semibold))
            Spacer()
            Button { dismiss() } label: { RoundIcon(symbol: "xmark", size: 36, fill: Theme.well) }
                .accessibilityLabel("Close")
        }
        .padding(.horizontal, Theme.pad)
        .padding(.top, 22)
        .padding(.bottom, 12)
    }

    @ViewBuilder
    private var bottomButton: some View {
        switch step {
        case .search:
            Button {
                Haptics.tap()
                enterManually()
            } label: {
                Label("Enter manually", systemImage: "square.and.pencil")
                    .font(.app(16, .semibold))
                    .foregroundStyle(Theme.ink)
                    .frame(maxWidth: .infinity, minHeight: 54)
                    .background(Theme.surface, in: Capsule())
            }
            .buttonStyle(.pressable)
        case .form:
            Button(action: save) {
                if busy { ProgressView().tint(Theme.onLime) } else { Text(isNew ? "Add investment" : "Save") }
            }
            .buttonStyle(PrimaryButtonStyle())
            .disabled(draft == nil || busy)
        }
    }

    // MARK: Search

    private var trimmedQuery: String { query.trimmingCharacters(in: .whitespaces) }
    private var queryIsISIN: Bool { HoldingDraft.isValidISIN(trimmedQuery.uppercased()) }

    @ViewBuilder
    private var searchContent: some View {
        HStack(spacing: 10) {
            Image(systemName: "magnifyingglass").foregroundStyle(Theme.ink3)
            TextField("", text: $query, prompt: Text("ISIN, ticker or name").foregroundStyle(Theme.ink3))
                .font(.app(17, .medium))
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .submitLabel(.search)
                .focused($focus, equals: .search)
            if searching {
                ProgressView().controlSize(.small)
            } else if !query.isEmpty {
                Button { query = "" } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(Theme.ink3) }
                    .accessibilityLabel("Clear")
            }
        }
        .padding(.horizontal, 16)
        .frame(height: 52)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))

        if trimmedQuery.count < 2 {
            hint
        } else if let searchError {
            EmptyState(symbol: "wifi.slash", title: "Search failed", message: searchError).card()
        } else if results.isEmpty, !searching {
            EmptyState(symbol: "questionmark.circle", title: "No listing found",
                       message: "Try the ISIN from your broker's app, or enter it manually with a price.")
                .card()
        } else if !results.isEmpty {
            VStack(spacing: 0) {
                ForEach(Array(results.enumerated()), id: \.element.id) { index, result in
                    if index > 0 { Divider().padding(.leading, 16) }
                    Button { pick(result) } label: { resultRow(result) }
                        .buttonStyle(.plain)
                }
            }
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: Theme.radius, style: .continuous))
            Text("Euro listings first: they need no currency conversion.")
                .font(.app(12, .medium)).foregroundStyle(Theme.ink3)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 4)
        }
    }

    private var hint: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Find the fund").font(.app(17, .semibold))
            Text("Type the ISIN from Trade Republic or Degiro (e.g. IE00BK5BQT80), a ticker like VWCE, or part of the name. Finance prices it from the listing you pick.")
                .font(.app(14)).foregroundStyle(Theme.ink2)
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .card(padding: 18)
    }

    private func resultRow(_ r: LookupResult) -> some View {
        HStack(alignment: .center, spacing: 12) {
            VStack(alignment: .leading, spacing: 3) {
                Text(r.name).font(.app(15, .semibold)).foregroundStyle(Theme.ink)
                    .lineLimit(2).multilineTextAlignment(.leading)
                Text([r.symbol, r.exchange].compactMap { $0 }.joined(separator: " · "))
                    .font(.app(13, .medium)).foregroundStyle(Theme.ink2).lineLimit(1)
            }
            Spacer(minLength: 8)
            VStack(alignment: .trailing, spacing: 3) {
                if let price = r.price {
                    Text(InvestmentFormat.price(price, currency: r.currency))
                        .font(.display(15, .semibold)).foregroundStyle(Theme.ink)
                    if (r.currency ?? "EUR") != "EUR", let eur = r.priceEur {
                        Text(InvestmentFormat.price(eur, currency: "EUR")).font(.display(12, .medium)).foregroundStyle(Theme.ink3)
                    }
                } else {
                    Text("No price").font(.app(13, .medium)).foregroundStyle(Theme.ink3)
                }
            }
            .fixedSize()
            Image(systemName: "chevron.right").font(.app(12, .semibold)).foregroundStyle(Theme.ink3)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
        .contentShape(Rectangle())
    }

    private func search() async {
        let q = trimmedQuery
        searchError = nil
        guard step == .search, q.count >= 2 else { results = []; searching = false; return }
        try? await Task.sleep(for: .milliseconds(400))
        guard !Task.isCancelled else { return }
        searching = true
        defer { if !Task.isCancelled { searching = false } }
        do {
            let found = try await store.lookup(q)
            guard !Task.isCancelled else { return }
            results = found
        } catch {
            guard !Task.isCancelled, (error as? URLError)?.code != .cancelled else { return }
            results = []
            searchError = AppStore.isNetwork(error) ? "Searching needs a connection." : error.localizedDescription
        }
    }

    private func pick(_ r: LookupResult) {
        Haptics.select()
        listing = Listing(symbol: r.symbol, name: r.name, exchange: r.exchange, price: r.price, currency: r.currency, priceEur: r.priceEur)
        if isNew || name.isEmpty { name = r.name }
        if queryIsISIN { isin = trimmedQuery.uppercased() }
        manualPrice = ""
        withAnimation(.snappy) { step = .form }
        if quantity.isEmpty { focus = .quantity } else { focus = nil }
    }

    private func enterManually() {
        listing = nil
        if queryIsISIN { isin = trimmedQuery.uppercased() }
        else if name.isEmpty, trimmedQuery.count >= 2 { name = trimmedQuery }
        withAnimation(.snappy) { step = .form }
        focus = name.isEmpty ? .name : .quantity
    }

    // MARK: Form

    @ViewBuilder
    private var formContent: some View {
        listingCard

        field("Broker") {
            if customBroker {
                input("e.g. Fineco", text: $broker, field: .broker)
            } else {
                Menu {
                    ForEach(store.brokerChoices, id: \.self) { choice in
                        Button { broker = choice } label: {
                            if choice == broker { Label(choice, systemImage: "checkmark") } else { Text(choice) }
                        }
                    }
                    Divider()
                    Button { customBroker = true; broker = ""; focus = .broker } label: { Label("Other…", systemImage: "plus") }
                } label: {
                    HStack {
                        Text(broker.isEmpty ? "Choose" : broker).foregroundStyle(broker.isEmpty ? Theme.ink3 : Theme.ink)
                        Spacer()
                        Image(systemName: "chevron.up.chevron.down").font(.app(13, .semibold)).foregroundStyle(Theme.ink3)
                    }
                    .font(.app(17, .medium))
                    .padding(.horizontal, 16)
                    .frame(height: 52)
                    .background(Theme.well, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                }
            }
        }

        field("Name") {
            input("e.g. Vanguard FTSE All-World", text: $name, field: .name)
        }

        field("ISIN", note: isinInvalid ? "An ISIN is 12 characters: 2 letters, 9 letters or digits, 1 digit." : "Optional: merges the same fund across brokers.",
              noteTint: isinInvalid ? Theme.expense : Theme.ink3) {
            input("e.g. IE00BK5BQT80", text: Binding(get: { isin }, set: { isin = String($0.uppercased().filter { $0.isLetter || $0.isNumber }.prefix(12)) }),
                  field: .isin, caps: true)
        }

        HStack(alignment: .top, spacing: 12) {
            field("Quantity") {
                input("0", text: Binding(get: { quantity }, set: { quantity = Quantity.clean($0) }), field: .quantity, decimal: true)
            }
            field("Avg. buy price") {
                euroInput("Optional", text: $avgPrice, field: .avg)
            }
        }

        if listing == nil {
            field("Price per share", note: "No listing: the value uses this price until you change it.") {
                euroInput("0,00", text: $manualPrice, field: .manual)
            }
        }

        if let value = previewValue {
            HStack {
                Text("Worth today").font(.app(14, .medium)).foregroundStyle(Theme.ink2)
                Spacer()
                Text(Money.format(value)).font(.display(17, .semibold)).foregroundStyle(Theme.ink)
                    .contentTransition(.numericText(value: value))
            }
            .padding(.horizontal, 4)
        }

        if !isNew {
            Button(role: .destructive) { confirmDelete = true } label: {
                Label("Delete investment", systemImage: "trash")
                    .font(.app(16, .semibold))
                    .foregroundStyle(Theme.expense)
                    .frame(maxWidth: .infinity, minHeight: 52)
                    .background(Theme.surface, in: Capsule())
            }
            .buttonStyle(.pressable)
            .padding(.top, 4)
        }
    }

    @ViewBuilder
    private var listingCard: some View {
        HStack(spacing: 12) {
            if let listing {
                VStack(alignment: .leading, spacing: 3) {
                    Text("Priced from").font(.app(12, .semibold)).foregroundStyle(Theme.ink3)
                    Text([listing.symbol, listing.exchange].compactMap { $0 }.joined(separator: " · "))
                        .font(.app(16, .semibold)).foregroundStyle(Theme.ink)
                    if let price = listing.price {
                        let eur = (listing.currency ?? "EUR") != "EUR" ? listing.priceEur.map { " · \(InvestmentFormat.price($0, currency: "EUR"))" } ?? "" : ""
                        Text("\(InvestmentFormat.price(price, currency: listing.currency))\(eur)")
                            .font(.app(13, .medium)).foregroundStyle(Theme.ink2)
                    }
                }
            } else {
                VStack(alignment: .leading, spacing: 3) {
                    Text("Entered manually").font(.app(16, .semibold)).foregroundStyle(Theme.ink)
                    Text("No listing to price it from").font(.app(13, .medium)).foregroundStyle(Theme.ink2)
                }
            }
            Spacer()
            Button {
                Haptics.tap()
                if !isNew, query.isEmpty { query = isin.isEmpty ? name : isin }
                withAnimation(.snappy) { step = .search }
                focus = .search
            } label: {
                Text(listing == nil ? "Find listing" : "Change")
                    .font(.app(14, .semibold))
                    .foregroundStyle(Theme.ink)
                    .padding(.horizontal, 14)
                    .frame(height: 34)
                    .background(Theme.well, in: Capsule())
            }
            .buttonStyle(.pressable)
        }
        .card(padding: 16)
    }

    private func field<Content: View>(_ label: String, note: String? = nil, noteTint: Color = Theme.ink3,
                                      @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(label).font(.app(13, .semibold)).foregroundStyle(Theme.ink2)
            content()
            if let note { Text(note).font(.app(12)).foregroundStyle(noteTint).fixedSize(horizontal: false, vertical: true) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .card(padding: 16)
    }

    private func input(_ prompt: String, text: Binding<String>, field: Field, decimal: Bool = false, caps: Bool = false) -> some View {
        TextField("", text: text, prompt: Text(prompt).foregroundStyle(Theme.ink3))
            .font(decimal ? .display(17, .medium) : .app(17, .medium))
            .keyboardType(decimal ? .decimalPad : .default)
            .textInputAutocapitalization(caps ? .characters : .words)
            .autocorrectionDisabled(caps || decimal)
            .focused($focus, equals: field)
            .padding(.horizontal, 16)
            .frame(height: 52)
            .background(Theme.well, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
    }

    private func euroInput(_ prompt: String, text: Binding<String>, field: Field) -> some View {
        HStack(spacing: 6) {
            Text("€").foregroundStyle(Theme.ink3)
            TextField("", text: Binding(get: { text.wrappedValue }, set: { text.wrappedValue = Quantity.clean($0, decimals: 4) }),
                      prompt: Text(prompt).foregroundStyle(Theme.ink3))
                .keyboardType(.decimalPad)
                .focused($focus, equals: field)
        }
        .font(.display(17, .medium))
        .padding(.horizontal, 16)
        .frame(height: 52)
        .background(Theme.well, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
    }

    // MARK: Saving

    private var isinInvalid: Bool { !isin.isEmpty && !HoldingDraft.isValidISIN(isin) }

    private var previewValue: Double? {
        guard let qty = Quantity.parse(quantity), qty > 0 else { return nil }
        let price = listing == nil ? Quantity.parse(manualPrice) : listing?.priceEur
        return price.map { (qty * $0 * 100).rounded() / 100 }
    }

    /// Nil while something required is missing or invalid.
    private var draft: HoldingDraft? {
        let b = broker.trimmingCharacters(in: .whitespacesAndNewlines)
        let n = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !b.isEmpty, !n.isEmpty, !isinInvalid, let qty = Quantity.parse(quantity) else { return nil }
        let avg = avgPrice.isEmpty ? nil : Quantity.parse(avgPrice)
        if !avgPrice.isEmpty, avg == nil { return nil }
        let manual = listing == nil && !manualPrice.isEmpty ? Quantity.parse(manualPrice) : nil
        if listing == nil, !manualPrice.isEmpty, manual == nil { return nil }
        var d = HoldingDraft(broker: b, name: n, isin: isin.isEmpty ? nil : isin, symbol: listing?.symbol, quantity: qty,
                             avgPrice: avg, manualPrice: manual)
        // An unchanged listing is left out, so the server keeps its quote.
        if let original, original.symbol == d.symbol { d.sendsSymbol = false }
        return d
    }

    private func save() {
        guard let draft else { return }
        focus = nil
        busy = true
        Task {
            if await store.save(draft, id: original?.id) {
                Haptics.success()
                AppStore.shared.show(.success(isNew ? "Investment added" : "Investment saved"))
                dismiss()
            }
            busy = false
        }
    }
}
