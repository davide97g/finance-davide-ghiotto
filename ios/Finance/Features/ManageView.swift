import SwiftUI

// Categories, tags and recurring payments, reached from Profile. They save
// straight to the server (see `Core/Manage.swift`), so the edit sheets wait
// for the answer before closing.


#if DEBUG
/// Simulator screenshots: `-manageEdit 1` opens the first item's editor.
private let debugOpenEditor = UserDefaults.standard.bool(forKey: "manageEdit")
#else
private let debugOpenEditor = false
#endif

// MARK: Shared pieces

private struct ManageList<Content: View>: View {
    @ViewBuilder let content: () -> Content

    var body: some View {
        VStack(spacing: 0, content: content)
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: Theme.radius, style: .continuous))
    }
}

private struct ManageRow<Leading: View, Trailing: View>: View {
    let title: String
    var subtitle: String?
    var dimmed = false
    @ViewBuilder let leading: () -> Leading
    @ViewBuilder let trailing: () -> Trailing

    var body: some View {
        HStack(spacing: 14) {
            leading().opacity(dimmed ? 0.45 : 1)
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.app(16, .semibold)).foregroundStyle(Theme.ink).lineLimit(1)
                if let subtitle {
                    Text(subtitle).font(.app(13, .medium)).foregroundStyle(Theme.ink2).lineLimit(1)
                }
            }
            .opacity(dimmed ? 0.45 : 1)
            Spacer(minLength: 8)
            trailing()
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 10)
        .frame(minHeight: 64)
        .contentShape(Rectangle())
    }
}

private struct AddButton: View {
    let label: String
    let action: () -> Void

    var body: some View {
        Button {
            Haptics.tap()
            action()
        } label: {
            Image(systemName: "plus")
                .font(.app(17, .bold))
                .foregroundStyle(Theme.onLime)
                .frame(width: 40, height: 40)
                .background(Theme.lime, in: Circle())
        }
        .buttonStyle(.pressable)
        .accessibilityLabel(label)
    }
}

/// Header for the pushed screens: title, a line of help, and an optional button.
private struct ManageHeader<Trailing: View>: View {
    let title: String
    let caption: String
    @ViewBuilder let trailing: () -> Trailing

    var body: some View {
        HStack(alignment: .top) {
            VStack(alignment: .leading, spacing: 4) {
                Text(title).font(.app(30, .semibold)).tracking(-0.6)
                Text(caption).font(.app(14)).foregroundStyle(Theme.ink2)
            }
            Spacer()
            trailing()
        }
        .padding(.top, 4)
    }
}

/// Sheet chrome shared by the editors: title, close, content, save button.
private struct EditorSheet<Content: View>: View {
    let title: String
    let canSave: Bool
    let busy: Bool
    let onSave: () -> Void
    @ViewBuilder let content: () -> Content
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Text(title).font(.app(22, .semibold))
                Spacer()
                Button { dismiss() } label: { RoundIcon(symbol: "xmark", size: 36, fill: Theme.well) }
                    .accessibilityLabel("Close")
            }
            .padding(.horizontal, Theme.pad)
            .padding(.top, 22)
            .padding(.bottom, 12)

            ScrollView {
                VStack(spacing: 14, content: content)
                    .padding(.horizontal, Theme.pad)
                    .padding(.bottom, 16)
            }
            .scrollDismissesKeyboard(.interactively)

            Button(action: onSave) {
                if busy { ProgressView().tint(Theme.onLime) } else { Text("Save") }
            }
            .buttonStyle(PrimaryButtonStyle())
            .disabled(!canSave || busy)
            .padding(.horizontal, Theme.pad)
            .padding(.bottom, 8)
        }
        .background(Theme.canvas)
        .presentationCornerRadius(30)
    }
}

private struct FieldCard<Content: View>: View {
    let label: String
    @ViewBuilder let content: () -> Content

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(label).font(.app(13, .semibold)).foregroundStyle(Theme.ink2)
            content()
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .card(padding: 16)
    }
}

private struct ColorGrid: View {
    @Binding var selection: String?

    var body: some View {
        LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 10), count: 7), spacing: 12) {
            ForEach(AppStore.colorPresets, id: \.self) { name in
                let picked = selection?.lowercased() == name
                Button {
                    Haptics.select()
                    selection = name
                } label: {
                    Circle()
                        .fill(Color.named(name) ?? Theme.ink2)
                        .frame(width: 34, height: 34)
                        .overlay {
                            if picked { Image(systemName: "checkmark").font(.app(14, .bold)).foregroundStyle(.white) }
                        }
                        .overlay(Circle().stroke(Theme.ink, lineWidth: picked ? 2 : 0).padding(-4))
                }
                .buttonStyle(.pressable)
                .accessibilityLabel(name.capitalized)
                .accessibilityAddTraits(picked ? .isSelected : [])
            }
        }
    }
}

private struct DeleteButton: View {
    let title: String
    let action: () -> Void

    var body: some View {
        Button(role: .destructive, action: action) {
            Label(title, systemImage: "trash")
                .font(.app(16, .semibold))
                .foregroundStyle(Theme.expense)
                .frame(maxWidth: .infinity, minHeight: 52)
                .background(Theme.surface, in: Capsule())
        }
        .buttonStyle(.pressable)
        .padding(.top, 4)
    }
}

private func textField(_ prompt: String, text: Binding<String>) -> some View {
    TextField("", text: text, prompt: Text(prompt).foregroundStyle(Theme.ink3))
        .font(.app(17, .medium))
        .padding(.horizontal, 16)
        .frame(height: 52)
        .background(Theme.well, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
}

// MARK: Categories

struct CategoriesView: View {
    @Environment(AppStore.self) private var store
    @State private var type: TransactionType = .expense
    @State private var editing: Category?

    var body: some View {
        let list = store.categories.filter { $0.type == type }
        ScrollView {
            VStack(spacing: 16) {
                ManageHeader(title: "Categories",
                             caption: "Emoji, name and colour show up everywhere you pick one.") {
                    AddButton(label: "New category") {
                        editing = Category(id: "", name: "", type: type, color: nil)
                    }
                }
                Picker("Type", selection: $type) {
                    Text("Expenses").tag(TransactionType.expense)
                    Text("Income").tag(TransactionType.earning)
                }
                .pickerStyle(.segmented)

                if list.isEmpty {
                    EmptyState(symbol: "tag", title: "No categories yet", message: "Tap + to add the first one.")
                        .card()
                } else {
                    ManageList {
                        ForEach(Array(list.enumerated()), id: \.element.id) { index, category in
                            if index > 0 { Divider().padding(.leading, 74) }
                            Button { editing = category } label: {
                                ManageRow(title: category.title, subtitle: subtitle(category)) {
                                    CategoryAvatar(category: category, size: 44)
                                } trailing: {
                                    Image(systemName: "chevron.right").font(.app(13, .semibold)).foregroundStyle(Theme.ink3)
                                }
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
            }
            .padding(.horizontal, Theme.pad)
            .padding(.bottom, 32)
        }
        .background(Theme.canvas)
        .toolbar(.visible, for: .navigationBar)
        .navigationBarTitleDisplayMode(.inline)
        .sheet(item: $editing) { category in
            CategoryEditor(original: category)
        }
        .onAppear { if debugOpenEditor, editing == nil { editing = store.categories.first } }
    }

    private func subtitle(_ category: Category) -> String {
        let used = store.usage[category.id].map { "Used \($0) time\($0 == 1 ? "" : "s")" } ?? "Not used yet"
        return (category.excludeFromBudget ?? false) ? "\(used) · Not in budgets" : used
    }
}

private struct CategoryEditor: View {
    @Environment(AppStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    let original: Category
    @State private var emoji = ""
    @State private var name = ""
    @State private var type: TransactionType = .expense
    @State private var color: String?
    @State private var excluded = false
    @State private var busy = false
    @State private var confirmDelete = false

    private var isNew: Bool { original.id.isEmpty }
    private var draft: Category {
        let words = name.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let glyph = emoji.first(where: \.isEmojiGlyph).map(String.init) ?? ""
        return Category(id: original.id, name: [words, glyph].filter { !$0.isEmpty }.joined(separator: " "),
                        type: type, color: color, description: original.description,
                        excludeFromBudget: type == .expense ? excluded : false)
    }

    var body: some View {
        EditorSheet(title: isNew ? "New category" : "Edit category",
                    canSave: !name.trimmingCharacters(in: .whitespaces).isEmpty,
                    busy: busy, onSave: save) {
            HStack(spacing: 14) {
                CategoryAvatar(category: draft, size: 64)
                VStack(alignment: .leading, spacing: 2) {
                    Text(draft.title.isEmpty ? "Name" : draft.title).font(.app(20, .semibold))
                        .foregroundStyle(name.isEmpty ? Theme.ink3 : Theme.ink)
                    Text(type == .expense ? "Expense" : "Income").font(.app(14)).foregroundStyle(Theme.ink2)
                }
                Spacer()
            }
            .card(padding: 16)

            FieldCard(label: "Name") {
                HStack(spacing: 10) {
                    TextField("", text: $emoji, prompt: Text("🙂").foregroundStyle(Theme.ink3))
                        .font(.app(24))
                        .multilineTextAlignment(.center)
                        .frame(width: 58, height: 52)
                        .background(Theme.well, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                        .onChange(of: emoji) { _, value in
                            // One emoji only: keep the last one typed.
                            let glyphs = value.filter(\.isEmojiGlyph)
                            let last = glyphs.last.map(String.init) ?? ""
                            if value != last { emoji = last }
                        }
                        .accessibilityLabel("Emoji")
                    textField("e.g. Groceries", text: $name)
                }
                Text("Tap the first box and switch to the emoji keyboard.")
                    .font(.app(12)).foregroundStyle(Theme.ink3)
            }

            if isNew {
                FieldCard(label: "Type") {
                    Picker("Type", selection: $type) {
                        Text("Expense").tag(TransactionType.expense)
                        Text("Income").tag(TransactionType.earning)
                    }
                    .pickerStyle(.segmented)
                }
            }

            FieldCard(label: "Colour") { ColorGrid(selection: $color) }

            if type == .expense {
                Toggle(isOn: $excluded) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Leave out of budgets").font(.app(16, .semibold))
                        Text("For transfers or savings that aren't spending.").font(.app(13)).foregroundStyle(Theme.ink2)
                    }
                }
                .tint(Theme.income)
                .card(padding: 16)
            }

            if !isNew {
                DeleteButton(title: "Delete category") { confirmDelete = true }
            }
        }
        .onAppear {
            let raw = original.name.filter { !$0.isEmojiGlyph }
            name = raw.split(whereSeparator: \.isWhitespace).joined(separator: " ")
            emoji = original.emoji ?? ""
            type = original.type
            color = original.color
            excluded = original.excludeFromBudget ?? false
        }
        .confirmationDialog("Delete \(original.title)?", isPresented: $confirmDelete, titleVisibility: .visible) {
            Button("Delete", role: .destructive) {
                Task {
                    busy = true
                    if await store.deleteCategory(original) {
                        Haptics.success()
                        store.show(.success("\(original.title) deleted"))
                        dismiss()
                    }
                    busy = false
                }
            }
        } message: {
            Text("Only possible when no transaction or recurring payment uses it.")
        }
    }

    private func save() {
        busy = true
        Task {
            if await store.saveCategory(draft) {
                Haptics.success()
                store.show(.success(isNew ? "Category added" : "Category saved"))
                dismiss()
            }
            busy = false
        }
    }
}

// MARK: Tags

struct TagsView: View {
    @Environment(AppStore.self) private var store
    @State private var editing: Tag?

    var body: some View {
        ScrollView {
            VStack(spacing: 16) {
                ManageHeader(title: "Tags", caption: "Group transactions across categories, like a trip.") {
                    AddButton(label: "New tag") { editing = Tag(id: "", name: "") }
                }
                if store.tags.isEmpty {
                    EmptyState(symbol: "number", title: "No tags yet", message: "Tap + to add one, e.g. Holidays.")
                        .card()
                } else {
                    ManageList {
                        ForEach(Array(store.tags.enumerated()), id: \.element.id) { index, tag in
                            if index > 0 { Divider().padding(.leading, 74) }
                            Button { editing = tag } label: {
                                ManageRow(title: tag.name, subtitle: count(tag)) {
                                    RoundIcon(symbol: "number", size: 44,
                                              fill: (Color.named(tag.color) ?? Theme.violet).opacity(0.14),
                                              tint: Color.named(tag.color) ?? Theme.violet)
                                } trailing: {
                                    Image(systemName: "chevron.right").font(.app(13, .semibold)).foregroundStyle(Theme.ink3)
                                }
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
            }
            .padding(.horizontal, Theme.pad)
            .padding(.bottom, 32)
        }
        .background(Theme.canvas)
        .toolbar(.visible, for: .navigationBar)
        .navigationBarTitleDisplayMode(.inline)
        .sheet(item: $editing) { TagEditor(original: $0) }
    }

    private func count(_ tag: Tag) -> String {
        let n = store.allTransactions.lazy.filter { $0.tag == tag.id }.count
        return n == 0 ? "No transactions" : "\(n) transaction\(n == 1 ? "" : "s")"
    }
}

private struct TagEditor: View {
    @Environment(AppStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    let original: Tag
    @State private var name = ""
    @State private var color: String?
    @State private var busy = false
    @State private var confirmDelete = false

    private var isNew: Bool { original.id.isEmpty }

    var body: some View {
        EditorSheet(title: isNew ? "New tag" : "Edit tag",
                    canSave: !name.trimmingCharacters(in: .whitespaces).isEmpty,
                    busy: busy, onSave: save) {
            FieldCard(label: "Name") { textField("e.g. Holidays", text: $name) }
            FieldCard(label: "Colour") { ColorGrid(selection: $color) }
            if !isNew { DeleteButton(title: "Delete tag") { confirmDelete = true } }
        }
        .onAppear { name = original.name; color = original.color }
        .confirmationDialog("Delete \(original.name)?", isPresented: $confirmDelete, titleVisibility: .visible) {
            Button("Delete", role: .destructive) {
                Task {
                    busy = true
                    if await store.deleteTag(original) {
                        Haptics.success()
                        store.show(.success("\(original.name) deleted"))
                        dismiss()
                    }
                    busy = false
                }
            }
        } message: {
            Text("Transactions keep their category; they just lose this tag.")
        }
    }

    private func save() {
        busy = true
        var tag = original
        tag.name = name.trimmingCharacters(in: .whitespacesAndNewlines)
        tag.color = color
        Task {
            if await store.saveTag(tag) {
                Haptics.success()
                store.show(.success(isNew ? "Tag added" : "Tag saved"))
                dismiss()
            }
            busy = false
        }
    }
}

// MARK: Recurring

struct RecurringView: View {
    @Environment(AppStore.self) private var store
    @State private var templates: [Recurring]?
    @State private var editing: Recurring?

    var body: some View {
        ScrollView {
            VStack(spacing: 16) {
                ManageHeader(title: "Recurring",
                             caption: "Added on their day each month. To add one, turn on Repeat monthly when you log a transaction.") {
                    EmptyView()
                }
                if let templates {
                    if templates.isEmpty {
                        EmptyState(symbol: "repeat", title: "Nothing recurring",
                                   message: "Turn on Repeat monthly when you add rent, salary or a subscription.")
                            .card()
                    } else {
                        let monthly = templates.filter(\.active).reduce(0) { $0 + ($1.type == .expense ? -$1.amount : $1.amount) }
                        HStack {
                            Text("Each month").font(.app(15, .medium)).foregroundStyle(Theme.ink2)
                            Spacer()
                            Text(Money.format(monthly, sign: true)).font(.display(20, .semibold))
                                .foregroundStyle(monthly >= 0 ? Theme.income : Theme.ink)
                        }
                        .card(padding: 16)
                        ManageList {
                            ForEach(Array(templates.enumerated()), id: \.element.id) { index, template in
                                if index > 0 { Divider().padding(.leading, 74) }
                                row(template)
                            }
                        }
                    }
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
        .sheet(item: $editing) { template in
            RecurringEditor(original: template) { updated in
                guard var list = templates else { return }
                if let updated, let i = list.firstIndex(where: { $0.id == updated.id }) {
                    list[i] = updated
                } else if updated == nil {
                    list.removeAll { $0.id == template.id }
                }
                templates = list
            }
        }
    }

    private func reload() async {
        if let rows = await store.loadRecurring() { templates = rows } else if templates == nil { templates = [] }
        if debugOpenEditor, editing == nil { editing = templates?.first }
    }

    private func row(_ template: Recurring) -> some View {
        let category = store.category(template.category)
        let amount = Money.format(template.type == .expense ? -template.amount : template.amount, sign: true)
        return Button { editing = template } label: {
            ManageRow(title: template.description,
                      subtitle: template.active ? "\(amount) · day \(template.dayOfMonth)" : "Paused · \(amount)",
                      dimmed: !template.active) {
                CategoryAvatar(category: category, size: 44)
            } trailing: {
                Toggle("Active", isOn: Binding(get: { template.active }, set: { on in setActive(template, on) }))
                    .labelsHidden()
                    .tint(Theme.income)
                    .accessibilityLabel("\(template.description) active")
            }
        }
        .buttonStyle(.plain)
    }

    private func setActive(_ template: Recurring, _ on: Bool) {
        guard let index = templates?.firstIndex(where: { $0.id == template.id }) else { return }
        Haptics.select()
        templates?[index].active = on
        var updated = template
        updated.active = on
        Task {
            if let saved = await store.saveRecurring(updated, wasActive: template.active) {
                if let i = templates?.firstIndex(where: { $0.id == saved.id }) { templates?[i] = saved }
                store.show(.info(on ? "\(template.description) is back on, from its next due day" : "\(template.description) paused"))
            } else if let i = templates?.firstIndex(where: { $0.id == template.id }) {
                templates?[i].active = template.active
            }
        }
    }
}

private struct RecurringEditor: View {
    @Environment(AppStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    let original: Recurring
    /// The saved template, or nil when it was deleted.
    let onChange: (Recurring?) -> Void
    @State private var description = ""
    @State private var amount = ""
    @State private var day = 1
    @State private var category = ""
    @State private var tag: String?
    @State private var active = true
    @State private var busy = false
    @State private var confirmDelete = false

    var body: some View {
        EditorSheet(title: "Recurring", canSave: canSave, busy: busy, onSave: save) {
            FieldCard(label: "Description") { textField("e.g. Rent", text: $description) }

            FieldCard(label: "Amount") {
                HStack(spacing: 6) {
                    Text("€").font(.display(22, .semibold)).foregroundStyle(Theme.ink3)
                    TextField("", text: $amount, prompt: Text("0,00").foregroundStyle(Theme.ink3))
                        .keyboardType(.decimalPad)
                        .font(.display(26, .semibold))
                }
                .padding(.horizontal, 16)
                .frame(height: 56)
                .background(Theme.well, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
            }

            FieldCard(label: "Day of the month") {
                Stepper(value: $day, in: 1...31) {
                    Text("Day \(day)").font(.app(17, .semibold))
                }
                Text(day > 28 ? "Added on the \(ordinal(day)), or the last day in shorter months."
                              : "Added on the \(ordinal(day)) of every month.")
                    .font(.app(12)).foregroundStyle(Theme.ink3)
            }

            FieldCard(label: "Category") {
                let options = store.categories(for: original.type)
                LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 8), count: 4), spacing: 14) {
                    ForEach(options) { option in
                        Button {
                            Haptics.select()
                            category = option.id
                        } label: {
                            VStack(spacing: 6) {
                                CategoryAvatar(category: option, size: 48)
                                    .overlay(Circle().stroke(Theme.ink, lineWidth: category == option.id ? 2 : 0).padding(-3))
                                Text(option.title).font(.app(11, category == option.id ? .semibold : .medium))
                                    .foregroundStyle(category == option.id ? Theme.ink : Theme.ink2)
                                    .lineLimit(1)
                            }
                        }
                        .buttonStyle(.pressable)
                        .accessibilityAddTraits(category == option.id ? .isSelected : [])
                    }
                }
            }

            if !store.tags.isEmpty {
                FieldCard(label: "Tag") {
                    Picker("Tag", selection: $tag) {
                        Text("None").tag(String?.none)
                        ForEach(store.tags) { Text($0.name).tag(Optional($0.id)) }
                    }
                    .pickerStyle(.menu)
                    .tint(Theme.ink)
                }
            }

            Toggle(isOn: $active) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Active").font(.app(16, .semibold))
                    Text(active ? "Last added: \(lastAdded)" : "Paused: nothing is added until you turn it back on.")
                        .font(.app(13)).foregroundStyle(Theme.ink2)
                }
            }
            .tint(Theme.income)
            .card(padding: 16)

            DeleteButton(title: "Delete recurring payment") { confirmDelete = true }
        }
        .onAppear {
            description = original.description
            amount = Keypad.text(for: original.amount)
            day = min(max(original.dayOfMonth, 1), 31)
            category = original.category
            tag = original.tag
            active = original.active
        }
        .confirmationDialog("Delete \(original.description)?", isPresented: $confirmDelete, titleVisibility: .visible) {
            Button("Delete", role: .destructive) {
                Task {
                    busy = true
                    if await store.deleteRecurring(original) {
                        Haptics.success()
                        store.show(.success("\(original.description) won't repeat any more"))
                        onChange(nil)
                        dismiss()
                    }
                    busy = false
                }
            }
        } message: {
            Text("Transactions already added stay as they are.")
        }
    }

    private var value: Double { Keypad.value(of: amount) }
    private var canSave: Bool {
        !description.trimmingCharacters(in: .whitespaces).isEmpty && value > 0 && !category.isEmpty
    }

    private var lastAdded: String {
        let parts = original.lastPeriod.split(separator: "-")
        guard parts.count == 2, let y = Int(parts[0]), let m = Int(parts[1]), (1...12).contains(m) else { return original.lastPeriod }
        return MonthKey(year: y, month: m).title
    }

    private func ordinal(_ n: Int) -> String {
        let suffix = (11...13).contains(n % 100) ? "th" : [1: "st", 2: "nd", 3: "rd"][n % 10] ?? "th"
        return "\(n)\(suffix)"
    }

    private func save() {
        busy = true
        var updated = original
        updated.description = description.trimmingCharacters(in: .whitespacesAndNewlines)
        updated.amount = (value * 100).rounded() / 100
        updated.dayOfMonth = day
        updated.category = category
        updated.tag = tag
        updated.active = active
        Task {
            if let saved = await store.saveRecurring(updated, wasActive: original.active) {
                Haptics.success()
                store.show(.success("Recurring payment saved"))
                onChange(saved)
                dismiss()
            }
            busy = false
        }
    }
}
