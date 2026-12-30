import SwiftUI
import UIKit
import UserNotifications

/// Push notifications: asks permission (from Profile, never at launch),
/// registers the device token with `/api/push/devices`, keeps this device's
/// preferences, and routes a tapped notification. The server decides when to
/// send (`backend/src/lib/notify.ts`).
@MainActor
@Observable
final class PushStore {
    static let shared = PushStore()

    enum Permission { case unknown, notAsked, denied, allowed }

    struct Prefs: Codable, Equatable {
        var budget = true
        var partner = true
        var bank = true
        var consent = true
        var largeExpense = 100
        /// Monday's recap of the week.
        var digest = true

        init() {}

        /// Preferences saved by an earlier build lack the newer keys.
        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            budget = try c.decodeIfPresent(Bool.self, forKey: .budget) ?? true
            partner = try c.decodeIfPresent(Bool.self, forKey: .partner) ?? true
            bank = try c.decodeIfPresent(Bool.self, forKey: .bank) ?? true
            consent = try c.decodeIfPresent(Bool.self, forKey: .consent) ?? true
            largeExpense = try c.decodeIfPresent(Int.self, forKey: .largeExpense) ?? 100
            digest = try c.decodeIfPresent(Bool.self, forKey: .digest) ?? true
        }
    }

    private struct Device: Decodable { let configured: Bool }

    private(set) var permission: Permission = .unknown
    private(set) var prefs: Prefs
    /// False when the server has no APNs key yet: nothing would arrive.
    private(set) var serverReady: Bool?
    private(set) var busy = false

    private static let tokenKey = "push.token"
    private static let prefsKey = "push.prefs"
    private var token: String? {
        get { UserDefaults.standard.string(forKey: Self.tokenKey) }
        set { UserDefaults.standard.set(newValue, forKey: Self.tokenKey) }
    }

    private init() {
        prefs = UserDefaults.standard.data(forKey: Self.prefsKey)
            .flatMap { try? JSONDecoder().decode(Prefs.self, from: $0) } ?? Prefs()
    }

    var isOn: Bool { permission == .allowed && token != nil }

    func refreshPermission() async {
        let settings = await UNUserNotificationCenter.current().notificationSettings()
        switch settings.authorizationStatus {
        case .authorized, .provisional, .ephemeral: permission = .allowed
        case .denied: permission = .denied
        case .notDetermined: permission = .notAsked
        @unknown default: permission = .unknown
        }
        if permission == .allowed { UIApplication.shared.registerForRemoteNotifications() }
    }

    /// The "Turn on" button: system prompt, then registration with Apple.
    func enable() async {
        do {
            let granted = try await UNUserNotificationCenter.current()
                .requestAuthorization(options: [.alert, .sound, .badge])
            permission = granted ? .allowed : .denied
            if granted { UIApplication.shared.registerForRemoteNotifications() }
        } catch {
            permission = .denied
        }
    }

    /// From the app delegate, on every launch with permission.
    func didRegister(_ deviceToken: Data) async {
        let hex = deviceToken.map { String(format: "%02x", $0) }.joined()
        token = hex
        await upload()
    }

    /// Sends token + prefs. Called after registration and whenever the app
    /// connects, so a token registered offline or before sign-in gets there.
    func upload() async {
        guard let token, AppStore.shared.phase == .signedIn, !AppStore.shared.isDemo else { return }
        struct Body: Encodable { let token: String; let environment: String; let prefs: Prefs }
        do {
            let device: Device = try await APIClient.shared.post(
                "/push/devices", Body(token: token, environment: Self.environment, prefs: prefs))
            serverReady = device.configured
        } catch {
            // Retried on the next connect.
        }
    }

    func update(_ change: (inout Prefs) -> Void) {
        var next = prefs
        change(&next)
        guard next != prefs else { return }
        prefs = next
        if let data = try? JSONEncoder().encode(prefs) { UserDefaults.standard.set(data, forKey: Self.prefsKey) }
        Task { await upload() }
    }

    func sendTest() async {
        guard let token else { return }
        busy = true
        defer { busy = false }
        struct Empty: Codable {}
        struct OK: Decodable { let ok: Bool }
        do {
            let _: OK = try await APIClient.shared.post("/push/devices/\(token)/test", Empty())
            AppStore.shared.show(.success("Test sent. It should arrive in a few seconds."))
        } catch {
            AppStore.shared.show(.error(error.localizedDescription))
        }
    }

    /// On sign-out: the request is built now, while the session still exists,
    /// so the phone stops receiving the household's alerts.
    func forgetOnServer() {
        guard let token, APIClient.shared.hasToken else { return }
        let request = APIClient.shared.request("DELETE", "/push/devices/\(token)")
        Task.detached { _ = try? await URLSession.shared.data(for: request) }
    }

    /// Development-signed builds talk to APNs sandbox; TestFlight and App
    /// Store builds (no embedded provisioning profile) to production.
    static let environment: String = {
        guard let url = Bundle.main.url(forResource: "embedded", withExtension: "mobileprovision"),
              let data = try? Data(contentsOf: url),
              let text = String(data: data, encoding: .isoLatin1) else { return "production" }
        let compact = text.replacingOccurrences(of: "\\s", with: "", options: .regularExpression)
        return compact.contains("<key>aps-environment</key><string>production</string>") ? "production" : "sandbox"
    }()

    /// A tapped notification carries `open`: where to take the user.
    static func route(_ open: String?) {
        let router = Router.shared
        switch open {
        case "bank", "inbox": router.showBank = true
        case "budgets": router.showBudgets = true
        case "activity": router.tab = .activity
        default: router.tab = .home
        }
    }
}

final class AppDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    func application(_ application: UIApplication,
                     didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        UNUserNotificationCenter.current().delegate = self
        Task { @MainActor in await PushStore.shared.refreshPermission() }
        return true
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        Task { @MainActor in await PushStore.shared.didRegister(deviceToken) }
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        print("push: registration failed: \(error.localizedDescription)")
    }

    /// Banners show in the app too: the alert is about the other person or the bank.
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification)
        async -> UNNotificationPresentationOptions {
        [.banner, .list, .sound]
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
        let open = response.notification.request.content.userInfo["open"] as? String
        await MainActor.run { PushStore.route(open) }
    }
}
