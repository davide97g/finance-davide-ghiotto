import SwiftUI

// MARK: Surfaces

struct CardStyle: ViewModifier {
    var padding: CGFloat = 18
    var fill: Color = Theme.surface
    func body(content: Content) -> some View {
        content
            .padding(padding)
            .background(fill, in: RoundedRectangle(cornerRadius: Theme.radius, style: .continuous))
    }
}

extension View {
    func card(padding: CGFloat = 18, fill: Color = Theme.surface) -> some View {
        modifier(CardStyle(padding: padding, fill: fill))
    }
}

// MARK: Buttons

struct RoundIcon: View {
    let symbol: String
    var size: CGFloat = 46
    var fill: Color = Theme.surface
    var tint: Color = Theme.ink
    var badge: Bool = false

    var body: some View {
        Image(systemName: symbol)
            .font(.system(size: size * 0.36, weight: .semibold))
            .foregroundStyle(tint)
            .frame(width: size, height: size)
            .background(fill, in: Circle())
            .overlay(alignment: .topTrailing) {
                if badge {
                    Circle().fill(Theme.lime).frame(width: 10, height: 10)
                        .overlay(Circle().stroke(Theme.surface, lineWidth: 2))
                        .offset(x: -3, y: 3)
                }
            }
            .contentShape(Circle())
    }
}

struct PrimaryButtonStyle: ButtonStyle {
    var fill: Color = Theme.lime
    var ink: Color = Theme.ink
    @Environment(\.isEnabled) private var enabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 17, weight: .semibold))
            .foregroundStyle(enabled ? ink : Theme.ink3)
            .frame(maxWidth: .infinity, minHeight: 58)
            .background(enabled ? fill : Theme.chip, in: Capsule())
            .scaleEffect(configuration.isPressed ? 0.97 : 1)
            .animation(.snappy(duration: 0.2), value: configuration.isPressed)
    }
}

struct PressableStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? 0.96 : 1)
            .opacity(configuration.isPressed ? 0.85 : 1)
            .animation(.snappy(duration: 0.18), value: configuration.isPressed)
    }
}

extension ButtonStyle where Self == PressableStyle {
    static var pressable: PressableStyle { PressableStyle() }
}

// MARK: Chips

struct Chip: View {
    let title: String
    var selected = false
    var dot: Color? = nil
    var action: () -> Void

    var body: some View {
        Button {
            Haptics.select()
            action()
        } label: {
            HStack(spacing: 6) {
                if let dot { Circle().fill(dot).frame(width: 8, height: 8) }
                Text(title).lineLimit(1)
            }
            .font(.system(size: 15, weight: selected ? .semibold : .medium))
            .foregroundStyle(Theme.ink)
            .padding(.horizontal, 16)
            .frame(height: 40)
            .background(selected ? Theme.lime : Theme.surface, in: Capsule())
            .overlay(Capsule().stroke(selected ? Color.clear : Theme.line, lineWidth: 1))
        }
        .buttonStyle(.pressable)
    }
}

// MARK: Amounts

/// Big balance: whole part in ink, cents a step lighter, like a bank app.
struct AmountView: View {
    let value: Double
    var size: CGFloat = 44
    var showSign = false
    var color: Color = Theme.ink

    var body: some View {
        let parts = Money.parts(value)
        HStack(alignment: .firstTextBaseline, spacing: 0) {
            if value < 0 { Text("−") }
            else if showSign && value > 0 { Text("+") }
            Text("€").font(.display(size * 0.62, .semibold)).foregroundStyle(color.opacity(0.55))
                .padding(.trailing, size * 0.08)
            Text(parts.whole)
            Text(",\(parts.cents)").foregroundStyle(color.opacity(0.38))
        }
        .font(.display(size, .semibold))
        .foregroundStyle(color)
        .tracking(-size * 0.025)
        .contentTransition(.numericText(value: value))
        .lineLimit(1)
        .minimumScaleFactor(0.5)
    }
}

// MARK: Category avatar

struct CategoryAvatar: View {
    let category: Category?
    var size: CGFloat = 46

    var body: some View {
        let color = Color.named(category?.color) ?? Theme.ink2
        ZStack {
            Circle().fill(color.opacity(0.14))
            if let emoji = category?.emoji {
                Text(emoji).font(.system(size: size * 0.46))
            } else if let symbol = CategorySymbol.symbol(for: category?.name) {
                Image(systemName: symbol)
                    .font(.system(size: size * 0.40, weight: .semibold))
                    .foregroundStyle(color)
            } else {
                Text(CategorySymbol.initials(category?.title))
                    .font(.system(size: size * 0.34, weight: .bold))
                    .foregroundStyle(color)
            }
        }
        .frame(width: size, height: size)
    }
}

/// Names like "travel ✈️": the emoji becomes the avatar, the words the label.
extension Category {
    var emoji: String? { CategoryName.parse(name).emoji }
    var title: String { CategoryName.parse(name).title }
}

enum CategoryName {
    struct Parts { let emoji: String?; let title: String }
    nonisolated(unsafe) private static var cache: [String: Parts] = [:]

    static func parse(_ name: String) -> Parts {
        if let hit = cache[name] { return hit }
        var emoji = ""
        var text = ""
        for character in name {
            if character.isEmojiGlyph { emoji.append(character) } else { text.append(character) }
        }
        let words = text.split(whereSeparator: \.isWhitespace).joined(separator: " ")
        let title = words.isEmpty ? name : words.prefix(1).uppercased() + words.dropFirst()
        let parts = Parts(emoji: emoji.isEmpty ? nil : String(emoji.prefix(1)), title: title)
        cache[name] = parts
        return parts
    }
}

extension Character {
    var isEmojiGlyph: Bool {
        guard let first = unicodeScalars.first else { return false }
        return first.properties.isEmojiPresentation || (unicodeScalars.count > 1 && first.properties.isEmoji && first.value > 0x238C)
    }
}

/// Category names are free text (mostly Italian); keyword match to an SF Symbol,
/// falling back to initials.
enum CategorySymbol {
    private static let table: [(keys: [String], symbol: String)] = [
        (["spesa", "grocer", "supermerc", "alimentari", "food"], "cart.fill"),
        (["ristor", "restaur", "pizza", "cena", "pranzo", "dinner", "lunch", "sushi"], "fork.knife"),
        (["bar", "caff", "coffee", "colazion", "aperitiv"], "cup.and.saucer.fill"),
        (["benzin", "carbur", "fuel", "gas station", "diesel"], "fuelpump.fill"),
        (["auto", "car", "macchin", "moto", "parchegg", "park", "autostrad", "toll"], "car.fill"),
        (["treno", "train", "bus", "metro", "trasport", "transport", "taxi", "uber"], "tram.fill"),
        (["viagg", "travel", "vacanz", "holiday", "volo", "flight", "hotel"], "airplane"),
        (["casa", "home", "affitto", "rent", "mutuo", "mortgage", "condomin"], "house.fill"),
        (["bollett", "luce", "energia", "electric", "utilit", "acqua", "water"], "bolt.fill"),
        (["internet", "telefon", "phone", "mobile", "wifi", "fibra"], "wifi"),
        (["salute", "health", "medic", "farmac", "pharma", "doctor", "dentist", "visita"], "cross.case.fill"),
        (["sport", "palestra", "gym", "fitness", "piscina", "corsa"], "figure.run"),
        (["abbigl", "vestit", "cloth", "scarpe", "shoes", "moda", "fashion"], "tshirt.fill"),
        (["shopping", "acquist", "amazon"], "bag.fill"),
        (["regal", "gift", "present"], "gift.fill"),
        (["svago", "divert", "entertain", "cinema", "concert", "teatro", "giochi", "game", "hobby", "uscit"], "sparkles"),
        (["abbonam", "subscr", "netflix", "spotify", "streaming"], "play.rectangle.fill"),
        (["tecnolog", "tech", "elettron", "computer", "software"], "desktopcomputer"),
        (["animal", "pet", "cane", "gatto", "dog", "cat", "veterin"], "pawprint.fill"),
        (["bimb", "figli", "kid", "child", "baby", "scuola", "school", "asilo"], "figure.and.child.holdinghands"),
        (["istruz", "educa", "corso", "course", "libri", "book", "universit"], "book.fill"),
        (["tasse", "tax", "imposte", "f24", "multa", "fine"], "building.columns.fill"),
        (["assicur", "insur"], "shield.fill"),
        (["bellezza", "beauty", "parrucch", "barbier", "hair", "cosmet"], "scissors"),
        (["stipend", "salar", "paga", "busta", "payroll", "wage"], "briefcase.fill"),
        (["bonus", "premio", "rimbors", "refund", "cashback"], "arrow.uturn.down"),
        (["invest", "azion", "etf", "crypto", "borsa", "dividend", "interess"], "chart.line.uptrend.xyaxis"),
        (["rispar", "saving"], "banknote.fill"),
        (["freelance", "consulen", "fattur", "invoice", "lavoro", "work"], "laptopcomputer"),
        (["vendit", "sale", "sold", "usato"], "tag.fill"),
        (["casa e", "arred", "furnit", "ikea", "mobili"], "sofa.fill"),
        (["manutenz", "riparaz", "repair", "lavori"], "wrench.and.screwdriver.fill"),
        (["donaz", "charity", "benefic"], "heart.fill"),
        (["altro", "other", "varie", "misc"], "square.grid.2x2.fill"),
    ]

    static func symbol(for name: String?) -> String? {
        guard let name = name?.lowercased(), !name.isEmpty else { return nil }
        let words = name.split(whereSeparator: { !$0.isLetter && !$0.isNumber }).map(String.init)
        for entry in table {
            for key in entry.keys {
                // Short keys ("bar", "car", "pet") must match a whole word.
                if key.count <= 3 ? words.contains(key) : name.contains(key) { return entry.symbol }
            }
        }
        return nil
    }

    static func initials(_ name: String?) -> String {
        guard let name, !name.isEmpty else { return "?" }
        let parts = name.split(separator: " ").prefix(2)
        if parts.count == 2 { return parts.compactMap(\.first).map(String.init).joined().uppercased() }
        return String(name.prefix(2)).uppercased()
    }
}

// MARK: Sections

struct SectionHeader: View {
    let title: String
    var action: String? = nil
    var onAction: (() -> Void)? = nil

    var body: some View {
        HStack {
            Text(title).font(.system(size: 20, weight: .semibold)).foregroundStyle(Theme.ink)
            Spacer()
            if let action, let onAction {
                Button(action: onAction) {
                    HStack(spacing: 2) {
                        Text(action)
                        Image(systemName: "chevron.right").font(.system(size: 12, weight: .semibold))
                    }
                    .font(.system(size: 15, weight: .medium))
                    .foregroundStyle(Theme.ink2)
                }
            }
        }
    }
}

// MARK: Transaction row

struct TransactionRow: View {
    @Environment(AppStore.self) private var store
    let transaction: Transaction
    var showDate = false

    var body: some View {
        let category = store.category(transaction.category)
        let tag = store.tag(transaction.tag)
        let pending = store.isPending(transaction.id)
        HStack(spacing: 14) {
            CategoryAvatar(category: category)
            VStack(alignment: .leading, spacing: 3) {
                Text(transaction.description.isEmpty ? (category?.title ?? "Transaction") : transaction.description)
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(Theme.ink)
                    .lineLimit(1)
                HStack(spacing: 5) {
                    Text(showDate ? transaction.day.formatted(.dateTime.day().month(.abbreviated)) : (category?.title ?? "—"))
                    if let tag {
                        Text("·")
                        Text(tag.name)
                    }
                    if transaction.recurringId != nil {
                        Image(systemName: "repeat").font(.system(size: 10, weight: .bold))
                    }
                }
                .font(.system(size: 13, weight: .medium))
                .foregroundStyle(Theme.ink2)
                .lineLimit(1)
            }
            Spacer(minLength: 8)
            VStack(alignment: .trailing, spacing: 3) {
                Text(Money.format(transaction.signedAmount, sign: true))
                    .font(.display(16, .semibold))
                    .foregroundStyle(transaction.type == .earning ? Theme.income : Theme.ink)
                if pending {
                    Label("Not synced", systemImage: "icloud.slash")
                        .labelStyle(.titleAndIcon)
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(Theme.ink3)
                } else if showDate || transaction.type == .earning {
                    Text(transaction.type == .earning ? "Income" : (category?.title ?? ""))
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(Theme.ink3)
                        .lineLimit(1)
                }
            }
        }
        .padding(.vertical, 9)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityHint("Opens the transaction")
    }
}

struct DayHeader: View {
    let date: Date
    var total: Double? = nil

    var body: some View {
        HStack {
            Text(DateFormatting.sectionTitle(date).uppercased())
            Spacer()
            if let total { Text(Money.format(total, sign: true)) }
        }
        .font(.system(size: 12, weight: .semibold))
        .tracking(0.6)
        .foregroundStyle(Theme.ink3)
        .padding(.top, 14)
        .padding(.bottom, 4)
    }
}

// MARK: Toast

struct ToastView: View {
    let toast: Toast
    var body: some View {
        HStack(spacing: 10) {
            Image(systemName: toast.kind == .success ? "checkmark.circle.fill" : toast.kind == .info ? "info.circle.fill" : "exclamationmark.triangle.fill")
                .foregroundStyle(toast.kind == .success ? Theme.lime : toast.kind == .info ? Color.white.opacity(0.8) : Color(hex: "#FF8A7A"))
            Text(toast.message).font(.system(size: 15, weight: .medium)).foregroundStyle(.white)
                .lineLimit(2)
        }
        .padding(.horizontal, 18)
        .padding(.vertical, 14)
        .background(Theme.ink, in: Capsule())
        .shadow(color: .black.opacity(0.18), radius: 20, y: 8)
        .padding(.horizontal, 24)
    }
}

// MARK: Empty state

struct EmptyState: View {
    let symbol: String
    let title: String
    let message: String

    var body: some View {
        VStack(spacing: 10) {
            RoundIcon(symbol: symbol, size: 56, fill: Theme.well, tint: Theme.ink2)
            Text(title).font(.system(size: 17, weight: .semibold)).foregroundStyle(Theme.ink)
            Text(message).font(.system(size: 14)).foregroundStyle(Theme.ink2).multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 28)
    }
}
