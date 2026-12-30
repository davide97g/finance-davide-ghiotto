import SwiftUI

/// Two steps, like a payments app: amount on a big keypad, then the details.
/// Editing opens straight on the details; tapping the amount goes back.
struct ComposerView: View {
    @Environment(AppStore.self) private var store
    @Environment(\.dismiss) private var dismiss

    let composer: Composer

    enum Step { case amount, details }

    @State private var step: Step
    @State private var type: TransactionType
    @State private var amountText: String
    @State private var categoryId: String?
    @State private var note: String
    @State private var date: Date
    @State private var tagId: String?
    @State private var repeatMonthly = false
    @State private var saving = false
    /// uid of who paid; nil is shared.
    @State private var paidBy: String?
    /// The parts while splitting; nil when it is one category.
    @State private var parts: [SplitPart]?
    @FocusState private var noteFocused: Bool
    @FocusState private var partFocused: String?

    init(composer: Composer) {
        self.composer = composer
        let t = composer.editing
        _step = State(initialValue: t == nil && !composer.startOnDetails ? .amount : .details)
        _type = State(initialValue: t?.type ?? composer.type)
        _amountText = State(initialValue: t.map { Keypad.text(for: $0.amount) } ?? (composer.startOnDetails ? "42,5" : ""))
        _categoryId = State(initialValue: t?.category)
        _note = State(initialValue: t?.description ?? "")
        _date = State(initialValue: t?.day ?? .now)
        _tagId = State(initialValue: t?.tag)
        _paidBy = State(initialValue: t == nil ? AppStore.shared.user?.uid : t?.paidBy)
        #if DEBUG
        // Simulator screenshots: `-composer details -composerSplit 1`.
        if t == nil, UserDefaults.standard.bool(forKey: "composerSplit") {
            _parts = State(initialValue: [SplitPart(id: "c1"), SplitPart(id: "c6", text: "12,9")])
        }
        #endif
    }

    private var amount: Double { Keypad.value(of: amountText) }
    private var isEditing: Bool { composer.editing != nil }
    /// A part of an earlier split is edited on its own.
    private var canSplit: Bool { type == .expense && composer.editing?.splitId == nil }
    private var isSplitting: Bool { canSplit && parts != nil }
    private var partAmounts: [Double] {
        guard let parts, !parts.isEmpty else { return [] }
        return SplitMath.amounts(total: amount, others: parts.dropFirst().map { Keypad.value(of: $0.text) })
    }
    private var canSave: Bool {
        guard amount > 0, !saving else { return false }
        return isSplitting ? SplitMath.isValid(total: amount, amounts: partAmounts) : categoryId != nil
    }

    var body: some View {
        ZStack {
            Theme.canvas.ignoresSafeArea()
            switch step {
            case .amount:
                amountStep.transition(.asymmetric(insertion: .move(edge: .leading), removal: .move(edge: .leading)).combined(with: .opacity))
            case .details:
                detailsStep.transition(.asymmetric(insertion: .move(edge: .trailing), removal: .move(edge: .trailing)).combined(with: .opacity))
            }
        }
        .animation(.smooth(duration: 0.35), value: step)
        .interactiveDismissDisabled(saving)
    }

    // MARK: Step 1 — amount

    private var amountStep: some View {
        VStack(spacing: 0) {
            HStack {
                Button { dismiss() } label: { RoundIcon(symbol: "xmark", size: 44, fill: Theme.surface) }
                Spacer()
                typeToggle
                Spacer()
                Color.clear.frame(width: 44, height: 44)
            }
            .padding(.horizontal, Theme.pad)
            .padding(.top, 18)

            Spacer(minLength: 12)

            VStack(spacing: 10) {
                amountDisplay
                Text(type == .expense ? "How much did you spend?" : "How much came in?")
                    .font(.app(15, .medium))
                    .foregroundStyle(Theme.ink2)
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, 30)
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: 32, style: .continuous))
            .padding(.horizontal, Theme.pad)

            Spacer(minLength: 12)

            HStack(spacing: 8) {
                ForEach([5, 10, 20, 50, 100], id: \.self) { n in
                    Button {
                        Haptics.tap()
                        amountText = Keypad.text(for: amount + Double(n))
                    } label: {
                        Text("+\(n)")
                            .font(.app(15, .semibold))
                            .foregroundStyle(Theme.ink)
                            .frame(maxWidth: .infinity, minHeight: 38)
                            .background(Theme.surface, in: Capsule())
                    }
                    .buttonStyle(.pressable)
                }
            }
            .padding(.horizontal, Theme.pad)

            Keypad(text: $amountText)
                .padding(.horizontal, Theme.pad)
                .padding(.top, 14)

            Button {
                Haptics.tap()
                step = .details
            } label: {
                Text(isEditing ? "Done" : "Continue")
            }
            .buttonStyle(PrimaryButtonStyle())
            .disabled(amount <= 0)
            .padding(.horizontal, Theme.pad)
            .padding(.top, 14)
            .padding(.bottom, 8)
        }
    }

    private var typeToggle: some View {
        HStack(spacing: 4) {
            ForEach(TransactionType.allCases) { option in
                Button {
                    guard type != option else { return }
                    Haptics.select()
                    withAnimation(.snappy) {
                        type = option
                        parts = nil
                        if let id = categoryId, store.category(id)?.type != option { categoryId = nil }
                    }
                } label: {
                    Text(option.label)
                        .font(.app(15, .semibold))
                        .foregroundStyle(type == option ? Theme.onLime : Theme.ink2)
                        .padding(.horizontal, 18)
                        .frame(height: 38)
                        .background {
                            if type == option { Capsule().fill(Theme.lime) }
                        }
                }
                .buttonStyle(.plain)
            }
        }
        .padding(4)
        .background(Theme.surface, in: Capsule())
    }

    private var amountDisplay: some View {
        let parts = amountText.split(separator: ",", maxSplits: 1, omittingEmptySubsequences: false).map(String.init)
        let whole = Keypad.grouped(parts.first.flatMap { $0.isEmpty ? nil : $0 } ?? "0")
        let hasComma = amountText.contains(",")
        let cents = parts.count > 1 ? parts[1] : ""
        return HStack(alignment: .firstTextBaseline, spacing: 0) {
            Text(type == .expense ? "−" : "+").foregroundStyle(Theme.ink3)
            Text("€").font(.display(34, .semibold)).foregroundStyle(Theme.ink3).padding(.trailing, 4)
            Text(whole).foregroundStyle(amountText.isEmpty ? Theme.ink3 : Theme.ink)
            if hasComma {
                Text(",\(cents)").foregroundStyle(Theme.ink)
            }
            BlinkingCursor().frame(width: 3, height: 46).padding(.leading, 3).alignmentGuide(.firstTextBaseline) { $0[.bottom] - 6 }
            if !hasComma {
                Text(",00").foregroundStyle(Theme.ink3.opacity(0.6))
            }
        }
        .font(.display(54, .semibold))
        .tracking(-1.4)
        .lineLimit(1)
        .minimumScaleFactor(0.5)
        .padding(.horizontal, 20)
        .contentTransition(.numericText())
        .animation(.snappy(duration: 0.18), value: amountText)
    }

    // MARK: Step 2 — details

    private var detailsStep: some View {
        VStack(spacing: 0) {
            HStack {
                Button {
                    Haptics.tap()
                    noteFocused = false
                    partFocused = nil
                    step = .amount
                } label: { RoundIcon(symbol: "chevron.left", size: 44) }
                Spacer()
                Text(isEditing ? "Edit \(type.label.lowercased())" : "New \(type.label.lowercased())")
                    .font(.app(18, .semibold))
                Spacer()
                Button { dismiss() } label: { RoundIcon(symbol: "xmark", size: 44) }
            }
            .padding(.horizontal, Theme.pad)
            .padding(.top, 18)
            .padding(.bottom, 12)

            ScrollView {
                VStack(spacing: 14) {
                    amountSummary
                    categoryGrid
                    detailsCard
                    if isEditing { deleteButton }
                }
                .padding(.horizontal, Theme.pad)
                .padding(.bottom, 20)
            }
            .scrollDismissesKeyboard(.interactively)
            .scrollIndicators(.hidden)

            Button(action: save) {
                if saving { ProgressView().tint(Theme.onLime) }
                else { Text(isEditing ? "Save changes" : "Add \(type.label.lowercased())") }
            }
            .buttonStyle(PrimaryButtonStyle())
            .disabled(!canSave)
            .padding(.horizontal, Theme.pad)
            .padding(.top, 10)
            .padding(.bottom, 8)
            .background(Theme.canvas)
        }
    }

    private var amountSummary: some View {
        Button {
            Haptics.tap()
            noteFocused = false
            step = .amount
        } label: {
            HStack {
                VStack(alignment: .leading, spacing: 4) {
                    Text(type == .expense ? "You spent" : "You received")
                        .font(.app(14, .medium)).foregroundStyle(Theme.ink2)
                    AmountView(value: amount, size: 32)
                }
                Spacer()
                RoundIcon(symbol: "pencil", size: 40, fill: Theme.well, tint: Theme.ink2)
            }
            .card()
        }
        .buttonStyle(.pressable)
    }

    private var categoryGrid: some View {
        let options = store.categories(for: type)
        return VStack(alignment: .leading, spacing: 14) {
            HStack {
                Text("Category").font(.app(15, .semibold)).foregroundStyle(Theme.ink)
                Spacer()
                if canSplit, options.count >= 2 { splitButton }
            }
            if options.isEmpty {
                Text("No \(type.label.lowercased()) categories yet. Add them from the web app.")
                    .font(.app(14)).foregroundStyle(Theme.ink2)
            }
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 6), count: 4), spacing: 14) {
                ForEach(options) { category in
                    let selected = isSplitting ? parts?.contains { $0.id == category.id } == true : categoryId == category.id
                    Button {
                        Haptics.select()
                        withAnimation(.snappy(duration: 0.2)) {
                            if isSplitting { togglePart(category.id) } else { categoryId = category.id }
                        }
                    } label: {
                        VStack(spacing: 7) {
                            CategoryAvatar(category: category, size: 52)
                                .overlay(Circle().stroke(selected ? Theme.ink : .clear, lineWidth: 2.5).padding(-4))
                                .overlay(alignment: .bottomTrailing) {
                                    if selected {
                                        Image(systemName: "checkmark")
                                            .font(.app(10, .heavy))
                                            .foregroundStyle(Theme.onLime)
                                            .frame(width: 20, height: 20)
                                            .background(Theme.lime, in: Circle())
                                            .offset(x: 4, y: 4)
                                            .transition(.scale)
                                    }
                                }
                            Text(category.title)
                                .font(.app(12, selected ? .semibold : .medium))
                                .foregroundStyle(selected ? Theme.ink : Theme.ink2)
                                .lineLimit(1)
                                .minimumScaleFactor(0.8)
                        }
                        .frame(maxWidth: .infinity)
                        .padding(.top, 4)
                    }
                    .buttonStyle(.pressable)
                    .accessibilityAddTraits(selected ? .isSelected : [])
                }
            }
            if isSplitting { partsList }
        }
        .card()
    }

    // MARK: Split

    private var splitButton: some View {
        Button {
            Haptics.select()
            partFocused = nil
            withAnimation(.snappy) {
                if let current = parts {
                    categoryId = current.first?.id ?? categoryId
                    parts = nil
                } else {
                    parts = categoryId.map { [SplitPart(id: $0)] } ?? []
                    repeatMonthly = false
                }
            }
        } label: {
            Label("Split", systemImage: "arrow.triangle.branch")
                .font(.app(13, .semibold))
                .foregroundStyle(isSplitting ? Theme.onLime : Theme.ink)
                .padding(.horizontal, 12)
                .frame(height: 32)
                .background(isSplitting ? Theme.lime : Theme.well, in: Capsule())
        }
        .buttonStyle(.pressable)
        .accessibilityAddTraits(isSplitting ? .isSelected : [])
    }

    private func togglePart(_ id: String) {
        if let index = parts?.firstIndex(where: { $0.id == id }) {
            parts?.remove(at: index)
        } else {
            parts?.append(SplitPart(id: id))
        }
    }

    @ViewBuilder
    private var partsList: some View {
        let current = parts ?? []
        VStack(alignment: .leading, spacing: 0) {
            Divider().overlay(Theme.line).padding(.bottom, 8)
            if current.count < 2 {
                Text("Choose two or more categories, then type how much went to each.").font(.app(14)).foregroundStyle(Theme.ink2).padding(.vertical, 8)
            } else {
                let amounts = partAmounts
                ForEach(Array(current.enumerated()), id: \.element.id) { index, part in
                    HStack(spacing: 12) {
                        CategoryAvatar(category: store.category(part.id), size: 34)
                        VStack(alignment: .leading, spacing: 1) {
                            Text(store.category(part.id)?.title ?? "—").font(.app(15, .medium)).foregroundStyle(Theme.ink).lineLimit(1)
                            if index == 0 { Text("What remains").font(.app(12)).foregroundStyle(Theme.ink2) }
                        }
                        Spacer(minLength: 8)
                        if index == 0 {
                            Text(Money.format(amounts[0])).font(.display(16, .semibold))
                                .foregroundStyle(amounts[0] > 0 ? Theme.ink : Theme.expense)
                        } else {
                            partField(part.id)
                        }
                    }
                    .frame(minHeight: 50)
                }
                if let first = amounts.first, first <= 0 {
                    Text("The parts add up to more than \(Money.format(amount)).")
                        .font(.app(12, .medium)).foregroundStyle(Theme.expense).padding(.top, 4)
                }
            }
        }
    }

    private func partField(_ id: String) -> some View {
        HStack(spacing: 4) {
            Text("€").foregroundStyle(Theme.ink3)
            TextField("", text: Binding(
                get: { parts?.first { $0.id == id }?.text ?? "" },
                set: { text in
                    guard let index = parts?.firstIndex(where: { $0.id == id }) else { return }
                    parts?[index].text = Keypad.clean(text)
                }), prompt: Text("0,00").foregroundStyle(Theme.ink3))
                .keyboardType(.decimalPad)
                .multilineTextAlignment(.trailing)
                .focused($partFocused, equals: id)
                .accessibilityLabel("Amount for \(store.category(id)?.title ?? "category")")
        }
        .font(.display(16, .semibold))
        .padding(.horizontal, 12)
        .frame(width: 124, height: 40)
        .background(Theme.well, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
    }

    // MARK: Details

    /// Who paid: each member, or shared.
    private var payerRow: some View {
        row("person.2") {
            HStack(spacing: 8) {
                Text(type == .expense ? "Paid by" : "Received by").foregroundStyle(Theme.ink)
                Spacer(minLength: 4)
                ScrollView(.horizontal) {
                    HStack(spacing: 8) {
                        ForEach(store.members) { member in payerChip(member.name, member.uid) }
                        payerChip("Shared", nil)
                    }
                }
                .scrollIndicators(.hidden)
                .defaultScrollAnchor(.trailing)
                .fixedSize(horizontal: store.members.count <= 2, vertical: true)
            }
        }
    }

    private func payerChip(_ title: String, _ uid: String?) -> some View {
        // A payer who left the household reads as shared, but is kept unless changed.
        let selected = uid == nil ? store.member(paidBy) == nil : paidBy == uid
        return Button {
            Haptics.select()
            paidBy = uid
        } label: {
            Text(title)
                .font(.app(13, .semibold))
                .foregroundStyle(selected ? Theme.onLime : Theme.ink)
                .padding(.horizontal, 11)
                .frame(height: 30)
                .background(selected ? Theme.lime : Theme.well, in: Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

    private var detailsCard: some View {
        VStack(spacing: 0) {
            row("text.alignleft") {
                TextField("", text: $note, prompt: Text("Description").foregroundStyle(Theme.ink3))
                    .focused($noteFocused)
                    .submitLabel(.done)
                    .autocorrectionDisabled()
            }
            if noteFocused { suggestionStrip }
            Divider().padding(.leading, 52)
            row("calendar") {
                HStack(spacing: 8) {
                    quickDate("Today", .now)
                    quickDate("Yesterday", Calendar.current.date(byAdding: .day, value: -1, to: .now)!)
                    Spacer(minLength: 0)
                    DatePicker("", selection: $date, in: ...Date.now.addingTimeInterval(86400 * 366), displayedComponents: .date)
                        .labelsHidden()
                }
            }
            if store.members.count >= 2 {
                Divider().padding(.leading, 52)
                payerRow
            }
            Divider().padding(.leading, 52)
            row("number") {
                Menu {
                    Button("No tag") { tagId = nil }
                    ForEach(store.tags) { tag in Button(tag.name) { tagId = tag.id } }
                } label: {
                    HStack {
                        Text(store.tag(tagId)?.name ?? "Add a tag")
                            .foregroundStyle(tagId == nil ? Theme.ink3 : Theme.ink)
                        Spacer()
                        Image(systemName: "chevron.up.chevron.down").font(.app(12, .semibold)).foregroundStyle(Theme.ink3)
                    }
                }
            }
            if !isEditing || composer.editing?.recurringId == nil {
                Divider().padding(.leading, 52)
                row("repeat") {
                    Toggle(isOn: $repeatMonthly) {
                        VStack(alignment: .leading, spacing: 1) {
                            Text("Repeat monthly").foregroundStyle(Theme.ink)
                            Text(isSplitting ? "Not available while splitting"
                                 : "On day \(Calendar.current.component(.day, from: date)) of every month")
                                .font(.app(12)).foregroundStyle(Theme.ink2)
                        }
                    }
                    .tint(Theme.income)
                    .disabled(isSplitting)
                }
                .opacity(isSplitting ? 0.5 : 1)
            }
        }
        .font(.app(16, .medium))
        .padding(.vertical, 4)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: Theme.radius, style: .continuous))
    }

    /// Past descriptions as you type: one tap fills the text and the usual
    /// category (and the amount, if none was typed).
    @ViewBuilder
    private var suggestionStrip: some View {
        let hits = store.suggestions(for: note, type: type)
        if !hits.isEmpty {
            ScrollView(.horizontal) {
                HStack(spacing: 8) {
                    ForEach(hits) { hit in
                        Button {
                            Haptics.select()
                            note = hit.text
                            withAnimation(.snappy) { categoryId = hit.category }
                            if amount <= 0 { amountText = Keypad.text(for: hit.amount) }
                            noteFocused = false
                        } label: {
                            HStack(spacing: 6) {
                                CategoryAvatar(category: store.category(hit.category), size: 22)
                                Text(hit.text).lineLimit(1)
                                Text(Money.compact(hit.amount)).foregroundStyle(Theme.ink3)
                            }
                            .font(.app(14, .medium))
                            .foregroundStyle(Theme.ink)
                            .padding(.leading, 6)
                            .padding(.trailing, 12)
                            .frame(height: 34)
                            .background(Theme.well, in: Capsule())
                        }
                        .buttonStyle(.pressable)
                    }
                }
                .padding(.horizontal, 16)
            }
            .scrollIndicators(.hidden)
            .padding(.bottom, 10)
            .transition(.opacity.combined(with: .move(edge: .top)))
        }
    }

    private func quickDate(_ title: String, _ value: Date) -> some View {
        let selected = Calendar.current.isDate(date, inSameDayAs: value)
        return Button {
            Haptics.select()
            date = value
        } label: {
            Text(title)
                .font(.app(13, .semibold))
                .foregroundStyle(selected ? Theme.onLime : Theme.ink)
                .padding(.horizontal, 11)
                .frame(height: 30)
                .background(selected ? Theme.lime : Theme.well, in: Capsule())
        }
        .buttonStyle(.plain)
    }

    private func row<Content: View>(_ symbol: String, @ViewBuilder content: () -> Content) -> some View {
        HStack(spacing: 14) {
            Image(systemName: symbol).font(.app(15, .semibold)).foregroundStyle(Theme.ink2).frame(width: 22)
            content()
        }
        .padding(.horizontal, 16)
        .frame(minHeight: 56)
    }

    private var deleteButton: some View {
        Button(role: .destructive) {
            // No confirm: the toast offers Undo for a few seconds instead.
            guard let t = composer.editing else { return }
            dismiss()
            store.delete(t)
        } label: {
            Label("Delete transaction", systemImage: "trash")
                .font(.app(16, .semibold))
                .foregroundStyle(Theme.expense)
                .frame(maxWidth: .infinity, minHeight: 52)
                .background(Theme.expense.opacity(0.08), in: Capsule())
        }
        .buttonStyle(.pressable)
    }

    // MARK: Save

    private func save() {
        guard canSave, let category = isSplitting ? parts?.first?.id : categoryId else { return }
        saving = true
        noteFocused = false
        partFocused = nil
        let payload = TransactionPayload(
            date: date, amount: amount, description: note.trimmingCharacters(in: .whitespacesAndNewlines),
            category: category, type: type, tag: tagId,
            recurringId: composer.editing?.recurringId,
            createdAt: composer.editing?.createdAt ?? Date.now.timeIntervalSince1970 * 1000,
            // "" says shared out loud: left out, the server would name a payer.
            paidBy: paidBy ?? "", splitId: composer.editing?.splitId)
        // Applied locally at once and queued; the outbox syncs it now or later.
        let alert = if isSplitting, let parts {
            store.saveSplit(SplitMath.payloads(of: payload, categories: parts.map(\.id), amounts: partAmounts), editing: composer.editing)
        } else {
            store.save(payload, editing: composer.editing, repeatMonthly: repeatMonthly)
        }
        let done = isEditing ? "Saved" : "\(type.label) added"
        if let alert {
            Haptics.warning()
            store.show(alert.over ? .error(alert.message) : .info(alert.message))
        } else {
            Haptics.success()
            store.show(store.isOnline ? .success(done) : .info("\(done) · syncs when online"))
        }
        dismiss()
    }
}

// MARK: Keypad

struct Keypad: View {
    @Binding var text: String

    private let keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9", ",", "0", "⌫"]

    var body: some View {
        LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 10), count: 3), spacing: 10) {
            ForEach(keys, id: \.self) { key in
                Button { press(key) } label: {
                    Group {
                        if key == "⌫" { Image(systemName: "delete.left").font(.app(22, .medium)) }
                        else { Text(key).font(.app(28, .medium)) }
                    }
                    .foregroundStyle(Theme.ink)
                    .frame(maxWidth: .infinity, minHeight: 58)
                    .background(Theme.surface, in: Capsule())
                }
                .buttonStyle(.pressable)
                .simultaneousGesture(LongPressGesture(minimumDuration: 0.5).onEnded { _ in
                    if key == "⌫" { Haptics.success(); text = "" }
                })
            }
        }
    }

    private func press(_ key: String) {
        Haptics.soft()
        switch key {
        case "⌫":
            if !text.isEmpty { text.removeLast() }
        case ",":
            if !text.contains(",") { text = (text.isEmpty ? "0" : text) + "," }
        default:
            let parts = text.split(separator: ",", omittingEmptySubsequences: false)
            if parts.count == 2, parts[1].count >= 2 { return }
            if parts.count == 1, parts[0].count >= 7 { return }
            if text == "0" { text = key } else { text += key }
        }
    }

    /// What a keyboard typed, kept to digits, one comma and two decimals.
    static func clean(_ text: String) -> String {
        let allowed = text.replacingOccurrences(of: ".", with: ",").filter { $0.isNumber || $0 == "," }
        let parts = allowed.split(separator: ",", maxSplits: 1, omittingEmptySubsequences: false)
        guard parts.count == 2 else { return String(allowed.prefix(8)) }
        return "\(parts[0].prefix(8)),\(parts[1].filter(\.isNumber).prefix(2))"
    }

    static func value(of text: String) -> Double {
        Double(text.replacingOccurrences(of: ",", with: ".")) ?? 0
    }

    static func text(for value: Double) -> String {
        let rounded = (value * 100).rounded() / 100
        if rounded == rounded.rounded() { return String(Int(rounded)) }
        return String(format: "%.2f", rounded).replacingOccurrences(of: ".", with: ",")
    }

    /// "12345" -> "12.345"
    static func grouped(_ digits: String) -> String {
        guard let n = Int(digits) else { return digits }
        let f = NumberFormatter()
        f.locale = Locale(identifier: "de_DE")
        f.numberStyle = .decimal
        return f.string(from: NSNumber(value: n)) ?? digits
    }
}

struct BlinkingCursor: View {
    @State private var on = true
    var body: some View {
        Capsule().fill(Theme.lime.mix(with: Theme.ink, by: 0.15))
            .opacity(on ? 1 : 0)
            .onAppear {
                withAnimation(.easeInOut(duration: 0.55).repeatForever()) { on = false }
            }
    }
}
