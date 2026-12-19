import SwiftUI

/// Password is the standard way in. With Face ID sign-in turned on, the
/// screen leads with it (and prompts on launch); the password form stays one
/// tap away.
struct LoginView: View {
    @Environment(AppStore.self) private var store
    @State private var email = Biometrics.savedEmail ?? ""
    @State private var password = ""
    @State private var error: String?
    @State private var busy = false
    @State private var showServer = false
    @State private var usePassword = !Biometrics.isEnabled
    @State private var prompted = false
    @AppStorage(APIClient.serverKey) private var server = ""
    @FocusState private var focus: Field?

    enum Field { case email, password }

    private var biometric: Bool { Biometrics.isEnabled }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                HStack {
                    Image("Logo").resizable().frame(width: 52, height: 52)
                        .clipShape(RoundedRectangle(cornerRadius: 15, style: .continuous))
                    Spacer()
                    if usePassword {
                        Button { showServer.toggle() } label: { RoundIcon(symbol: "server.rack", size: 44) }
                            .accessibilityLabel("Server address")
                    }
                }
                .padding(.top, 24)

                Text(biometric && !usePassword ? "Welcome\nback." : "Your money,\nat a glance.")
                    .font(.system(size: 38, weight: .semibold))
                    .tracking(-1)
                    .foregroundStyle(Theme.ink)
                    .padding(.top, 48)
                Text(biometric && !usePassword ? (Biometrics.savedEmail ?? "") : "Sign in to the family ledger.")
                    .font(.system(size: 16))
                    .foregroundStyle(Theme.ink2)
                    .padding(.top, 10)

                if usePassword { passwordForm } else { biometricPanel }

                if let error {
                    Label(error, systemImage: "exclamationmark.circle.fill")
                        .font(.system(size: 14, weight: .medium))
                        .foregroundStyle(Theme.expense)
                        .padding(.top, 14)
                        .transition(.opacity)
                }
            }
            .padding(.horizontal, 24)
            .animation(.smooth, value: showServer)
            .animation(.smooth, value: usePassword)
            .animation(.smooth, value: error)
        }
        .scrollDismissesKeyboard(.interactively)
        .background(Theme.canvas)
        .task {
            guard biometric, !prompted else { return }
            prompted = true
            try? await Task.sleep(for: .milliseconds(350))
            biometricSignIn()
        }
    }

    // MARK: Face ID

    private var biometricPanel: some View {
        VStack(spacing: 14) {
            Button(action: biometricSignIn) {
                VStack(spacing: 14) {
                    Image(systemName: Biometrics.symbol)
                        .font(.system(size: 44, weight: .regular))
                        .foregroundStyle(Theme.ink)
                        .frame(width: 92, height: 92)
                        .background(Theme.lime, in: RoundedRectangle(cornerRadius: 28, style: .continuous))
                    Text(busy ? "Signing in…" : "Sign in with \(Biometrics.label)")
                        .font(.system(size: 17, weight: .semibold))
                        .foregroundStyle(Theme.ink)
                }
                .frame(maxWidth: .infinity)
                .padding(.vertical, 28)
                .background(Theme.surface, in: RoundedRectangle(cornerRadius: 28, style: .continuous))
            }
            .buttonStyle(.pressable)
            .disabled(busy)

            Button("Use password instead") {
                usePassword = true
                error = nil
                focus = .password
            }
            .font(.system(size: 15, weight: .semibold))
            .foregroundStyle(Theme.ink2)
            .frame(maxWidth: .infinity, minHeight: 44)
        }
        .padding(.top, 36)
    }

    private func biometricSignIn() {
        guard !busy else { return }
        busy = true
        error = nil
        Task {
            do {
                try await store.signInWithBiometrics()
                Haptics.success()
            } catch Biometrics.Failure.cancelled {
                // The user closed the sheet; leave both options on screen.
            } catch Biometrics.Failure.invalidated {
                error = "\(Biometrics.label) changed on this iPhone. Sign in with your password."
                usePassword = true
            } catch {
                Haptics.error()
                self.error = error.localizedDescription
            }
            busy = false
        }
    }

    // MARK: Password

    private var passwordForm: some View {
        VStack(spacing: 12) {
            field("Email", systemImage: "envelope") {
                TextField("", text: $email, prompt: Text("name@example.com").foregroundStyle(Theme.ink3))
                    .keyboardType(.emailAddress)
                    .textContentType(.username)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .focused($focus, equals: .email)
                    .submitLabel(.next)
                    .onSubmit { focus = .password }
            }
            field("Password", systemImage: "lock") {
                SecureField("", text: $password, prompt: Text("••••••••").foregroundStyle(Theme.ink3))
                    .textContentType(.password)
                    .focused($focus, equals: .password)
                    .submitLabel(.go)
                    .onSubmit(submit)
            }
            if showServer {
                field("Server", systemImage: "server.rack") {
                    TextField("", text: $server, prompt: Text(APIClient.defaultServer).foregroundStyle(Theme.ink3))
                        .keyboardType(.URL)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                }
                .transition(.move(edge: .top).combined(with: .opacity))
            }

            Button(action: submit) {
                if busy { ProgressView().tint(Theme.ink) } else { Text("Sign in") }
            }
            .buttonStyle(PrimaryButtonStyle())
            .disabled(email.isEmpty || password.isEmpty || busy)
            .padding(.top, 16)

            if biometric {
                Button {
                    usePassword = false
                    biometricSignIn()
                } label: {
                    Label("Sign in with \(Biometrics.label)", systemImage: Biometrics.symbol)
                }
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(Theme.ink2)
                .frame(maxWidth: .infinity, minHeight: 44)
            }
        }
        .padding(.top, 36)
    }

    private func field<Content: View>(_ title: String, systemImage: String, @ViewBuilder content: () -> Content) -> some View {
        HStack(spacing: 14) {
            Image(systemName: systemImage).foregroundStyle(Theme.ink2).frame(width: 20)
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.system(size: 12, weight: .medium)).foregroundStyle(Theme.ink2)
                content().font(.system(size: 17, weight: .medium)).foregroundStyle(Theme.ink)
            }
        }
        .padding(.horizontal, 18)
        .frame(height: 66)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
        .contentShape(Rectangle())
    }

    private func submit() {
        guard !email.isEmpty, !password.isEmpty, !busy else { return }
        busy = true
        error = nil
        focus = nil
        Task {
            do {
                try await store.login(email: email.trimmingCharacters(in: .whitespaces), password: password)
                Haptics.success()
            } catch {
                Haptics.error()
                self.error = error.localizedDescription
            }
            busy = false
        }
    }
}
