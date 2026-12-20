import SwiftUI

struct ProfileView: View {
    @Environment(AppStore.self) private var store
    @Environment(BankStore.self) private var bank
    @Environment(Router.self) private var router
    @Environment(\.dismiss) private var dismiss
    @AppStorage(Appearance.key) private var appearance: Appearance = .system
    @State private var confirmLogout = false
    @State private var biometricOn = Biometrics.isEnabled
    @State private var askPassword = false
    /// Simulator screenshots: `-manage categories|tags|recurring` opens that screen.
    @State private var debugManage: String? = {
        #if DEBUG
        UserDefaults.standard.string(forKey: "manage")
        #else
        nil
        #endif
    }()

    var body: some View {
        ScrollView {
            VStack(spacing: 16) {
                HStack {
                    Text("Profile").font(.app(30, .semibold)).tracking(-0.6)
                    Spacer()
                    Button { dismiss() } label: { RoundIcon(symbol: "xmark", size: 40) }
                        .accessibilityLabel("Close")
                }
                .padding(.top, 8)

                identity

                group {
                    syncRow
                    divider
                    navRow("arrow.triangle.2.circlepath", "Sync now", detail: nil) {
                        Task {
                            await store.refresh()
                            if store.isOnline { store.show(.success("Up to date")) } else { store.show(.info("Offline. Changes stay on this iPhone.")) }
                        }
                    }
                }

                group {
                    if bank.availability == .on {
                        Button {
                            dismiss()
                            Task { try? await Task.sleep(for: .milliseconds(350)); router.showBank = true }
                        } label: {
                            HStack(spacing: 14) {
                                icon("building.columns")
                                Text("Bank accounts")
                                Spacer()
                                Text("\(bank.status?.accounts.count ?? 0) linked").foregroundStyle(Theme.ink3)
                                Image(systemName: "chevron.right").font(.app(13, .semibold)).foregroundStyle(Theme.ink3)
                            }
                            .font(.app(16, .medium))
                            .foregroundStyle(Theme.ink)
                            .padding(.horizontal, 16)
                            .frame(minHeight: 56)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        divider
                    }
                    NavigationLink { BudgetsView() } label: {
                        HStack(spacing: 14) {
                            icon("target")
                            Text("Budgets")
                            Spacer()
                            Text(store.budgets.limits.isEmpty ? "Not set" : "\(store.budgets.limits.count) set").foregroundStyle(Theme.ink3)
                            Image(systemName: "chevron.right").font(.app(13, .semibold)).foregroundStyle(Theme.ink3)
                        }
                        .font(.app(16, .medium))
                        .foregroundStyle(Theme.ink)
                        .padding(.horizontal, 16)
                        .frame(minHeight: 56)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    divider
                    HStack(spacing: 14) {
                        icon("circle.lefthalf.filled")
                        Text("Appearance")
                        Spacer()
                        Picker("Appearance", selection: $appearance) {
                            ForEach(Appearance.allCases) { Text($0.label).tag($0) }
                        }
                        .pickerStyle(.segmented)
                        .frame(width: 190)
                    }
                    .font(.app(16, .medium))
                    .padding(.horizontal, 16)
                    .frame(minHeight: 56)
                    divider
                    if Biometrics.isAvailable {
                        toggleRow(Biometrics.symbol, "Sign in with \(Biometrics.label)",
                                  caption: "Password stays the fallback", isOn: Binding(
                                    get: { biometricOn },
                                    set: { on in
                                        if on { askPassword = true } else {
                                            Biometrics.clear()
                                            biometricOn = false
                                            store.show(.info("\(Biometrics.label) sign-in is off"))
                                        }
                                    }))
                        divider
                    }
                    VStack(alignment: .leading, spacing: 6) {
                        Label("Server", systemImage: "server.rack").font(.app(15, .semibold))
                        Text(APIClient.shared.server).font(.app(14, design: .monospaced)).foregroundStyle(Theme.ink2)
                            .textSelection(.enabled)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(16)
                    divider
                    infoRow("info.circle", "Version", appVersion)
                }

                group {
                    linkRow("tag", "Categories", detail: "\(store.categories.count)") { CategoriesView() }
                    divider
                    linkRow("number", "Tags", detail: "\(store.tags.count)") { TagsView() }
                    divider
                    linkRow("repeat", "Recurring", detail: nil) { RecurringView() }
                }

                group {
                    linkRow("bell", "Notifications", detail: nil) { NotificationsView() }
                    divider
                    linkRow("creditcard", "Log Apple Pay payments", detail: nil) { CardSetupView() }
                }

                Button { confirmLogout = true } label: {
                    Label("Sign out", systemImage: "rectangle.portrait.and.arrow.right")
                        .font(.app(16, .semibold))
                        .foregroundStyle(Theme.expense)
                        .frame(maxWidth: .infinity, minHeight: 54)
                        .background(Theme.surface, in: Capsule())
                }
                .buttonStyle(.pressable)
                .padding(.top, 6)
            }
            .padding(.horizontal, Theme.pad)
            .padding(.bottom, 24)
        }
        .background(Theme.canvas)
        .toolbar(.hidden, for: .navigationBar)
        .navigationDestination(isPresented: Binding(get: { debugManage != nil }, set: { if !$0 { debugManage = nil } })) {
            switch debugManage {
            case "tags": TagsView()
            case "recurring": RecurringView()
            case "cards": CardSetupView()
            case "notifications": NotificationsView()
            default: CategoriesView()
            }
        }
        .confirmationDialog("Sign out of Finance?", isPresented: $confirmLogout, titleVisibility: .visible) {
            Button(store.pendingCount > 0 ? "Sign out and discard" : "Sign out", role: .destructive) { store.logout() }
        } message: {
            if store.pendingCount > 0 {
                Text("\(store.pendingCount) change\(store.pendingCount == 1 ? " hasn't" : "s haven't") reached the server yet and will be lost.")
            } else {
                Text("Cached data is removed from this iPhone.")
            }
        }
        .sheet(isPresented: $askPassword, onDismiss: { biometricOn = Biometrics.isEnabled }) {
            EnableBiometricsSheet(email: store.user?.email ?? Biometrics.savedEmail ?? "")
                .presentationDetents([.height(360)])
                .presentationCornerRadius(30)
        }
    }

    private var syncRow: some View {
        let (symbol, title, detail, tint): (String, String, String, Color) = {
            if store.sessionExpired { return ("exclamationmark.triangle.fill", "Session expired", "Sign in to sync", Theme.expense) }
            if !store.isOnline { return ("wifi.slash", "Offline", store.pendingCount > 0 ? "\(store.pendingCount) waiting" : "Using saved data", Theme.ink2) }
            if store.isSyncing || store.isRefreshing { return ("arrow.triangle.2.circlepath", "Syncing", "…", Theme.ink2) }
            if store.pendingCount > 0 { return ("clock", "Pending", "\(store.pendingCount) to send", Theme.ink2) }
            return ("checkmark.circle.fill", "All synced", "", Theme.income)
        }()
        return HStack(spacing: 14) {
            Image(systemName: symbol).font(.app(15, .semibold)).foregroundStyle(tint).frame(width: 22)
            Text(title)
            Spacer()
            Text(detail).foregroundStyle(Theme.ink2)
        }
        .font(.app(16, .medium))
        .padding(.horizontal, 16)
        .frame(minHeight: 56)
        .contentShape(Rectangle())
        .onTapGesture { if store.sessionExpired { Task { await store.renewSession() } } }
    }

    private var identity: some View {
        HStack(spacing: 16) {
            AsyncImage(url: store.user?.photoURL.flatMap(URL.init(string:))) { image in
                image.resizable().scaledToFill()
            } placeholder: {
                Text(store.user?.initials ?? "·")
                    .font(.app(22, .bold))
                    .foregroundStyle(Theme.onLime)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background(Theme.lime)
            }
            .frame(width: 68, height: 68)
            .clipShape(Circle())
            VStack(alignment: .leading, spacing: 4) {
                Text(store.user?.displayName ?? store.user?.firstName ?? "—").font(.app(20, .semibold))
                Text(store.user?.email ?? "").font(.app(14)).foregroundStyle(Theme.ink2)
            }
            Spacer()
        }
        .card(padding: 20)
    }

    private var divider: some View { Divider().padding(.leading, 52) }

    private func group<Content: View>(@ViewBuilder _ content: () -> Content) -> some View {
        VStack(spacing: 0, content: content)
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: Theme.radius, style: .continuous))
    }

    private func icon(_ symbol: String) -> some View {
        Image(systemName: symbol).font(.app(15, .semibold)).foregroundStyle(Theme.ink2).frame(width: 22)
    }

    private func toggleRow(_ symbol: String, _ title: String, caption: String, isOn: Binding<Bool>) -> some View {
        HStack(spacing: 14) {
            icon(symbol)
            Toggle(isOn: isOn) {
                VStack(alignment: .leading, spacing: 1) {
                    Text(title)
                    Text(caption).font(.app(12)).foregroundStyle(Theme.ink2)
                }
            }
            .tint(Theme.income)
        }
        .font(.app(16, .medium))
        .padding(.horizontal, 16)
        .frame(minHeight: 60)
    }

    private func navRow(_ symbol: String, _ title: String, detail: String?, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 14) {
                icon(symbol)
                Text(title)
                Spacer()
                if let detail { Text(detail).foregroundStyle(Theme.ink3) }
                Image(systemName: "chevron.right").font(.app(13, .semibold)).foregroundStyle(Theme.ink3)
            }
            .font(.app(16, .medium))
            .foregroundStyle(Theme.ink)
            .padding(.horizontal, 16)
            .frame(minHeight: 56)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    private func linkRow<Destination: View>(_ symbol: String, _ title: String, detail: String?,
                                            @ViewBuilder destination: @escaping () -> Destination) -> some View {
        NavigationLink(destination: destination) {
            HStack(spacing: 14) {
                icon(symbol)
                Text(title)
                Spacer()
                if let detail { Text(detail).foregroundStyle(Theme.ink3) }
                Image(systemName: "chevron.right").font(.app(13, .semibold)).foregroundStyle(Theme.ink3)
            }
            .font(.app(16, .medium))
            .foregroundStyle(Theme.ink)
            .padding(.horizontal, 16)
            .frame(minHeight: 56)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    private func infoRow(_ symbol: String, _ title: String, _ value: String) -> some View {
        HStack(spacing: 14) {
            icon(symbol)
            Text(title)
            Spacer()
            Text(value).foregroundStyle(Theme.ink2)
        }
        .font(.app(16, .medium))
        .padding(.horizontal, 16)
        .frame(minHeight: 52)
    }

    private var appVersion: String {
        let v = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "?"
        let b = Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? "?"
        return "\(v) (\(b))"
    }
}

/// Turning Face ID sign-in on needs the password once: it is checked against
/// the server, then stored behind Face ID.
private struct EnableBiometricsSheet: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(AppStore.self) private var store
    let email: String
    @State private var password = ""
    @State private var busy = false
    @State private var error: String?
    @FocusState private var focused: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Image(systemName: Biometrics.symbol)
                .font(.app(28))
                .foregroundStyle(Theme.onLime)
                .frame(width: 56, height: 56)
                .background(Theme.lime, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
            VStack(alignment: .leading, spacing: 4) {
                Text("Confirm your password").font(.app(22, .semibold))
                Text("\(Biometrics.label) will use it to sign you in as \(email).")
                    .font(.app(14)).foregroundStyle(Theme.ink2)
            }
            SecureField("", text: $password, prompt: Text("Password").foregroundStyle(Theme.ink3))
                .textContentType(.password)
                .focused($focused)
                .submitLabel(.done)
                .onSubmit(confirm)
                .font(.app(17, .medium))
                .padding(.horizontal, 18)
                .frame(height: 56)
                .background(Theme.well, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
            if let error {
                Text(error).font(.app(13, .medium)).foregroundStyle(Theme.expense)
            }
            Button(action: confirm) {
                if busy { ProgressView().tint(Theme.onLime) } else { Text("Turn on \(Biometrics.label)") }
            }
            .buttonStyle(PrimaryButtonStyle())
            .disabled(password.isEmpty || busy)
        }
        .padding(24)
        .onAppear { focused = true }
    }

    private func confirm() {
        guard !password.isEmpty, !busy else { return }
        busy = true
        error = nil
        Task {
            do {
                // Verifies the password and renews the session in one go.
                _ = try await APIClient.shared.login(email: email, password: password)
                try Biometrics.save(email: email, password: password)
                Haptics.success()
                store.show(.success("\(Biometrics.label) sign-in is on"))
                dismiss()
            } catch let failure as APIError {
                error = failure.status == nil ? "Connect to the internet to confirm your password." : failure.localizedDescription
            } catch {
                self.error = AppStore.isNetwork(error) ? "Connect to the internet to confirm your password." : "Couldn't turn on \(Biometrics.label)."
            }
            busy = false
        }
    }
}
