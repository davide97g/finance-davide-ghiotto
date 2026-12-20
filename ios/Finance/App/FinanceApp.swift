import SwiftUI

@main
struct FinanceApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
    @State private var store = AppStore.shared
    @State private var router = Router.shared
    @State private var bank = BankStore.shared
    @State private var push = PushStore.shared
    @AppStorage(Appearance.key) private var appearance: Appearance = .system

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(store)
                .environment(router)
                .environment(bank)
                .environment(push)
                .preferredColorScheme(appearance.scheme)
                .tint(Theme.ink)
        }
        .commands { AppCommands(store: store, router: router) }
    }
}

/// Hardware keyboard (iPad): ⌘N new expense, ⇧⌘N income, ⌘1…4 sections.
/// They show in the ⌘-hold overlay and the iPadOS menu bar.
private struct AppCommands: Commands {
    let store: AppStore
    let router: Router

    var body: some Commands {
        CommandGroup(replacing: .newItem) {
            Button("New Expense") { router.composer = Composer(type: .expense) }
                .keyboardShortcut("n")
                .disabled(store.phase != .signedIn)
            Button("New Income") { router.composer = Composer(type: .earning) }
                .keyboardShortcut("n", modifiers: [.command, .shift])
                .disabled(store.phase != .signedIn)
        }
        CommandMenu("Go") {
            ForEach(Array(Tab.allCases.enumerated()), id: \.element) { index, tab in
                Button(tab.title) { router.tab = tab }
                    .keyboardShortcut(KeyEquivalent(Character("\(index + 1)")))
                    .disabled(store.phase != .signedIn)
            }
        }
    }
}

enum Tab: Hashable { case home, activity, stats, lists }

/// What the composer sheet opens on: a new transaction of a type, or an edit.
struct Composer: Identifiable {
    let id = UUID()
    var type: TransactionType = .expense
    var editing: Transaction? = nil
    var startOnDetails = false
}

@MainActor
@Observable
final class Router {
    static let shared = Router()

    var tab: Tab = .home
    var month: MonthKey = .current
    var composer: Composer?
    var showProfile = false
    var showBudgets = false
    var showBank = false
    var showInvestments = false
    /// Set by Stats when a category is tapped; Activity applies and clears it.
    var activityCategory: String?
    var activityType: TransactionType?

    init() {
        #if DEBUG
        // Simulator screenshots: `-initialTab stats`, `-composer expense|details`.
        switch UserDefaults.standard.string(forKey: "initialTab") {
        case "activity": tab = .activity
        case "stats": tab = .stats
        case "lists": tab = .lists
        case "bank": showBank = true
        case "profile": showProfile = true
        default: break
        }
        // `-investments 1` opens the Investments screen.
        if UserDefaults.standard.bool(forKey: "investments") { showInvestments = true }
        if let mode = UserDefaults.standard.string(forKey: "composer") {
            composer = Composer(type: .expense)
            if mode == "details" { composer = Composer(type: .expense, editing: nil, startOnDetails: true) }
        }
        #endif
    }

    func open(_ tab: Tab) {
        Haptics.select()
        withAnimation(.snappy(duration: 0.25)) { self.tab = tab }
    }
}

struct RootView: View {
    @Environment(AppStore.self) private var store
    @Environment(Router.self) private var router
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        @Bindable var store = store
        ZStack {
            Theme.canvas.ignoresSafeArea()
            switch store.phase {
            case .launching:
                Image("Logo").resizable().frame(width: 84, height: 84)
                    .clipShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
                    .task { await store.boot() }
            case .signedOut:
                LoginView().transition(.opacity)
            case .signedIn:
                MainView().transition(.opacity)
            }
        }
        .overlay(alignment: .top) {
            if let toast = store.toast {
                ToastView(toast: toast)
                    .transition(.move(edge: .top).combined(with: .opacity))
                    .onTapGesture { withAnimation { store.toast = nil } }
            }
        }
        .alert("Sign in with \(Biometrics.label)?", isPresented: Binding(
            get: { store.biometricOffer != nil && store.phase == .signedIn },
            set: { if !$0 { store.biometricOffer = nil } })
        ) {
            Button("Use \(Biometrics.label)") {
                if let creds = store.biometricOffer {
                    do {
                        try Biometrics.save(email: creds.email, password: creds.password)
                        store.show(.success("\(Biometrics.label) sign-in is on"))
                    } catch {
                        store.show(.error("Couldn't turn on \(Biometrics.label)."))
                    }
                }
                store.biometricOffer = nil
            }
            Button("Not now", role: .cancel) {
                UserDefaults.standard.set(true, forKey: "biometricDeclined")
                store.biometricOffer = nil
            }
        } message: {
            Text("Next time, open Finance with a glance. Your password stays the fallback, and you can change this in Profile.")
        }
        .onOpenURL { url in
            // finance://add[?type=income] from the widget; finance://home just opens.
            guard url.scheme == "finance", url.host == "add" else { return }
            let income = URLComponents(url: url, resolvingAgainstBaseURL: false)?
                .queryItems?.first { $0.name == "type" }?.value == "income"
            router.tab = .home
            router.composer = Composer(type: income ? .earning : .expense)
        }
        .onChange(of: scenePhase) { _, phase in
            guard store.phase == .signedIn else { return }
            switch phase {
            case .background:
                store.pauseEvents()
                Task { await store.persistNow() }
            case .active:
                Task { await store.connect() }
            default: break
            }
        }
    }
}
