import SwiftUI

@main
struct FinanceApp: App {
    @State private var store = AppStore()
    @State private var router = Router()

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(store)
                .environment(router)
                .preferredColorScheme(.light)
                .tint(Theme.ink)
        }
    }
}

enum Tab: Hashable { case home, activity, stats, profile }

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
    var tab: Tab = .home
    var month: MonthKey = .current
    var composer: Composer?
    /// Set by Stats when a category is tapped; Activity applies and clears it.
    var activityCategory: String?
    var activityType: TransactionType?

    init() {
        #if DEBUG
        // Simulator screenshots: `-initialTab stats`, `-composer expense|details`.
        switch UserDefaults.standard.string(forKey: "initialTab") {
        case "activity": tab = .activity
        case "stats": tab = .stats
        case "profile": tab = .profile
        default: break
        }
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
