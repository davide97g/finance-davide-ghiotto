import SwiftUI

struct MainView: View {
    @Environment(AppStore.self) private var store
    @Environment(Router.self) private var router
    @Environment(\.horizontalSizeClass) private var sizeClass

    var body: some View {
        @Bindable var router = router
        Group {
            // iPad full screen (and wide split views): sidebar. iPhone, and iPad
            // in a narrow window: the floating tab bar.
            if sizeClass == .regular {
                SidebarLayout()
            } else {
                TabView(selection: $router.tab) {
                    HomeView().tag(Tab.home).toolbar(.hidden, for: .tabBar)
                    ActivityView().tag(Tab.activity).toolbar(.hidden, for: .tabBar)
                    StatsView().tag(Tab.stats).toolbar(.hidden, for: .tabBar)
                    ListsView().tag(Tab.lists).toolbar(.hidden, for: .tabBar)
                }
                .safeAreaInset(edge: .bottom, spacing: 0) { TabBar() }
                .ignoresSafeArea(.keyboard, edges: .bottom)
            }
        }
        // `.form` only matters on iPad; an iPhone sheet is always full width.
        .sheet(item: $router.composer) { composer in
            ComposerView(composer: composer)
                .presentationDragIndicator(.hidden)
                .presentationCornerRadius(34)
                .presentationSizing(.form)
        }
        .sheet(isPresented: $router.showProfile) {
            NavigationStack { ProfileView() }
                .presentationCornerRadius(34)
                .presentationSizing(.form)
        }
        .sheet(isPresented: $router.showBank) {
            NavigationStack { BankView() }
                .presentationCornerRadius(34)
                .presentationSizing(.page)
        }
        .sheet(isPresented: $router.showInvestments) {
            NavigationStack { InvestmentsView(closable: true) }
                .presentationCornerRadius(34)
                .presentationSizing(.page)
        }
        .sheet(isPresented: $router.showBudgets) {
            NavigationStack {
                BudgetsView()
                    .toolbar {
                        ToolbarItem(placement: .topBarLeading) {
                            Button { router.showBudgets = false } label: { Image(systemName: "xmark") }
                        }
                    }
            }
            .presentationCornerRadius(34)
            .presentationSizing(.form)
        }
        .task(id: router.month) { await store.ensure(router.month) }
    }
}

extension Tab: CaseIterable {
    static let allCases: [Tab] = [.home, .activity, .stats, .lists]

    var title: String {
        switch self {
        case .home: "Home"
        case .activity: "Activity"
        case .stats: "Stats"
        case .lists: "Lists"
        }
    }

    var symbol: String {
        switch self {
        case .home: "house"
        case .activity: "list.bullet.rectangle.portrait"
        case .stats: "chart.pie"
        case .lists: "checklist"
        }
    }
}

// MARK: iPad

/// Regular width: a sidebar with the four sections, the section on the right.
/// The tabs stay in a TabView (bar hidden) so each keeps its scroll position
/// and filters, as on iPhone. "+" lives in the toolbar, ⌘N in the commands.
private struct SidebarLayout: View {
    @Environment(Router.self) private var router

    var body: some View {
        @Bindable var router = router
        NavigationSplitView {
            Sidebar()
                .navigationSplitViewColumnWidth(min: 240, ideal: 270, max: 320)
        } detail: {
            NavigationStack {
                TabView(selection: $router.tab) {
                    HomeView().readableWidth(1080).tag(Tab.home).toolbar(.hidden, for: .tabBar)
                    ActivityView().readableWidth(720).tag(Tab.activity).toolbar(.hidden, for: .tabBar)
                    StatsView().readableWidth(720).tag(Tab.stats).toolbar(.hidden, for: .tabBar)
                    ListsView().readableWidth(720).tag(Tab.lists).toolbar(.hidden, for: .tabBar)
                }
                .background(Theme.canvas)
                .toolbar {
                    ToolbarItem(placement: .primaryAction) { AddToolbarButton() }
                }
            }
        }
        .navigationSplitViewStyle(.balanced)
    }
}

private struct Sidebar: View {
    @Environment(Router.self) private var router

    var body: some View {
        List(selection: Binding<Tab?>(get: { router.tab }, set: { if let tab = $0 { router.tab = tab } })) {
            Section {
                ForEach(Tab.allCases, id: \.self) { tab in
                    Label(tab.title, systemImage: tab.symbol).tag(tab)
                }
            }
            Section("More") {
                Button { router.showBudgets = true } label: { Label("Budgets", systemImage: "gauge.with.dots.needle.33percent") }
                Button { router.showBank = true } label: { Label("Bank", systemImage: "building.columns") }
                Button { router.showInvestments = true } label: { Label("Investments", systemImage: "chart.bar.xaxis.ascending") }
                Button { router.showProfile = true } label: { Label("Profile", systemImage: "person.crop.circle") }
            }
            .foregroundStyle(Theme.ink)
        }
        .listStyle(.sidebar)
        .font(.app(16, .medium))
        .scrollContentBackground(.hidden)
        .background(Theme.surface)
        .navigationTitle("Finance")
        .safeAreaInset(edge: .bottom) {
            Button { router.composer = Composer(type: .expense) } label: {
                Label("New transaction", systemImage: "plus")
                    .frame(maxWidth: .infinity)
            }
            .buttonStyle(PrimaryButtonStyle())
            .padding(16)
        }
    }
}

/// The iPad "+": tap for an expense, hold for the menu with income.
private struct AddToolbarButton: View {
    @Environment(Router.self) private var router

    var body: some View {
        Menu {
            Button { router.composer = Composer(type: .expense) } label: { Label("New expense", systemImage: "arrow.up.right") }
            Button { router.composer = Composer(type: .earning) } label: { Label("New income", systemImage: "arrow.down.left") }
        } label: {
            Image(systemName: "plus")
                .font(.app(17, .bold))
                .foregroundStyle(Theme.onLime)
                .frame(width: 36, height: 36)
                .background(Theme.lime, in: Circle())
        } primaryAction: {
            Haptics.tap()
            router.composer = Composer(type: .expense)
        }
        .accessibilityLabel("Add transaction")
    }
}

/// iPhone: one column. iPad: two side by side once each gets ≥ 360pt (so
/// not in portrait with the sidebar open), top aligned.
struct AdaptiveColumns<Leading: View, Trailing: View>: View {
    @Environment(\.horizontalSizeClass) private var sizeClass
    @State private var width: CGFloat = 0
    var spacing: CGFloat
    @ViewBuilder var leading: Leading
    @ViewBuilder var trailing: Trailing

    var body: some View {
        if sizeClass == .regular {
            Group {
                if width >= 720 + spacing {
                    HStack(alignment: .top, spacing: spacing) {
                        VStack(spacing: spacing) { leading }.frame(maxWidth: .infinity)
                        VStack(spacing: spacing) { trailing }.frame(maxWidth: .infinity)
                    }
                } else {
                    VStack(spacing: spacing) {
                        leading
                        trailing
                    }
                    .frame(maxWidth: 720)
                }
            }
            .frame(maxWidth: .infinity)
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        } else {
            VStack(spacing: spacing) {
                leading
                trailing
            }
        }
    }
}

extension View {
    /// Centers content in a column at most `width` wide, through the safe
    /// area, so scroll views still scroll (and lists still swipe) edge to edge.
    func readableWidth(_ width: CGFloat) -> some View { modifier(ReadableWidth(maxWidth: width)) }
}

private struct ReadableWidth: ViewModifier {
    let maxWidth: CGFloat
    @State private var available: CGFloat = 0

    func body(content: Content) -> some View {
        content
            .safeAreaPadding(.horizontal, max(0, (available - maxWidth) / 2))
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { available = $0 }
    }
}

/// Floating glass capsule with a sliding selected pill, and a separate lime
/// "add" button beside it. Content scrolls underneath; on iOS 26 it is real
/// Liquid Glass, earlier it falls back to a material.
struct TabBar: View {
    @Environment(Router.self) private var router
    @Namespace private var selection

    private let items: [(tab: Tab, title: String, symbol: String)] = [
        (.home, "Home", "house"),
        (.activity, "Activity", "list.bullet.rectangle.portrait"),
        (.stats, "Stats", "chart.pie"),
        (.lists, "Lists", "checklist"),
    ]

    var body: some View {
        HStack(spacing: 10) {
            HStack(spacing: 2) {
                ForEach(items, id: \.tab) { item in
                    tabButton(item.tab, item.title, item.symbol)
                }
            }
            .padding(6)
            .glassCapsule()

            AddButton()
        }
        .padding(.horizontal, 16)
        // Sit low, in the home-indicator zone, like the system floating bars.
        .padding(.bottom, -10)
        .background(alignment: .bottom) {
            // Soft fade so rows sliding under the glass don't clash with it.
            LinearGradient(colors: [Theme.canvas.opacity(0), Theme.canvas.opacity(0.92)],
                           startPoint: .top, endPoint: .bottom)
                .frame(height: 110)
                .ignoresSafeArea(edges: .bottom)
                .allowsHitTesting(false)
        }
    }

    private func tabButton(_ tab: Tab, _ title: String, _ symbol: String) -> some View {
        let selected = router.tab == tab
        return Button {
            guard !selected else { return }
            Haptics.select()
            withAnimation(.spring(response: 0.42, dampingFraction: 0.78)) { router.tab = tab }
        } label: {
            HStack(spacing: 7) {
                Image(systemName: selected && UIImage(systemName: "\(symbol).fill") != nil ? "\(symbol).fill" : symbol)
                    .font(.app(18, .semibold))
                    .symbolEffect(.bounce.down, value: selected)
                    .contentTransition(.symbolEffect(.replace))
                if selected {
                    Text(title)
                        .font(.app(14, .semibold))
                        .lineLimit(1)
                        .fixedSize()
                        .transition(.asymmetric(insertion: .push(from: .leading).combined(with: .opacity),
                                                removal: .opacity))
                }
            }
            .foregroundStyle(selected ? Theme.onPill : Theme.ink2)
            .padding(.horizontal, selected ? 16 : 0)
            .frame(maxWidth: selected ? nil : .infinity)
            .frame(height: 50)
            .background {
                if selected {
                    Capsule()
                        .fill(Theme.pill)
                        .matchedGeometryEffect(id: "pill", in: selection)
                        .shadow(color: .black.opacity(0.22), radius: 8, y: 3)
                }
            }
            .contentShape(Capsule())
        }
        .buttonStyle(.pressable)
        .layoutPriority(selected ? 1 : 0)
        .accessibilityLabel(title)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}

private struct AddButton: View {
    @Environment(Router.self) private var router
    @State private var bounce = 0

    var body: some View {
        Button {
            Haptics.tap()
            bounce += 1
            router.composer = Composer(type: .expense)
        } label: {
            Image(systemName: "plus")
                .font(.app(24, .bold))
                .foregroundStyle(Theme.onLime)
                .symbolEffect(.bounce, value: bounce)
                .frame(width: 62, height: 62)
                .background {
                    Circle()
                        .fill(LinearGradient(colors: [Theme.lime.mix(with: .white, by: 0.25), Theme.lime],
                                             startPoint: .topLeading, endPoint: .bottomTrailing))
                        .overlay(Circle().strokeBorder(.white.opacity(0.55), lineWidth: 1))
                        .shadow(color: Theme.lime.mix(with: Theme.ink, by: 0.2).opacity(0.45), radius: 14, y: 6)
                }
        }
        .buttonStyle(.pressable)
        .contextMenu {
            Button { router.composer = Composer(type: .expense) } label: { Label("New expense", systemImage: "arrow.up.right") }
            Button { router.composer = Composer(type: .earning) } label: { Label("New income", systemImage: "arrow.down.left") }
        }
        .accessibilityLabel("Add transaction")
        .accessibilityHint("Touch and hold for income")
    }
}

extension View {
    /// Liquid Glass on iOS 26, a bright material capsule before it.
    @ViewBuilder
    func glassCapsule() -> some View {
        if #available(iOS 26.0, *) {
            self.glassEffect(.regular.tint(Theme.surface.opacity(0.35)).interactive(), in: .capsule)
                .shadow(color: .black.opacity(0.08), radius: 18, y: 8)
        } else {
            self.background {
                Capsule().fill(.ultraThinMaterial)
                    .overlay(Capsule().fill(Theme.surface.opacity(0.55)))
                    .overlay(Capsule().strokeBorder(Theme.rim, lineWidth: 1))
                    .shadow(color: .black.opacity(0.10), radius: 18, y: 8)
            }
        }
    }
}

/// Month switcher used by Home, Activity and Stats: one shared month.
struct MonthSwitcher: View {
    @Environment(Router.self) private var router
    var dark = false
    var compact = false

    var body: some View {
        HStack(spacing: 4) {
            Button { step(-1) } label: {
                Image(systemName: "chevron.left").frame(width: 30, height: 30)
            }
            Menu {
                ForEach(recentMonths, id: \.self) { month in
                    Button(month.title) { select(month) }
                }
            } label: {
                Text(compact ? "\(router.month.short) \(router.month.yearString)" : router.month.title)
                    .font(.app(15, .semibold))
                    .lineLimit(1)
                    .fixedSize()
                    .contentTransition(.numericText())
                    .frame(minWidth: compact ? 76 : 112)
            }
            Button { step(1) } label: {
                Image(systemName: "chevron.right").frame(width: 30, height: 30)
            }
            .disabled(router.month >= .current)
            .opacity(router.month >= .current ? 0.3 : 1)
        }
        .font(.app(13, .bold))
        .foregroundStyle(Theme.ink)
        .padding(.horizontal, 6)
        .frame(height: 40)
        .background(dark ? Theme.well : Theme.surface, in: Capsule())
    }

    private var recentMonths: [MonthKey] {
        var months: [MonthKey] = []
        var cursor = MonthKey.current
        for _ in 0..<36 { months.append(cursor); cursor = cursor.previous }
        return months
    }

    private func step(_ delta: Int) {
        let target = delta < 0 ? router.month.previous : router.month.next
        guard target <= .current else { return }
        select(target)
    }

    private func select(_ month: MonthKey) {
        Haptics.select()
        withAnimation(.snappy) { router.month = month }
    }
}
