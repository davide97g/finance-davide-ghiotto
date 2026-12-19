import SwiftUI

struct MainView: View {
    @Environment(AppStore.self) private var store
    @Environment(Router.self) private var router

    var body: some View {
        @Bindable var router = router
        TabView(selection: $router.tab) {
            HomeView().tag(Tab.home).toolbar(.hidden, for: .tabBar)
            ActivityView().tag(Tab.activity).toolbar(.hidden, for: .tabBar)
            StatsView().tag(Tab.stats).toolbar(.hidden, for: .tabBar)
            ListsView().tag(Tab.lists).toolbar(.hidden, for: .tabBar)
        }
        .safeAreaInset(edge: .bottom, spacing: 0) { TabBar() }
        .ignoresSafeArea(.keyboard, edges: .bottom)
        .sheet(item: $router.composer) { composer in
            ComposerView(composer: composer)
                .presentationDragIndicator(.hidden)
                .presentationCornerRadius(34)
        }
        .sheet(isPresented: $router.showProfile) {
            NavigationStack { ProfileView() }
                .presentationCornerRadius(34)
        }
        .sheet(isPresented: $router.showBank) {
            NavigationStack { BankView() }
                .presentationCornerRadius(34)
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
        }
        .task(id: router.month) { await store.ensure(router.month) }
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
