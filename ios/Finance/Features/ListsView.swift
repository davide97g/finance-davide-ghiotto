import SwiftUI

/// Groceries and to-dos, the lists used in a shop with bad signal: every tick
/// lands at once and syncs when it can.
struct ListsView: View {
    @Environment(AppStore.self) private var store
    @AppStorage("lists.kind") private var kind: ChecklistKind = .groceries
    @State private var text = ""
    @State private var showDone = false
    @State private var editing: ChecklistItem?
    @FocusState private var adding: Bool

    var body: some View {
        // The field searches while you type, done items included, so what is
        // already there gets ticked or put back instead of added twice.
        let matches = ChecklistSearch.filter(store.items(kind), query)
        // The shopping list is always A to Z; tasks keep the order they came in.
        let items = kind == .groceries ? ChecklistSearch.alphabetical(matches) : matches
        let searching = !query.isEmpty
        let doneOpen = showDone || searching
        let open = items.filter { !$0.checked }
        let done = items.filter(\.checked)

        VStack(spacing: 0) {
            header(openCount: open.count)
            List {
                if items.isEmpty && !searching {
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
                        if doneOpen { ForEach(done) { item in row(item) } }
                    } header: {
                        HStack {
                            Button {
                                withAnimation(.snappy) { showDone.toggle() }
                            } label: {
                                HStack(spacing: 6) {
                                    Text("DONE · \(done.count)")
                                    Image(systemName: "chevron.right")
                                        .rotationEffect(.degrees(doneOpen ? 90 : 0))
                                }
                            }
                            .disabled(searching)
                            Spacer()
                            if !searching {
                                Button("Clear") {
                                    Haptics.success()
                                    store.deleteItems(kind, done)
                                }
                                .foregroundStyle(Theme.expense)
                            }
                        }
                        .font(.app(12, .semibold))
                        .tracking(0.5)
                        .foregroundStyle(Theme.ink3)
                        .textCase(nil)
                        .padding(.horizontal, -4)
                    }
                }
                if searching, ChecklistSearch.same(store.items(kind), as: query) == nil {
                    Section { addRow }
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
        .animation(.snappy, value: searching)
        .sheet(item: $editing) { item in
            ChecklistItemSheet(kind: kind, item: item)
                .presentationDetents([.medium, .large])
                .presentationCornerRadius(34)
        }
        #if DEBUG
        // Screenshots: `-listsQuery mi`, `-listsEdit 1`.
        .onAppear {
            text = UserDefaults.standard.string(forKey: "listsQuery") ?? text
            if UserDefaults.standard.bool(forKey: "listsEdit") { editing = store.items(kind).first }
        }
        #endif
    }

    private var query: String { text.trimmingCharacters(in: .whitespaces) }

    private var addRow: some View {
        Button(action: add) {
            HStack(spacing: 14) {
                Image(systemName: "plus")
                    .font(.app(13, .heavy))
                    .foregroundStyle(Theme.onLime)
                    .frame(width: 26, height: 26)
                    .background(Theme.lime, in: Circle())
                Text("Add “\(query)”").font(.app(16, .medium)).foregroundStyle(Theme.ink)
                Spacer()
            }
            .frame(minHeight: 56)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .listRowInsets(EdgeInsets(top: 4, leading: 18, bottom: 4, trailing: 18))
        .listRowBackground(Theme.surface)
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
                            withAnimation(.snappy) { kind = option; text = "" }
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
                HStack(spacing: 10) {
                    Image(systemName: "magnifyingglass").font(.app(16, .semibold)).foregroundStyle(Theme.ink3)
                    TextField("", text: $text, prompt: Text(kind.placeholder).foregroundStyle(Theme.ink3))
                        .focused($adding)
                        .submitLabel(.done)
                        .onSubmit(add)
                        .font(.app(16))
                    if !text.isEmpty {
                        Button { text = "" } label: {
                            Image(systemName: "xmark.circle.fill")
                                .font(.app(18))
                                .foregroundStyle(Theme.ink3)
                                .frame(width: 36, height: 50)
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .transition(.opacity)
                        .accessibilityLabel("Clear search")
                    }
                }
                .padding(.leading, 18)
                .padding(.trailing, 8)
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
                .disabled(query.isEmpty)
                .opacity(query.isEmpty ? 0.5 : 1)
                .accessibilityLabel("Add")
            }
        }
        .padding(.horizontal, Theme.pad)
        .padding(.top, 8)
        .padding(.bottom, 4)
    }

    /// Tap ticks; the photo (or ⓘ) opens the item.
    private func row(_ item: ChecklistItem) -> some View {
        HStack(spacing: 8) {
            Button { toggle(item) } label: {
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
                        if let note = item.note, !note.isEmpty {
                            Text(note).font(.app(13)).foregroundStyle(Theme.ink2).lineLimit(2)
                        }
                        if let category = item.category, !category.isEmpty {
                            Text(category).font(.app(12, .medium)).foregroundStyle(Theme.ink3)
                        }
                    }
                    Spacer(minLength: 0)
                    if store.isPending(item.id) {
                        Image(systemName: "icloud.slash").font(.app(12)).foregroundStyle(Theme.ink3)
                    }
                }
                .padding(.vertical, 6)
                .frame(minHeight: 44)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(item.checked ? .isSelected : [])

            Button { Haptics.tap(); editing = item } label: {
                Group {
                    if item.photoURL != nil {
                        ItemPhotoView(path: item.photoURL, fill: true)
                            .frame(width: 44, height: 44)
                            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                            .opacity(item.checked ? 0.5 : 1)
                    } else {
                        Image(systemName: "info.circle").font(.app(19)).foregroundStyle(Theme.ink3)
                    }
                }
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
            }
            .buttonStyle(.pressable)
            .accessibilityLabel("Note and photo of \(item.label)")
        }
        .listRowInsets(EdgeInsets(top: 4, leading: 18, bottom: 4, trailing: 8))
        .listRowBackground(Theme.surface)
        .listRowSeparatorTint(Theme.line)
        .swipeActions(edge: .trailing) {
            Button(role: .destructive) { store.deleteItems(kind, [item]) } label: { Label("Delete", systemImage: "trash") }
        }
        .contextMenu {
            Button { editing = item } label: { Label("Edit", systemImage: "pencil") }
            Button(role: .destructive) { store.deleteItems(kind, [item]) } label: { Label("Delete", systemImage: "trash") }
        }
    }

    private func toggle(_ item: ChecklistItem) {
        store.toggle(kind, item)
        // Put back on the list from a search: that was the "add".
        if !query.isEmpty, item.checked { text = "" }
    }

    private func add() {
        let label = query
        guard !label.isEmpty else { return }
        if let same = ChecklistSearch.same(store.items(kind), as: label) {
            if same.checked {
                store.toggle(kind, same)
                store.show(.success("“\(same.label)” is back on the list"))
            } else {
                Haptics.tap()
                store.show(.info("“\(same.label)” is already on the list"))
            }
        } else {
            Haptics.tap()
            store.addItem(kind, label: label)
        }
        text = ""
        adding = true   // keep the keyboard up for the next item
    }
}
