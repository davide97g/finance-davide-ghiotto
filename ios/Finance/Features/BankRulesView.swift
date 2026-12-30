import SwiftUI

/// Bank › Rules: what happens to matching movements without a tap, and whose
/// account each one is.
struct BankRulesView: View {
    @Environment(AppStore.self) private var store
    @Environment(BankStore.self) private var bank
    @State private var rules: [BankRule]?
    @State private var failed = false
    @State private var deleting: BankRule?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                VStack(alignment: .leading, spacing: 4) {
                    Text("Rules").font(.app(30, .semibold)).tracking(-0.6)
                    Text("Turn on “Always do this” while reviewing a movement to add one.")
                        .font(.app(14)).foregroundStyle(Theme.ink2)
                }
                .padding(.top, 4)

                if let rules {
                    if rules.isEmpty {
                        EmptyState(symbol: "wand.and.stars", title: "No rules yet",
                                   message: "A rule imports or dismisses a payee's movements for you.")
                            .card()
                    } else {
                        list(rules)
                    }
                } else if failed {
                    EmptyState(symbol: "wifi.slash", title: "Can't load them now",
                               message: "Rules need a connection. Pull down to try again.")
                        .card()
                } else {
                    ProgressView().frame(maxWidth: .infinity).padding(40)
                }

                if store.members.count >= 2, let accounts = bank.status?.accounts.filter(\.enabled), !accounts.isEmpty {
                    owners(accounts)
                }
            }
            .padding(.horizontal, Theme.pad)
            .padding(.bottom, 32)
        }
        .background(Theme.canvas)
        .toolbar(.visible, for: .navigationBar)
        .navigationBarTitleDisplayMode(.inline)
        .task { await reload() }
        .refreshable { await reload() }
        .confirmationDialog("Delete this rule?", isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }),
                            titleVisibility: .visible, presenting: deleting) { rule in
            Button("Delete", role: .destructive) { delete(rule) }
        } message: { rule in
            Text("What it already did stays. New movements from \(rule.pattern) go back to To review.")
        }
    }

    private func reload() async {
        if let rows = await PlanningAPI.rules() {
            withAnimation(.snappy) { rules = rows }
            failed = false
        } else {
            failed = rules == nil
        }
    }

    private func list(_ rules: [BankRule]) -> some View {
        VStack(spacing: 0) {
            ForEach(Array(rules.enumerated()), id: \.element.id) { index, rule in
                if index > 0 { Divider().padding(.leading, 74) }
                HStack(spacing: 14) {
                    if rule.action == .import {
                        CategoryAvatar(category: rule.category.flatMap(store.category), size: 44)
                    } else {
                        RoundIcon(symbol: "eye.slash", size: 44, fill: Theme.well, tint: Theme.ink2)
                    }
                    VStack(alignment: .leading, spacing: 3) {
                        Text(rule.pattern).font(.app(16, .semibold)).foregroundStyle(Theme.ink).lineLimit(1)
                        Text(caption(rule)).font(.app(13, .medium)).foregroundStyle(Theme.ink2).lineLimit(1)
                    }
                    Spacer(minLength: 8)
                    Button { Haptics.tap(); deleting = rule } label: {
                        RoundIcon(symbol: "trash", size: 38, fill: Theme.well, tint: Theme.expense)
                    }
                    .buttonStyle(.pressable)
                    .accessibilityLabel("Delete the rule for \(rule.pattern)")
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 11)
            }
        }
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: Theme.radius, style: .continuous))
    }

    private func caption(_ rule: BankRule) -> String {
        guard rule.action == .import else { return "Dismisses" }
        let base = "Imports as \(rule.category.flatMap(store.category)?.title ?? "—")"
        return store.tag(rule.tag).map { "\(base) · \($0.name)" } ?? base
    }

    private func delete(_ rule: BankRule) {
        Task {
            guard await PlanningAPI.deleteRule(rule) else { return }
            Haptics.success()
            withAnimation(.snappy) { rules?.removeAll { $0.id == rule.id } }
        }
    }

    private func owners(_ accounts: [BankAccount]) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Whose account").font(.app(17, .semibold)).padding(.top, 6)
            VStack(spacing: 0) {
                ForEach(Array(accounts.enumerated()), id: \.element.id) { index, account in
                    if index > 0 { Divider().padding(.leading, 40) }
                    HStack(spacing: 12) {
                        Circle().fill(Bank.color(account.aspspName)).frame(width: 12, height: 12)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(account.name ?? Bank.short(account.aspspName)).font(.app(16, .medium)).foregroundStyle(Theme.ink)
                            Text(account.label).font(.app(12, .medium)).foregroundStyle(Theme.ink3)
                        }
                        .lineLimit(1)
                        Spacer(minLength: 8)
                        Picker("Owner of \(account.label)", selection: Binding(
                            get: { store.member(account.ownerId)?.uid },
                            set: { uid in Task { await bank.setOwner(account, to: uid) } })) {
                                Text("Shared").tag(String?.none)
                                ForEach(store.members) { Text($0.name).tag(Optional($0.uid)) }
                            }
                            .pickerStyle(.menu)
                            .labelsHidden()
                            .tint(Theme.ink)
                    }
                    .padding(.horizontal, 16)
                    .frame(minHeight: 62)
                }
            }
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: Theme.radius, style: .continuous))
            Text("Imports from it count as paid by them.")
                .font(.app(12)).foregroundStyle(Theme.ink3)
        }
    }
}
