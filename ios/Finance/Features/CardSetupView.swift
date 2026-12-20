import SwiftUI

/// How to have every Apple Pay payment logged on its own. Apps can't create
/// automations, so this walks through the 2 minutes in Shortcuts.
struct CardSetupView: View {
    private let steps: [(symbol: String, title: String, detail: String)] = [
        ("square.on.square", "Open Shortcuts", "Go to the Automation tab and tap +."),
        ("wallet.pass", "Choose Wallet", "Pick the cards to follow, then turn on Run Immediately."),
        ("plus.square.dashed", "Add Finance's action", "New Blank Automation, then search for “Log Card Payment”."),
        ("arrow.right.circle", "Pass amount and merchant", "Tap Amount and choose Shortcut Input › Amount; do the same for Merchant."),
        ("tag", "Optional: a fallback category", "Used for shops you've never logged before. Otherwise Finance uses your most used one."),
    ]

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                VStack(alignment: .leading, spacing: 8) {
                    RoundIcon(symbol: "creditcard.fill", size: 56, fill: Theme.lime, tint: Theme.onLime)
                    Text("Log card payments automatically").font(.app(28, .semibold)).tracking(-0.5)
                    Text("Every Apple Pay payment becomes an expense, with the category you used last time at that shop. It works offline and syncs later.")
                        .font(.app(15)).foregroundStyle(Theme.ink2)
                }

                VStack(spacing: 0) {
                    ForEach(Array(steps.enumerated()), id: \.offset) { index, step in
                        if index > 0 { Divider().padding(.leading, 64) }
                        HStack(alignment: .top, spacing: 14) {
                            Text("\(index + 1)")
                                .font(.app(15, .bold))
                                .foregroundStyle(Theme.limeInk)
                                .frame(width: 34, height: 34)
                                .background(Theme.limeSoft, in: Circle())
                            VStack(alignment: .leading, spacing: 3) {
                                Label(step.title, systemImage: step.symbol)
                                    .font(.app(16, .semibold))
                                    .labelStyle(.titleOnly)
                                Text(step.detail).font(.app(14)).foregroundStyle(Theme.ink2)
                            }
                            Spacer(minLength: 0)
                        }
                        .padding(16)
                    }
                }
                .background(Theme.surface, in: RoundedRectangle(cornerRadius: Theme.radius, style: .continuous))

                Label("When the bank movement arrives, Finance links it to this expense on its own, so it won't show up to review.",
                      systemImage: "link")
                    .font(.app(14))
                    .foregroundStyle(Theme.ink2)
                    .padding(16)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(Theme.violetSoft, in: RoundedRectangle(cornerRadius: 20, style: .continuous))

                if let url = URL(string: "shortcuts://") {
                    Link(destination: url) {
                        Label("Open Shortcuts", systemImage: "arrow.up.forward.app")
                    }
                    .buttonStyle(PrimaryButtonStyle())
                }
            }
            .padding(.horizontal, Theme.pad)
            .padding(.bottom, 32)
        }
        .background(Theme.canvas)
        .toolbar(.visible, for: .navigationBar)
        .navigationBarTitleDisplayMode(.inline)
    }
}
