import Foundation
import LocalAuthentication
import Security

/// Face ID sign-in. Password is the standard way in; when the user opts in, the
/// email and password go into a Keychain item that only opens with the
/// currently enrolled face (`.biometryCurrentSet`: adding a new face or
/// removing the passcode destroys it). Face ID reads it back to sign in.
enum Biometrics {
    private static let service = "it.davideghiotto.finance.biometric"
    private static let account = "credentials"
    private static let emailKey = "biometricEmail"

    struct Credentials: Codable {
        let email: String
        let password: String
    }

    enum Failure: Error { case cancelled, invalidated, unavailable }

    // MARK: Capability

    static var type: LABiometryType {
        let context = LAContext()
        _ = context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil)
        return context.biometryType
    }

    static var isAvailable: Bool {
        LAContext().canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil)
    }

    static var label: String {
        switch type {
        case .touchID: return "Touch ID"
        case .opticID: return "Optic ID"
        default: return "Face ID"
        }
    }

    static var symbol: String { type == .touchID ? "touchid" : (type == .opticID ? "opticid" : "faceid") }

    /// Email of the account saved for biometric sign-in, if any.
    static var savedEmail: String? { UserDefaults.standard.string(forKey: emailKey) }
    static var isEnabled: Bool { savedEmail != nil && hasItem }

    // MARK: Keychain

    private static var baseQuery: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: service,
         kSecAttrAccount as String: account]
    }

    /// True when the item exists, without prompting for Face ID.
    private static var hasItem: Bool {
        let context = LAContext()
        context.interactionNotAllowed = true
        var query = baseQuery
        query[kSecUseAuthenticationContext as String] = context
        query[kSecReturnData as String] = false
        let status = SecItemCopyMatching(query as CFDictionary, nil)
        return status == errSecSuccess || status == errSecInteractionNotAllowed
    }

    static func save(email: String, password: String) throws {
        clear()
        guard let access = SecAccessControlCreateWithFlags(
            nil, kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly, .biometryCurrentSet, nil) else {
            throw Failure.unavailable
        }
        var item = baseQuery
        item[kSecValueData as String] = try JSONEncoder().encode(Credentials(email: email, password: password))
        item[kSecAttrAccessControl as String] = access
        let status = SecItemAdd(item as CFDictionary, nil)
        guard status == errSecSuccess else { throw Failure.unavailable }
        UserDefaults.standard.set(email, forKey: emailKey)
    }

    /// Prompts for Face ID and returns the saved credentials. The Keychain call
    /// blocks while the sheet is up, so it runs off the main thread.
    static func credentials(reason: String = "Sign in to Finance") async throws -> Credentials {
        try await Task.detached(priority: .userInitiated) {
            let context = LAContext()
            context.localizedReason = reason
            context.localizedFallbackTitle = ""
            var query = baseQuery
            query[kSecReturnData as String] = true
            query[kSecMatchLimit as String] = kSecMatchLimitOne
            query[kSecUseAuthenticationContext as String] = context
            var result: CFTypeRef?
            let status = SecItemCopyMatching(query as CFDictionary, &result)
            switch status {
            case errSecSuccess:
                guard let data = result as? Data,
                      let creds = try? JSONDecoder().decode(Credentials.self, from: data) else { throw Failure.invalidated }
                return creds
            case errSecUserCanceled, errSecAuthFailed:
                throw Failure.cancelled
            case errSecItemNotFound:
                // Enrolment changed: the item is gone for good.
                UserDefaults.standard.removeObject(forKey: emailKey)
                throw Failure.invalidated
            default:
                throw Failure.unavailable
            }
        }.value
    }

    static func clear() {
        SecItemDelete(baseQuery as CFDictionary)
        UserDefaults.standard.removeObject(forKey: emailKey)
    }
}
