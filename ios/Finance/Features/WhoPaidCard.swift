import SwiftUI

/// Stats, month, expenses: how the month's spending divides between the
/// people who paid, and the optional even split.
struct WhoPaidCard: View {
    @Environment(AppStore.self) private var store
    /// The month's expenses, budget-excluded categories already left out.
    let expenses: [Transaction]
    @State private var confirmSettle = false
    @State private var busy = false

    var body: some View {
        if store.members.count >= 2, expenses.contains(where: { $0.paidBy != nil }) {
            let total = expenses.reduce(0) { $0 + $1.amount }
            VStack(alignment: .leading, spacing: 16) {
                Text("Who paid").font(.app(17, .semibold))
                VStack(spacing: 14) {
                    ForEach(Array(store.members.enumerated()), id: \.element.id) { index, member in
                        bar(member.name, sum { $0.paidBy == member.uid }, of: total, tint: index == 0 ? Theme.lime : Theme.violet)
                    }
                    let shared = sum { store.member($0.paidBy) == nil }
                    if shared > 0 { bar("Shared or not set", shared, of: total, tint: Theme.ink3) }
                }
                Divider().overlay(Theme.line)
                settleUp
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .card(padding: 20)
        }
    }

    private func sum(_ matches: (Transaction) -> Bool) -> Double {
        expenses.filter(matches).reduce(0) { $0 + $1.amount }
    }

    private func bar(_ name: String, _ value: Double, of total: Double, tint: Color) -> some View {
        let share = total > 0 ? value / total : 0
        return VStack(spacing: 7) {
            HStack(spacing: 8) {
                Text(name).font(.app(15, .semibold)).foregroundStyle(Theme.ink)
                Spacer()
                Text(Money.format(value)).font(.display(15, .semibold)).foregroundStyle(Theme.ink)
                Text(Money.percent(share)).font(.app(13, .semibold)).foregroundStyle(Theme.ink3)
                    .frame(width: 40, alignment: .trailing)
            }
            GeometryReader { geo in
                Capsule().fill(Theme.well).overlay(alignment: .leading) {
                    if value > 0 { Capsule().fill(tint).frame(width: max(8, geo.size.width * share)) }
                }
            }
            .frame(height: 8)
        }
        .accessibilityElement(children: .combine)
    }

    // MARK: Settle up

    @ViewBuilder
    private var settleUp: some View {
        let on = store.household?.settleUp ?? false
        Toggle(isOn: Binding(get: { on }, set: { value in run { await store.setSettleUp(value) } })) {
            VStack(alignment: .leading, spacing: 2) {
                Text("Split expenses evenly").font(.app(15, .medium)).foregroundStyle(Theme.ink)
                Text("Counts from when you turn it on; shared ones stay out").font(.app(12, .medium)).foregroundStyle(Theme.ink3)
            }
        }
        .tint(Theme.income)
        .disabled(busy)
        if on, let household = store.household {
            VStack(alignment: .leading, spacing: 12) {
                if household.transfers.isEmpty {
                    Label("You're even", systemImage: "checkmark.circle.fill")
                        .font(.app(16, .semibold)).foregroundStyle(Theme.income)
                } else {
                    ForEach(household.transfers, id: \.self) { transfer in
                        Text("\(name(transfer.from)) owes \(name(transfer.to)) \(Money.format(transfer.amount))")
                            .font(.app(16, .semibold)).foregroundStyle(Theme.ink)
                    }
                    Button { Haptics.tap(); confirmSettle = true } label: {
                        Text("Mark as settled")
                            .font(.app(15, .semibold))
                            .foregroundStyle(Theme.onLime)
                            .padding(.horizontal, 16)
                            .frame(height: 40)
                            .background(Theme.lime, in: Capsule())
                    }
                    .buttonStyle(.pressable)
                    .disabled(busy)
                    .confirmationDialog("Mark as settled?", isPresented: $confirmSettle, titleVisibility: .visible) {
                        Button("Mark as settled") { run { await store.markSettled() } }
                    } message: {
                        Text("The count starts again from zero for everyone. No money moves and no transaction changes.")
                    }
                }
            }
            .transition(.opacity)
        }
    }

    private func name(_ uid: String) -> String { store.member(uid)?.name ?? "Someone" }

    private func run(_ work: @escaping () async -> Void) {
        busy = true
        Task {
            await work()
            busy = false
        }
    }
}
