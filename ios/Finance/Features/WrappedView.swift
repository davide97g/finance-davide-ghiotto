import SwiftUI

// "Year in review": full-screen story cards, tap or swipe to advance.

struct WrappedYear: Identifiable {
    let year: Int
    var id: Int { year }
}

// MARK: Entry points

/// Home, in December: this year's story.
struct WrappedHomeCard: View {
    @Environment(AppStore.self) private var store
    @State private var presented: WrappedYear?

    private var year: Int { MonthKey.current.year }

    var body: some View {
        if YearReview.isAvailable(year: year), !store.transactions(year: year).isEmpty {
            Button { Haptics.tap(); presented = WrappedYear(year: year) } label: {
                HStack(spacing: 14) {
                    Text(String(year % 100))
                        .font(.app(22, .heavy))
                        .tracking(-1)
                        .foregroundStyle(Theme.onLime)
                        .frame(width: 46, height: 46)
                        .background(Theme.lime, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Your \(String(year)), wrapped").font(.app(17, .semibold)).foregroundStyle(Color(hex: "#F2F4EF"))
                        Text("Where the money went, in a few taps").font(.app(13, .medium)).foregroundStyle(Color(hex: "#A3A79F"))
                    }
                    Spacer(minLength: 6)
                    Image(systemName: "play.fill").font(.app(14, .bold)).foregroundStyle(Theme.lime)
                }
                .card(padding: 16, fill: Color(hex: "#121411"))
                // Keeps the dark card apart from the dark-mode canvas.
                .overlay(RoundedRectangle(cornerRadius: Theme.radius, style: .continuous).strokeBorder(Theme.lime.opacity(0.22), lineWidth: 1))
            }
            .buttonStyle(.pressable)
            .fullScreenCover(item: $presented) { WrappedView(year: $0.year) }
            #if DEBUG
            .onAppear {
                if UserDefaults.standard.string(forKey: "initialTab") == "wrapped" {
                    let debugYear = UserDefaults.standard.integer(forKey: "wrappedYear")
                    presented = WrappedYear(year: debugYear > 0 ? debugYear : year)
                }
            }
            #endif
        }
    }
}

/// Stats, Year mode: the story of the year on screen.
struct WrappedRow: View {
    let year: Int
    @Environment(AppStore.self) private var store
    @State private var presented: WrappedYear?

    var body: some View {
        if YearReview.isAvailable(year: year), !store.transactions(year: year).isEmpty {
            Button { Haptics.tap(); presented = WrappedYear(year: year) } label: {
                HStack(spacing: 12) {
                    Image(systemName: "sparkles")
                        .font(.app(15, .bold))
                        .foregroundStyle(Theme.onLime)
                        .frame(width: 38, height: 38)
                        .background(Theme.lime, in: Circle())
                    VStack(alignment: .leading, spacing: 1) {
                        Text("\(String(year)) wrapped").font(.app(15, .semibold)).foregroundStyle(Theme.ink)
                        Text("Your year in review").font(.app(12, .medium)).foregroundStyle(Theme.ink2)
                    }
                    Spacer()
                    Image(systemName: "chevron.right").font(.app(13, .semibold)).foregroundStyle(Theme.ink3)
                }
                .card(padding: 14)
            }
            .buttonStyle(.pressable)
            .fullScreenCover(item: $presented) { WrappedView(year: $0.year) }
        }
    }
}

// MARK: Story

/// Fixed colors: the story looks the same in light and dark mode, and in the shared image.
struct StoryPalette {
    let background: Color
    let ink: Color
    let soft: Color
    let accent: Color

    static let dark = StoryPalette(background: Color(hex: "#0D0E0C"), ink: Color(hex: "#F2F4EF"),
                                   soft: Color(hex: "#A3A79F"), accent: Color(hex: "#D4F36A"))
    static let lime = StoryPalette(background: Color(hex: "#D4F36A"), ink: Color(hex: "#121411"),
                                   soft: Color(hex: "#121411").opacity(0.62), accent: Color(hex: "#121411"))
    static let violet = StoryPalette(background: Color(hex: "#7B6CF6"), ink: .white,
                                     soft: .white.opacity(0.75), accent: Color(hex: "#D4F36A"))
}

enum StoryCard: Int, CaseIterable, Identifiable {
    case intro, totals, savings, categories, month, biggest, days, count, outro
    var id: Int { rawValue }

    var palette: StoryPalette {
        switch self {
        case .intro, .categories, .biggest, .count: return .dark
        case .totals, .month, .outro: return .lime
        case .savings, .days: return .violet
        }
    }

    static func sequence(for review: YearReview) -> [StoryCard] {
        guard !review.isEmpty else { return [.intro] }
        return allCases.filter { card in
            switch card {
            case .savings: return review.savingRate != nil
            case .categories: return !review.topCategories.isEmpty
            case .month: return review.topMonth != nil
            case .biggest: return review.biggest != nil
            case .days: return review.busiestDay != nil
            default: return true
            }
        }
    }
}

/// What a card needs to draw a category, resolved up front so the card can
/// also be rendered to an image outside the environment.
struct StoryCategory {
    let title: String
    let emoji: String?
    let color: Color
}

struct WrappedView: View {
    let year: Int
    @Environment(AppStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var review: YearReview?
    @State private var index = 0
    @State private var forward = true
    @State private var started = Date.now
    @State private var pausedAt: Date?
    @State private var pausedFor: TimeInterval = 0
    @State private var pressStart: Date?
    @State private var shared: SharedImage?
    @State private var width: CGFloat = 390

    static let duration: TimeInterval = 7

    var body: some View {
        let review = review ?? YearReview.make(year: year, transactions: [], previous: [], counts: { _ in true })
        let cards = StoryCard.sequence(for: review)
        let card = cards[min(index, cards.count - 1)]
        let categories = lookup(review)

        ZStack {
            card.palette.background.ignoresSafeArea()
            StoryPage(card: card, review: review, categories: categories, animated: true)
                .id(card)
                .transition(.asymmetric(
                    insertion: .move(edge: forward ? .trailing : .leading).combined(with: .opacity),
                    removal: .move(edge: forward ? .leading : .trailing).combined(with: .opacity)))
        }
        .overlay(alignment: .top) { topBar(cards: cards, card: card) }
        .overlay(alignment: .bottom) {
            if card == .outro {
                Button { share(card, review: review, categories: categories) } label: {
                    Label("Share my year", systemImage: "square.and.arrow.up")
                        .font(.app(17, .semibold))
                        .foregroundStyle(Color(hex: "#D4F36A"))
                        .frame(maxWidth: .infinity, minHeight: 58)
                        .background(Color(hex: "#121411"), in: Capsule())
                }
                .buttonStyle(.pressable)
                .padding(.horizontal, 28)
                .padding(.bottom, 24)
                .transition(.opacity)
            }
        }
        .contentShape(Rectangle())
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .gesture(storyGesture(count: cards.count))
        .animation(.smooth(duration: 0.45), value: index)
        .statusBarHidden()
        .task(id: "\(index)|\(pausedAt == nil)|\(cards.count)") {
            // Auto-advance, except on the last card and while held.
            guard pausedAt == nil, index < cards.count - 1 else { return }
            let left = Self.duration * (1 - progress(at: .now))
            try? await Task.sleep(for: .seconds(max(left, 0.05)))
            guard !Task.isCancelled else { return }
            step(1, count: cards.count)
        }
        .task {
            await store.loadYear(year)
            await store.loadYear(year - 1)
        }
        .onAppear { rebuild() }
        .onChange(of: store.allTransactions.count) { rebuild() }
        .sheet(item: $shared) { ShareSheet(items: [$0.image]).presentationDetents([.medium, .large]) }
        #if DEBUG
        .onAppear {
            let start = UserDefaults.standard.integer(forKey: "wrappedCard")
            if start > 0 { index = start; pausedAt = .now }
            // `-wrappedExport <path>`: write the share image of that card, to check the renderer.
            if let path = UserDefaults.standard.string(forKey: "wrappedExport") {
                let review = YearReview.make(year: year, transactions: store.transactions(year: year),
                                             previous: store.transactions(year: year - 1), counts: store.counts(toward:))
                let cards = StoryCard.sequence(for: review)
                let image = Self.render(cards[min(index, cards.count - 1)], review: review, categories: lookup(review))
                try? image?.pngData()?.write(to: URL(fileURLWithPath: path))
            }
        }
        #endif
    }

    private func rebuild() {
        review = YearReview.make(year: year, transactions: store.transactions(year: year),
                                 previous: store.transactions(year: year - 1), counts: store.counts(toward:))
    }

    private func lookup(_ review: YearReview) -> [String: StoryCategory] {
        var ids = Set(review.topCategories.map(\.id))
        if let biggest = review.biggest { ids.insert(biggest.category) }
        var result: [String: StoryCategory] = [:]
        for id in ids {
            let category = store.category(id)
            result[id] = StoryCategory(title: category?.title ?? "Other", emoji: category?.emoji,
                                       color: Color.named(category?.color) ?? Theme.ink2)
        }
        return result
    }

    // MARK: Progress

    private func progress(at now: Date) -> Double {
        let held = pausedAt.map { now.timeIntervalSince($0) } ?? 0
        return min(max((now.timeIntervalSince(started) - pausedFor - held) / Self.duration, 0), 1)
    }

    private func step(_ delta: Int, count: Int) {
        let target = index + delta
        guard target >= 0 else { restartCard(); return }
        guard target < count else { return }
        Haptics.select()
        forward = delta > 0
        index = target
        restartCard()
    }

    private func restartCard() {
        started = .now
        pausedFor = 0
        pausedAt = nil
    }

    private func pause(_ on: Bool) {
        if on, pausedAt == nil { pausedAt = .now }
        if !on, let at = pausedAt {
            pausedFor += Date.now.timeIntervalSince(at)
            pausedAt = nil
        }
    }

    /// One gesture for everything: a tap goes back (left third) or forward,
    /// a hold pauses, a horizontal swipe changes card, a swipe down closes.
    private func storyGesture(count: Int) -> some Gesture {
        DragGesture(minimumDistance: 0)
            .onChanged { _ in
                if pressStart == nil {
                    pressStart = .now
                    pause(true)
                }
            }
            .onEnded { value in
                let held = Date.now.timeIntervalSince(pressStart ?? .now)
                pressStart = nil
                pause(false)
                let dx = value.translation.width, dy = value.translation.height
                if dy > 110, abs(dy) > abs(dx) { dismiss(); return }
                if abs(dx) > 50, abs(dx) > abs(dy) { step(dx < 0 ? 1 : -1, count: count); return }
                guard held < 0.3, abs(dx) < 10, abs(dy) < 10 else { return }
                step(value.location.x < width / 3 ? -1 : 1, count: count)
            }
    }

    // MARK: Chrome

    private func topBar(cards: [StoryCard], card: StoryCard) -> some View {
        let palette = card.palette
        return VStack(spacing: 12) {
            TimelineView(.animation(paused: pausedAt != nil)) { context in
                HStack(spacing: 4) {
                    ForEach(cards.indices, id: \.self) { i in
                        GeometryReader { geo in
                            Capsule().fill(palette.ink.opacity(0.22))
                                .overlay(alignment: .leading) {
                                    Capsule().fill(palette.ink)
                                        .frame(width: geo.size.width * (i < index ? 1 : i > index ? 0 : (index == cards.count - 1 ? 1 : progress(at: context.date))))
                                }
                        }
                        .frame(height: 3)
                    }
                }
            }
            HStack {
                Text("\(String(year)) wrapped").font(.app(14, .bold)).foregroundStyle(palette.ink)
                Spacer()
                Button { share(card, review: review ?? .empty(year), categories: lookup(review ?? .empty(year))) } label: {
                    Image(systemName: "square.and.arrow.up").frame(width: 40, height: 40)
                }
                .accessibilityLabel("Share this card")
                Button { dismiss() } label: { Image(systemName: "xmark").frame(width: 40, height: 40) }
                    .accessibilityLabel("Close")
            }
            .font(.app(16, .bold))
            .foregroundStyle(palette.ink)
        }
        .padding(.horizontal, 16)
        .padding(.top, 10)
    }

    // MARK: Share

    struct SharedImage: Identifiable {
        let id = UUID()
        let image: UIImage
    }

    /// The card at story size (1080×1920), without the controls.
    @MainActor
    private func share(_ card: StoryCard, review: YearReview, categories: [String: StoryCategory]) {
        pause(true)
        guard let image = Self.render(card, review: review, categories: categories) else { return }
        Haptics.tap()
        shared = SharedImage(image: image)
    }

    @MainActor
    static func render(_ card: StoryCard, review: YearReview, categories: [String: StoryCategory]) -> UIImage? {
        let page = StoryPage(card: card, review: review, categories: categories, animated: false, forImage: true)
            .frame(width: 360, height: 640)
            .background(card.palette.background)
            .environment(\.colorScheme, .dark)
            .environment(\.dynamicTypeSize, .large)
        let renderer = ImageRenderer(content: page)
        renderer.scale = 3
        return renderer.uiImage
    }
}

extension YearReview {
    static func empty(_ year: Int) -> YearReview {
        make(year: year, transactions: [], previous: [], counts: { _ in true })
    }
}

struct ShareSheet: UIViewControllerRepresentable {
    let items: [Any]
    func makeUIViewController(context: Context) -> UIActivityViewController {
        UIActivityViewController(activityItems: items, applicationActivities: nil)
    }
    func updateUIViewController(_ controller: UIActivityViewController, context: Context) {}
}

// MARK: Pages

private struct StoryPage: View {
    let card: StoryCard
    let review: YearReview
    let categories: [String: StoryCategory]
    var animated: Bool
    var forImage = false
    @State private var shown = false

    private var p: StoryPalette { card.palette }
    private var visible: Bool { !animated || shown }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            content
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
            if forImage {
                HStack(spacing: 6) {
                    Circle().fill(p.accent).frame(width: 8, height: 8)
                    Text("Finance · \(String(review.year)) wrapped").font(.system(size: 12, weight: .semibold))
                }
                .foregroundStyle(p.soft)
                .padding(.top, 16)
            }
        }
        .foregroundStyle(p.ink)
        .padding(.horizontal, forImage ? 26 : 28)
        .padding(.top, forImage ? 34 : 96)
        .padding(.bottom, forImage ? 24 : (card == .outro ? 110 : 48))
        .onAppear {
            guard animated else { return }
            withAnimation(.spring(response: 0.6, dampingFraction: 0.82).delay(0.12)) { shown = true }
        }
    }

    /// Staggered rise-in for the lines of a card.
    private func rise(_ order: Int) -> some ViewModifier {
        RiseIn(visible: visible, delay: Double(order) * 0.09)
    }

    @ViewBuilder
    private var content: some View {
        switch card {
        case .intro: intro
        case .totals: totals
        case .savings: savings
        case .categories: topCategories
        case .month: month
        case .biggest: biggest
        case .days: days
        case .count: count
        case .outro: outro
        }
    }

    private func big(_ text: String, _ size: CGFloat, color: Color? = nil) -> some View {
        Text(text)
            .font(.system(size: size, weight: .heavy))
            .tracking(-size * 0.04)
            .foregroundStyle(color ?? p.ink)
            .lineLimit(1)
            .minimumScaleFactor(0.4)
    }

    private func line(_ text: String, _ size: CGFloat = 26, weight: Font.Weight = .semibold, soft: Bool = false) -> some View {
        Text(text)
            .font(.system(size: size, weight: weight))
            .foregroundStyle(soft ? p.soft : p.ink)
            .fixedSize(horizontal: false, vertical: true)
    }

    // MARK: Cards

    private var intro: some View {
        VStack(alignment: .leading, spacing: 4) {
            Spacer()
            line("Your", 44, weight: .bold).modifier(rise(0))
            big(String(review.year), 132, color: p.accent).modifier(rise(1))
            line("in money", 44, weight: .bold).modifier(rise(2))
            Spacer()
            line(review.isEmpty ? "Nothing logged in \(String(review.year)) yet."
                 : "\(review.transactionCount.formatted()) transactions, one story. Tap to begin.", 17, weight: .medium, soft: true)
                .modifier(rise(3))
        }
    }

    private var totals: some View {
        VStack(alignment: .leading, spacing: 6) {
            Spacer()
            line("You spent").modifier(rise(0))
            big(Money.compact(review.spent), 68).modifier(rise(1))
            line("and earned").padding(.top, 18).modifier(rise(2))
            big(Money.compact(review.earned), 68).modifier(rise(3))
            Spacer()
            if let before = review.previousSpent, before > 0 {
                let change = (review.spent - before) / before
                line(abs(change) < 0.01 ? "About the same spending as \(String(review.year - 1))."
                     : "\(Money.percent(abs(change))) \(change < 0 ? "less" : "more") spending than in \(String(review.year - 1)).",
                     19, weight: .semibold, soft: true)
                    .modifier(rise(4))
            }
        }
    }

    private var savings: some View {
        VStack(alignment: .leading, spacing: 6) {
            Spacer()
            line(review.net >= 0 ? "You kept" : "You spent").modifier(rise(0))
            big(Money.percent(abs(review.savingRate ?? 0)), 140, color: p.accent).modifier(rise(1))
            line(review.net >= 0 ? "of everything that came in." : "more than came in.").modifier(rise(2))
            if let rate = review.savingRate, let before = review.previousSavingRate {
                let up = rate >= before
                let same = Money.percent(rate) == Money.percent(before)
                HStack(spacing: 6) {
                    Image(systemName: same ? "equal" : up ? "arrow.up.right" : "arrow.down.right")
                    Text(same ? "Same as in \(String(review.year - 1))"
                         : "\(up ? "Up" : "Down") from \(Money.percent(before)) in \(String(review.year - 1))")
                }
                .font(.system(size: 16, weight: .bold))
                .foregroundStyle(Color(hex: "#121411"))
                .padding(.horizontal, 14)
                .frame(height: 36)
                .background(p.accent, in: Capsule())
                .padding(.top, 18)
                .modifier(rise(3))
            }
            Spacer()
            line(review.net >= 0 ? "\(Money.compact(review.net)) put aside in \(String(review.year))."
                 : "\(Money.compact(-review.net)) more out than in.", 19, soft: true)
                .modifier(rise(4))
        }
    }

    private var topCategories: some View {
        let top = review.topCategories
        let largest = top.first?.total ?? 1
        return VStack(alignment: .leading, spacing: 14) {
            line("Where it went", 36, weight: .heavy).modifier(rise(0))
            line("Your top \(top.count) of \(review.categoryCount) categories", 16, weight: .medium, soft: true)
                .modifier(rise(0))
            Spacer(minLength: 8)
            ForEach(Array(top.enumerated()), id: \.element.id) { i, entry in
                let category = categories[entry.id]
                HStack(spacing: 14) {
                    Text(category?.emoji ?? "•")
                        .font(.system(size: 26))
                        .frame(width: 52, height: 52)
                        .background((category?.color ?? p.soft).opacity(0.28), in: Circle())
                    VStack(alignment: .leading, spacing: 6) {
                        HStack(alignment: .firstTextBaseline) {
                            Text(category?.title ?? "Other").font(.system(size: 18, weight: .bold)).lineLimit(1)
                            Spacer(minLength: 6)
                            Text(Money.compact(entry.total)).font(.system(size: 18, weight: .bold)).monospacedDigit()
                        }
                        GeometryReader { geo in
                            Capsule().fill(i == 0 ? p.accent : p.ink.opacity(0.5))
                                .frame(width: visible ? max(6, geo.size.width * entry.total / largest) : 6)
                        }
                        .frame(height: 6)
                    }
                }
                .modifier(rise(i + 1))
            }
            Spacer()
            if review.spent > 0, let first = top.first {
                line("\(categories[first.id]?.title ?? "Other") alone took \(Money.percent(first.total / review.spent)) of the year's spending.",
                     17, weight: .medium, soft: true)
                    .modifier(rise(7))
            }
        }
    }

    private var month: some View {
        let top = review.topMonth ?? 1
        let highest = review.monthly.max() ?? 1
        let activeMonths = review.monthly.filter { $0 > 0 }
        let average = activeMonths.isEmpty ? 0 : activeMonths.reduce(0, +) / Double(activeMonths.count)
        return VStack(alignment: .leading, spacing: 6) {
            line("The priciest month was").modifier(rise(0))
            big(DateFormatting.months[top - 1], 64).modifier(rise(1))
            line(Money.compact(review.monthly[top - 1]), 32, weight: .bold).modifier(rise(2))
            Spacer(minLength: 24)
            HStack(alignment: .bottom, spacing: 6) {
                ForEach(0..<12, id: \.self) { i in
                    VStack(spacing: 6) {
                        RoundedRectangle(cornerRadius: 5, style: .continuous)
                            .fill(i == top - 1 ? p.ink : p.ink.opacity(0.22))
                            .frame(height: visible ? max(4, 190 * review.monthly[i] / max(highest, 1)) : 4)
                        Text(String(DateFormatting.months[i].prefix(1)))
                            .font(.system(size: 12, weight: .bold))
                            .foregroundStyle(i == top - 1 ? p.ink : p.soft)
                    }
                    .frame(maxWidth: .infinity)
                }
            }
            .frame(height: 216, alignment: .bottom)
            .modifier(rise(3))
            Spacer()
            line("A typical month: \(Money.compact(average)).", 19, soft: true).modifier(rise(4))
        }
    }

    private var biggest: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let t = review.biggest {
                let category = categories[t.category]
                Spacer()
                line("Your biggest single expense").modifier(rise(0))
                Text(category?.emoji ?? "💸")
                    .font(.system(size: 64))
                    .frame(width: 112, height: 112)
                    .background((category?.color ?? p.soft).opacity(0.3), in: Circle())
                    .padding(.vertical, 14)
                    .modifier(rise(1))
                big(Money.compact(t.amount), 72, color: p.accent).modifier(rise(2))
                line(t.description.isEmpty ? (category?.title ?? "Other") : t.description, 26, weight: .bold).modifier(rise(3))
                line("\(category?.title ?? "Other") · \(t.day.formatted(.dateTime.day().month(.wide)))", 17, weight: .medium, soft: true)
                    .modifier(rise(4))
                Spacer()
            }
        }
    }

    private var days: some View {
        let top = review.topWeekday ?? 5
        let highest = review.weekdays.max() ?? 1
        return VStack(alignment: .leading, spacing: 8) {
            Spacer(minLength: 0)
            line("\(YearReview.weekdayNames[top])s", 56, weight: .heavy).modifier(rise(0))
            line("are for spending.", 30, weight: .bold).modifier(rise(1))
            HStack(alignment: .bottom, spacing: 10) {
                ForEach(0..<7, id: \.self) { i in
                    VStack(spacing: 6) {
                        RoundedRectangle(cornerRadius: 6, style: .continuous)
                            .fill(i == top ? p.accent : p.ink.opacity(0.3))
                            .frame(height: visible ? max(4, 150 * Double(review.weekdays[i]) / Double(max(highest, 1))) : 4)
                        Text(String(YearReview.weekdayNames[i].prefix(1)))
                            .font(.system(size: 13, weight: .bold))
                            .foregroundStyle(i == top ? p.ink : p.soft)
                    }
                    .frame(maxWidth: .infinity)
                }
            }
            .frame(height: 176, alignment: .bottom)
            .padding(.vertical, 20)
            .modifier(rise(2))
            if let day = review.busiestDay, let date = DateFormatting.day(from: day.date) {
                VStack(alignment: .leading, spacing: 4) {
                    Text("Busiest day").font(.system(size: 14, weight: .bold)).foregroundStyle(p.soft)
                    Text(date.formatted(.dateTime.weekday(.wide).day().month(.wide)))
                        .font(.system(size: 24, weight: .heavy))
                    Text("\(day.count) transactions · \(Money.compact(day.spent)) spent")
                        .font(.system(size: 16, weight: .semibold)).foregroundStyle(p.soft)
                }
                .padding(18)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(.white.opacity(0.14), in: RoundedRectangle(cornerRadius: 22, style: .continuous))
                .modifier(rise(3))
            }
            Spacer(minLength: 0)
        }
    }

    private var count: some View {
        let perWeek = Double(review.transactionCount) / 52
        return VStack(alignment: .leading, spacing: 6) {
            Spacer()
            big(review.transactionCount.formatted(), 128, color: p.accent).modifier(rise(0))
            line("transactions logged", 32, weight: .bold).modifier(rise(1))
            line("on \(review.activeDays) different days. That's about \(Int(perWeek.rounded())) a week, every week.",
                 20, weight: .medium, soft: true)
                .padding(.top, 14)
                .modifier(rise(2))
            Spacer()
            line("Every one of them typed by hand. Respect.", 17, weight: .medium, soft: true).modifier(rise(3))
        }
    }

    private var outro: some View {
        let persona = review.persona
        return VStack(alignment: .leading, spacing: 8) {
            Spacer()
            line("\(String(review.year)) made you", 26).modifier(rise(0))
            big(persona.title, 56).modifier(rise(1))
            line(persona.line, 21, weight: .medium, soft: true).padding(.top, 6).modifier(rise(2))
            Spacer()
            HStack(spacing: 22) {
                stat("Spent", Money.compact(review.spent))
                stat("Saved", review.savingRate.map { Money.percent(max($0, 0)) } ?? "–")
                stat("Logged", review.transactionCount.formatted())
            }
            .modifier(rise(3))
            line("See you in \(String(review.year + 1)).", 24, weight: .heavy).padding(.top, 18).modifier(rise(4))
        }
    }

    private func stat(_ title: String, _ value: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(title).font(.system(size: 13, weight: .bold)).foregroundStyle(p.soft)
            Text(value).font(.system(size: 22, weight: .heavy)).monospacedDigit().lineLimit(1).minimumScaleFactor(0.6)
        }
    }
}

private struct RiseIn: ViewModifier {
    let visible: Bool
    let delay: Double

    func body(content: Content) -> some View {
        content
            .opacity(visible ? 1 : 0)
            .offset(y: visible ? 0 : 24)
            .animation(.spring(response: 0.6, dampingFraction: 0.85).delay(delay), value: visible)
    }
}
