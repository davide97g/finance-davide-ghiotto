import SwiftUI

/// Groceries and to-dos, the lists used in a shop with bad signal: every tick
/// lands at once and syncs when it can.
struct ListsView: View {
    @Environment(AppStore.self) private var store
    @AppStorage("lists.kind") private var kind: ChecklistKind = .groceries
    @State private var text = ""
    @State private var showDone = false
    @State private var renaming: ChecklistItem?
    @State private var renameText = ""
    @FocusState private var adding: Bool

    var body: some View {
        let items = store.items(kind)
        let open = items.filter { !$0.checked }
        let done = items.filter(\.checked)

        VStack(spacing: 0) {
            header(openCount: open.count)
            List {
                if items.isEmpty {
                    Section {
                        EmptyState(symbol: kind == .groceries ? "cart" : "checklist",
                                   title: kind == .groceries ? "Nothing to buy" : "All clear",
                                   message: kind == .groceries ? "Add what you need; it works offline in the shop." : "Add a task to get started.")
                    }
                    .listRowBackground(Theme.surface)
                }
                if !open.isEmpty {
                    Section {
                        ForEach(open) { item in row(item) }
                    }
                }
                if !done.isEmpty {
                    Section {
                        if showDone { ForEach(done) { item in row(item) } }
                    } header: {
                        HStack {
                            Button {
                                withAnimation(.snappy) { showDone.toggle() }
                            } label: {
                                HStack(spacing: 6) {
                                    Text("DONE · \(done.count)")
                                    Image(systemName: "chevron.right")
                                        .rotationEffect(.degrees(showDone ? 90 : 0))
                                }
                            }
                            Spacer()
                            Button("Clear") {
                                Haptics.success()
                                store.deleteItems(kind, done)
                            }
                            .foregroundStyle(Theme.expense)
                        }
                        .font(.app(12, .semibold))
                        .tracking(0.5)
                        .foregroundStyle(Theme.ink3)
                        .textCase(nil)
                        .padding(.horizontal, -4)
                    }
                }
            }
            .listStyle(.insetGrouped)
            .listSectionSpacing(10)
            .scrollContentBackground(.hidden)
            .scrollDismissesKeyboard(.interactively)
            .contentMargins(.top, 4, for: .scrollContent)
            .refreshable { await store.refresh() }
        }
        .background(Theme.canvas)
        .animation(.snappy, value: items)
        .alert("Rename", isPresented: Binding(get: { renaming != nil }, set: { if !$0 { renaming = nil } })) {
            TextField("Name", text: $renameText)
            Button("Save") {
                if var item = renaming, !renameText.trimmingCharacters(in: .whitespaces).isEmpty {
                    item.label = renameText.trimmingCharacters(in: .whitespaces)
                    store.updateItem(kind, item)
                }
                renaming = nil
            }
            Button("Cancel", role: .cancel) { renaming = nil }
        }
    }

    private func header(openCount: Int) -> some View {
        VStack(spacing: 14) {
            HStack {
                Text("Lists").font(.app(30, .semibold)).tracking(-0.6)
                Spacer()
                HStack(spacing: 2) {
                    ForEach(ChecklistKind.allCases) { option in
                        let on = kind == option
                        let count = store.items(option).filter { !$0.checked }.count
                        Button {
                            Haptics.select()
                            withAnimation(.snappy) { kind = option }
                        } label: {
                            HStack(spacing: 5) {
                                Text(option.title)
                                if count > 0 {
                                    Text("\(count)").font(.app(12, .bold)).opacity(0.6)
                                }
                            }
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

            HStack(spacing: 10) {
                TextField("", text: $text, prompt: Text(kind.placeholder).foregroundStyle(Theme.ink3))
                    .focused($adding)
                    .submitLabel(.done)
                    .onSubmit(add)
                    .font(.app(16))
                    .padding(.horizontal, 18)
                    .frame(height: 50)
                    .background(Theme.surface, in: Capsule())
                Button(action: add) {
                    Image(systemName: "plus")
                        .font(.app(20, .bold))
                        .foregroundStyle(Theme.onLime)
                        .frame(width: 50, height: 50)
                        .background(Theme.lime, in: Circle())
                }
                .buttonStyle(.pressable)
                .disabled(text.trimmingCharacters(in: .whitespaces).isEmpty)
                .opacity(text.trimmingCharacters(in: .whitespaces).isEmpty ? 0.5 : 1)
                .accessibilityLabel("Add")
            }
        }
        .padding(.horizontal, Theme.pad)
        .padding(.top, 8)
        .padding(.bottom, 4)
    }

    private func row(_ item: ChecklistItem) -> some View {
        Button { store.toggle(kind, item) } label: {
            HStack(spacing: 14) {
                ZStack {
                    Circle().strokeBorder(item.checked ? Color.clear : Theme.ink3, lineWidth: 2)
                    if item.checked {
                        Circle().fill(Theme.lime)
                        Image(systemName: "checkmark").font(.app(12, .heavy)).foregroundStyle(Theme.onLime)
                            .transition(.scale.combined(with: .opacity))
                    }
                }
                .frame(width: 26, height: 26)
                VStack(alignment: .leading, spacing: 2) {
                    Text(item.label)
                        .font(.app(16, .medium))
                        .strikethrough(item.checked, color: Theme.ink3)
                        .foregroundStyle(item.checked ? Theme.ink3 : Theme.ink)
                    if let category = item.category, !category.isEmpty {
                        Text(category).font(.app(12, .medium)).foregroundStyle(Theme.ink3)
                    }
                }
                Spacer()
                if store.isPending(item.id) {
                    Image(systemName: "icloud.slash").font(.app(12)).foregroundStyle(Theme.ink3)
                }
            }
            .padding(.vertical, 6)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .listRowBackground(Theme.surface)
        .listRowSeparatorTint(Theme.line)
        .swipeActions(edge: .trailing) {
            Button(role: .destructive) { store.deleteItems(kind, [item]) } label: { Label("Delete", systemImage: "trash") }
        }
        .contextMenu {
            Button { renameText = item.label; renaming = item } label: { Label("Rename", systemImage: "pencil") }
            Button(role: .destructive) { store.deleteItems(kind, [item]) } label: { Label("Delete", systemImage: "trash") }
        }
        .accessibilityAddTraits(item.checked ? .isSelected : [])
    }

    private func add() {
        let trimmed = text.trimmingCharacters(in: .whitespaces)
        guard !trimmed.isEmpty else { return }
        Haptics.tap()
        store.addItem(kind, label: trimmed)
        text = ""
        adding = true   // keep the keyboard up for the next item
    }
}
