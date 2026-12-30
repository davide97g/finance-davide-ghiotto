import SwiftUI

/// Profile › Notifications: permission, which alerts this iPhone gets, and a test.
struct NotificationsView: View {
    @Environment(PushStore.self) private var push
    @Environment(\.openURL) private var openURL

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                VStack(alignment: .leading, spacing: 6) {
                    Text("Notifications").font(.app(30, .semibold)).tracking(-0.6)
                    Text("Only what needs you: budgets, the other person's big expenses and your bank.")
                        .font(.app(14)).foregroundStyle(Theme.ink2)
                }
                .padding(.top, 4)

                switch push.permission {
                case .allowed: settings
                case .denied: blocked
                default: intro
                }
            }
            .padding(.horizontal, Theme.pad)
            .padding(.bottom, 32)
        }
        .background(Theme.canvas)
        .toolbar(.visible, for: .navigationBar)
        .navigationBarTitleDisplayMode(.inline)
        .task { await push.refreshPermission() }
    }

    private var intro: some View {
        VStack(alignment: .leading, spacing: 14) {
            RoundIcon(symbol: "bell.badge.fill", size: 56, fill: Theme.lime, tint: Theme.onLime)
            Text("Turn on to hear about budgets near their limit, large expenses the other person logs, new bank movements to review and bank access that's about to expire.")
                .font(.app(15)).foregroundStyle(Theme.ink2)
            Button("Turn on notifications") { Task { await push.enable() } }
                .buttonStyle(PrimaryButtonStyle())
        }
        .card(padding: 20)
    }

    private var blocked: some View {
        VStack(alignment: .leading, spacing: 14) {
            RoundIcon(symbol: "bell.slash.fill", size: 56, fill: Theme.well, tint: Theme.ink2)
            Text("Notifications are off for Finance in Settings.").font(.app(16, .semibold))
            Button("Open Settings") {
                if let url = URL(string: UIApplication.openNotificationSettingsURLString) { openURL(url) }
            }
            .buttonStyle(PrimaryButtonStyle())
        }
        .card(padding: 20)
    }

    private var settings: some View {
        VStack(alignment: .leading, spacing: 16) {
            if push.serverReady == false {
                Label("The server isn't set up to send notifications yet. Your choices are saved for when it is.",
                      systemImage: "exclamationmark.triangle.fill")
                    .font(.app(14, .medium))
                    .foregroundStyle(Theme.ink)
                    .padding(16)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(Color(light: "#FFF0D2", dark: "#3A2A0E"), in: RoundedRectangle(cornerRadius: 20, style: .continuous))
            }

            VStack(spacing: 0) {
                toggle("target", "Budgets", "At 80% and when one is over", \.budget)
                Divider().padding(.leading, 52)
                toggle("person.2", "Other person's expenses", "From \(Money.compact(Double(push.prefs.largeExpense))) up", \.partner)
                if push.prefs.partner {
                    Stepper(value: Binding(get: { push.prefs.largeExpense },
                                           set: { value in push.update { $0.largeExpense = value } }),
                            in: 10...2000, step: value(step: push.prefs.largeExpense)) {
                        Text("Threshold \(Money.compact(Double(push.prefs.largeExpense)))")
                            .font(.app(15, .medium)).foregroundStyle(Theme.ink2)
                    }
                    .padding(.leading, 52)
                    .padding(.trailing, 16)
                    .padding(.bottom, 12)
                }
                Divider().padding(.leading, 52)
                toggle("building.columns", "Bank movements", "New ones waiting to be reviewed", \.bank)
                Divider().padding(.leading, 52)
                toggle("clock.badge.exclamationmark", "Bank access", "7 days and 1 day before it ends", \.consent)
                Divider().padding(.leading, 52)
                toggle("calendar.badge.clock", "Weekly summary", "Monday morning, last week against the usual", \.digest)
            }
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: Theme.radius, style: .continuous))

            Button {
                Task { await push.sendTest() }
            } label: {
                HStack {
                    if push.busy { ProgressView() } else { Image(systemName: "paperplane") }
                    Text("Send a test")
                }
                .font(.app(16, .semibold))
                .foregroundStyle(Theme.ink)
                .frame(maxWidth: .infinity, minHeight: 52)
                .background(Theme.surface, in: Capsule())
            }
            .buttonStyle(.pressable)
            .disabled(push.busy || !push.isOn)

            Text("Your own expenses never notify you; budget alerts reach the other person when you cross a limit.")
                .font(.app(12)).foregroundStyle(Theme.ink3)
        }
    }

    /// Finer steps for small thresholds, coarser for big ones.
    private func value(step current: Int) -> Int { current < 100 ? 10 : current < 500 ? 50 : 100 }

    private func toggle(_ symbol: String, _ title: String, _ caption: String,
                        _ key: WritableKeyPath<PushStore.Prefs, Bool>) -> some View {
        HStack(spacing: 14) {
            Image(systemName: symbol).font(.app(15, .semibold)).foregroundStyle(Theme.ink2).frame(width: 22)
            Toggle(isOn: Binding(get: { push.prefs[keyPath: key] },
                                 set: { on in push.update { $0[keyPath: key] = on } })) {
                VStack(alignment: .leading, spacing: 1) {
                    Text(title).font(.app(16, .medium))
                    Text(caption).font(.app(12)).foregroundStyle(Theme.ink2)
                }
            }
            .tint(Theme.income)
        }
        .padding(.horizontal, 16)
        .frame(minHeight: 62)
    }
}
