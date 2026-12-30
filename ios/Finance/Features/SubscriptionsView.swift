import SwiftUI

/// Charges that come back on their own, recognised by the server. Reached
/// from the forecast sheet and from Profile. Online only, like Manage.
struct SubscriptionsView: View {
    @Environment(AppStore.self) private var store
    @State private var items: [Subscription]?
    /// Failed with nothing to show.
    @State private var failed = false
    @State private var busy: String?
    @State private var choosingCategory: Subscription?

    private var shown: [Subscription] { (items ?? []).filter { !$0.ignored } }
    private var hidden: [Subscription] { (items ?? []).filter(\.ignored) }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Text("Subscriptions and bills").font(.app(30, .semibold)).tracking(-0.6).padding(.top, 4)
                if items != nil {
                    if shown.isEmpty && hidden.isEmpty {
                        EmptyState(symbol: "calendar.badge.clock", title: "Nothing found yet",
                                   message: "A charge shows up here once it has come back at least three times.")
                            .card()
                    } else {
                        header
                        if !shown.isEmpty { list(shown) }
                        if !hidden.isEmpty {
                            Text("Hidden").font(.app(17, .semibold)).padding(.top, 6)
                            list(hidden)
                        }
                    }
                } else if failed {
                    EmptyState(symbol: "wifi.slash", title: "Can't load them now",
                               message: "Subscriptions need a connection. Pull down to try again.")
                        .card()
                } else {
                    ProgressView().frame(maxWidth: .infinity).padding(40)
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
        .sheet(item: $choosingCategory) { item in
            CategoryPickerSheet(title: "Category for \(item.label)", type: .expense) { category in
                track(item, category: category)
            }
        }
    }

    private func reload() async {
        if let rows = await PlanningAPI.subscriptions() {
            withAnimation(.snappy) { items = rows }
            failed = false
        } else {
            failed = items == nil
        }
    }

    private var header: some View {
        let yearly = shown.reduce(0) { $0 + $1.yearly }
        return HStack(alignment: .lastTextBaseline) {
            VStack(alignment: .leading, spacing: 2) {
                Text(Money.format(yearly / 12)).font(.display(26, .semibold)).foregroundStyle(Theme.ink)
                    .contentTransition(.numericText(value: yearly))
                Text("a month").font(.app(13, .medium)).foregroundStyle(Theme.ink2)
            }
            Spacer(minLength: 12)
            VStack(alignment: .trailing, spacing: 2) {
                Text(Money.compact(yearly)).font(.display(17, .semibold)).foregroundStyle(Theme.ink)
                    .contentTransition(.numericText(value: yearly))
                Text("a year").font(.app(13, .medium)).foregroundStyle(Theme.ink2)
            }
        }
        .lineLimit(1)
        .card(padding: 20)
    }

    private func list(_ rows: [Subscription]) -> some View {
        VStack(spacing: 0) {
            ForEach(Array(rows.enumerated()), id: \.element.id) { index, item in
                if index > 0 { Divider().padding(.leading, 74) }
                row(item)
            }
        }
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: Theme.radius, style: .continuous))
    }

    private func row(_ item: Subscription) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 14) {
                CategoryAvatar(category: item.categoryId.flatMap(store.category), size: 44)
                VStack(alignment: .leading, spacing: 3) {
                    Text(item.label).font(.app(16, .semibold)).foregroundStyle(Theme.ink).lineLimit(1)
                    Text(item.schedule).font(.app(13, .medium)).foregroundStyle(Theme.ink2)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: 8)
                HStack(alignment: .firstTextBaseline, spacing: 4) {
                    if !item.fixed { Text("about").font(.app(12, .medium)).foregroundStyle(Theme.ink3) }
                    Text(Money.format(item.amount)).font(.display(16, .semibold)).foregroundStyle(Theme.ink)
                }
                .lineLimit(1)
                .fixedSize()
            }
            .opacity(item.ignored ? 0.55 : 1)
            HStack(spacing: 8) {
                if let change = item.priceChange, !item.ignored {
                    Text("Was \(Money.format(change.from))")
                        .font(.app(12, .bold))
                        .foregroundStyle(change.to > change.from ? Theme.expense : Theme.income)
                        .padding(.horizontal, 9)
                        .frame(height: 24)
                        .background((change.to > change.from ? Theme.expense : Theme.income).opacity(0.1), in: Capsule())
                }
                Spacer(minLength: 0)
                if busy == item.key {
                    ProgressView().controlSize(.small)
                } else {
                    if item.canRepeat {
                        pill("Repeat", "repeat") {
                            if item.categoryId == nil { choosingCategory = item } else { track(item, category: nil) }
                        }
                        .accessibilityLabel("Repeat \(item.label) every month")
                    }
                    pill(item.ignored ? "Show again" : "Hide", item.ignored ? "eye" : "eye.slash") { setIgnored(item, !item.ignored) }
                        .accessibilityLabel("\(item.ignored ? "Show again" : "Hide") \(item.label)")
                }
            }
            .frame(minHeight: 32)
            .padding(.leading, 58)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
    }

    private func pill(_ title: String, _ symbol: String, action: @escaping () -> Void) -> some View {
        Button { Haptics.tap(); action() } label: {
            Label(title, systemImage: symbol)
                .font(.app(13, .semibold))
                .foregroundStyle(Theme.ink)
                .padding(.horizontal, 12)
                .frame(height: 32)
                .background(Theme.well, in: Capsule())
        }
        .buttonStyle(.pressable)
        .disabled(busy != nil)
    }

    private func setIgnored(_ item: Subscription, _ ignored: Bool) {
        busy = item.key
        Task {
            if await PlanningAPI.setIgnored(item, ignored), let index = items?.firstIndex(where: { $0.key == item.key }) {
                withAnimation(.snappy) { items?[index].ignored = ignored }
                store.show(.success(ignored ? "Hidden" : "Back in the list"))
            }
            busy = nil
        }
    }

    private func track(_ item: Subscription, category: String?) {
        busy = item.key
        Task {
            if let template = await PlanningAPI.track(item, category: category) {
                if let index = items?.firstIndex(where: { $0.key == item.key }) {
                    withAnimation(.snappy) { items?[index].templateId = template }
                }
                Haptics.success()
                store.show(.success("\(item.label) repeats every month"))
            }
            busy = nil
        }
    }
}

/// A small sheet with the category grid; picking one closes it.
struct CategoryPickerSheet: View {
    @Environment(AppStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    let title: String
    let type: TransactionType
    let onPick: (String) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            HStack {
                Text(title).font(.app(20, .semibold)).lineLimit(2)
                Spacer()
                Button { dismiss() } label: { RoundIcon(symbol: "xmark", size: 36, fill: Theme.well) }
                    .accessibilityLabel("Close")
            }
            ScrollView {
                LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 8), count: 4), spacing: 16) {
                    ForEach(store.categories(for: type)) { option in
                        Button {
                            Haptics.select()
                            onPick(option.id)
                            dismiss()
                        } label: {
                            VStack(spacing: 6) {
                                CategoryAvatar(category: option, size: 50)
                                Text(option.title).font(.app(12, .medium)).foregroundStyle(Theme.ink2).lineLimit(1)
                            }
                            .frame(maxWidth: .infinity)
                        }
                        .buttonStyle(.pressable)
                    }
                }
            }
        }
        .padding(.horizontal, Theme.pad)
        .padding(.top, 22)
        .background(Theme.canvas)
        .presentationDetents([.medium, .large])
        .presentationCornerRadius(30)
    }
}
