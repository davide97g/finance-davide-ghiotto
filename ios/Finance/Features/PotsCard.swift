import SwiftUI

/// Net worth, under the main goal: money set aside for smaller things.
struct PotsCard: View {
    @State private var netWorth = NetWorthStore.shared
    @State private var editing: SavingsPot?

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            Text("Set aside").font(.app(20, .semibold))
            if netWorth.pots.isEmpty {
                Text("A holiday, a new car, an emergency fund: give each its own target and note what you've put aside.")
                    .font(.app(14)).foregroundStyle(Theme.ink2)
                    .fixedSize(horizontal: false, vertical: true)
            }
            ForEach(netWorth.pots) { pot in
                Button { Haptics.tap(); editing = pot } label: { row(pot) }
                    .buttonStyle(.pressable)
                    .accessibilityElement(children: .combine)
                    .accessibilityHint("Edits the goal")
            }
            Button {
                Haptics.tap()
                editing = SavingsPot(id: "", label: "", amount: 0, saved: 0)
            } label: {
                Label("Add a goal", systemImage: "plus")
                    .font(.app(15, .semibold))
                    .foregroundStyle(Theme.ink)
                    .frame(maxWidth: .infinity, minHeight: 46)
                    .background(Theme.well, in: Capsule())
            }
            .buttonStyle(.pressable)
            if !netWorth.pots.isEmpty {
                HStack {
                    Text("Total set aside").font(.app(14, .medium)).foregroundStyle(Theme.ink2)
                    Spacer()
                    Text(Money.format(netWorth.pots.reduce(0) { $0 + $1.saved })).font(.display(15, .semibold)).foregroundStyle(Theme.ink)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .card(padding: 20)
        .sheet(item: $editing) { pot in
            NavigationStack { PotEditor(pot: pot) }
                .presentationDetents([.large])
                .presentationCornerRadius(34)
        }
    }

    private func row(_ pot: SavingsPot) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline) {
                Text(pot.label).font(.app(16, .semibold)).foregroundStyle(Theme.ink).lineLimit(1)
                Spacer(minLength: 8)
                Text("\(Money.compact(pot.saved)) of \(Money.compact(pot.amount))")
                    .font(.app(13, .medium)).foregroundStyle(Theme.ink2).lineLimit(1)
            }
            GoalBar(fraction: pot.fraction).frame(height: 8)
            if pot.isReached {
                Text("Reached").font(.app(12, .semibold)).foregroundStyle(Theme.income)
            } else if let plan = pot.monthly() {
                Text("\(Money.compact(plan.amount)) / month until \(plan.by.title)")
                    .font(.app(12, .medium)).foregroundStyle(Theme.ink2)
            }
        }
        .contentShape(Rectangle())
    }
}

private struct PotEditor: View {
    @Environment(\.dismiss) private var dismiss
    let pot: SavingsPot
    @State private var netWorth = NetWorthStore.shared
    @State private var name: String
    @State private var target: String
    @State private var saved: String
    @State private var hasDate: Bool
    @State private var date: Date
    @State private var busy = false

    private var isNew: Bool { pot.id.isEmpty }
    private var canSave: Bool {
        !name.trimmingCharacters(in: .whitespaces).isEmpty && Keypad.value(of: target) > 0 && !busy
    }

    init(pot: SavingsPot) {
        self.pot = pot
        _name = State(initialValue: pot.label)
        _target = State(initialValue: pot.amount > 0 ? Keypad.text(for: pot.amount) : "")
        _saved = State(initialValue: pot.saved > 0 ? Keypad.text(for: pot.saved) : "")
        let day = pot.date.flatMap(DateFormatting.day(from:))
        _hasDate = State(initialValue: day != nil)
        _date = State(initialValue: day ?? Calendar.current.date(byAdding: .month, value: 6, to: .now) ?? .now)
    }

    var body: some View {
        ScrollView {
            VStack(spacing: 16) {
                VStack(spacing: 0) {
                    field("tag", "Name") {
                        TextField("", text: $name, prompt: Text("e.g. Holidays").foregroundStyle(Theme.ink3))
                            .multilineTextAlignment(.trailing)
                            .submitLabel(.done)
                    }
                    Divider().padding(.leading, 50)
                    field("flag.checkered", "Target") { amount($target) }
                    Divider().padding(.leading, 50)
                    field("banknote", "Set aside so far") { amount($saved) }
                    Divider().padding(.leading, 50)
                    Toggle(isOn: $hasDate.animation(.snappy)) {
                        HStack(spacing: 12) {
                            Image(systemName: "calendar").foregroundStyle(Theme.ink2).frame(width: 22)
                            Text("Target date")
                        }
                    }
                    .tint(Theme.income)
                    .padding(16)
                    if hasDate {
                        // A date already behind stays selectable, so opening an old goal does not move it.
                        DatePicker("Date", selection: $date, in: min(date, .now)..., displayedComponents: .date)
                            .datePickerStyle(.graphical)
                            .tint(Theme.violet)
                            .padding(.horizontal, 12)
                            .transition(.opacity)
                    }
                }
                .font(.app(16))
                .background(Theme.surface, in: RoundedRectangle(cornerRadius: Theme.radius, style: .continuous))

                Label("Only a note: no money moves between your accounts.", systemImage: "info.circle")
                    .font(.app(13)).foregroundStyle(Theme.ink2)
                    .frame(maxWidth: .infinity, alignment: .leading)

                if !isNew {
                    Button(role: .destructive) {
                        run { await netWorth.remove(pot: pot) }
                    } label: {
                        Text("Remove goal").font(.app(16, .semibold)).foregroundStyle(Theme.expense)
                            .frame(maxWidth: .infinity, minHeight: 50)
                    }
                    .disabled(busy)
                }
            }
            .padding(.horizontal, Theme.pad)
            .padding(.top, 8)
            .padding(.bottom, 100)
        }
        .scrollDismissesKeyboard(.interactively)
        .background(Theme.canvas)
        .navigationTitle(isNew ? "New goal" : "Edit goal")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar { ToolbarItem(placement: .topBarLeading) { Button("Cancel") { dismiss() } } }
        .safeAreaInset(edge: .bottom) {
            Button(action: save) {
                if busy { ProgressView() } else { Text("Save goal") }
            }
            .buttonStyle(PrimaryButtonStyle())
            .disabled(!canSave)
            .padding(.horizontal, Theme.pad)
            .padding(.bottom, 8)
        }
    }

    private func field<Content: View>(_ symbol: String, _ title: String, @ViewBuilder content: () -> Content) -> some View {
        HStack(spacing: 12) {
            Image(systemName: symbol).foregroundStyle(Theme.ink2).frame(width: 22)
            Text(title).layoutPriority(1)
            Spacer(minLength: 8)
            content()
        }
        .padding(16)
    }

    private func amount(_ text: Binding<String>) -> some View {
        HStack(spacing: 4) {
            Text("€").foregroundStyle(Theme.ink3)
            TextField("", text: Binding(get: { text.wrappedValue }, set: { text.wrappedValue = Keypad.clean($0) }),
                      prompt: Text("0").foregroundStyle(Theme.ink3))
                .keyboardType(.decimalPad)
                .multilineTextAlignment(.trailing)
                .fixedSize()
        }
        .font(.display(16, .semibold))
    }

    private func save() {
        let edited = SavingsPot(id: isNew ? SplitMath.newId() : pot.id, label: name.trimmingCharacters(in: .whitespacesAndNewlines),
                                amount: Keypad.value(of: target), saved: Keypad.value(of: saved),
                                date: hasDate ? DateFormatting.iso(date) : nil)
        run { await netWorth.save(pot: edited) }
    }

    private func run(_ work: @escaping () async -> Bool) {
        busy = true
        Task {
            if await work() { dismiss() }
            busy = false
        }
    }
}
