import SwiftUI
import UIKit

/// Fintech look: warm off-white canvas, white cards, near-black ink and a
/// single lime accent. Color is reserved for meaning (income/expense, category).
enum Theme {
    static let canvas = Color(hex: "#EFF0EC")
    static let surface = Color.white
    static let well = Color(hex: "#F4F5F1")      // inset fields, keypad keys
    static let chip = Color(hex: "#E9EBE5")
    static let line = Color(hex: "#E3E5DF")
    static let ink = Color(hex: "#121411")
    static let ink2 = Color(hex: "#6C7069")
    static let ink3 = Color(hex: "#A3A79F")
    static let lime = Color(hex: "#D4F36A")
    static let limeSoft = Color(hex: "#EDF8C9")
    static let limeInk = Color(hex: "#3C4A10")
    static let income = Color(hex: "#2E8B47")
    static let expense = Color(hex: "#D23B3B")
    static let violet = Color(hex: "#7B6CF6")
    static let violetSoft = Color(hex: "#ECEAFE")

    static let radius: CGFloat = 26
    static let pad: CGFloat = 20
}

extension Color {
    init(hex: String) {
        var value = hex.trimmingCharacters(in: .whitespacesAndNewlines).replacingOccurrences(of: "#", with: "")
        if value.count == 3 { value = value.map { "\($0)\($0)" }.joined() }
        var int: UInt64 = 0
        Scanner(string: value).scanHexInt64(&int)
        let r, g, b: Double
        if value.count == 6 {
            r = Double((int >> 16) & 0xFF) / 255
            g = Double((int >> 8) & 0xFF) / 255
            b = Double(int & 0xFF) / 255
        } else {
            r = 0.45; g = 0.47; b = 0.44
        }
        self.init(.sRGB, red: r, green: g, blue: b)
    }

    /// Antd preset names the web app's color picker can store.
    static func named(_ value: String?) -> Color? {
        guard let value, !value.isEmpty else { return nil }
        if value.hasPrefix("#") { return Color(hex: value) }
        let presets: [String: String] = [
            "magenta": "#C41D7F", "red": "#CF1322", "volcano": "#D4380D", "orange": "#D46B08",
            "gold": "#D48806", "lime": "#7CB305", "green": "#389E0D", "cyan": "#08979C",
            "blue": "#0958D9", "geekblue": "#1D39C4", "purple": "#531DAB", "pink": "#C41D7F",
            "yellow": "#D4B106", "grey": "#595959", "gray": "#595959", "black": "#1F1F1F",
        ]
        return presets[value.lowercased()].map(Color.init(hex:))
    }
}

// MARK: Money

enum Money {
    private static let formatter: NumberFormatter = {
        let f = NumberFormatter()
        f.locale = Locale(identifier: "de_DE")
        f.numberStyle = .decimal
        f.minimumFractionDigits = 2
        f.maximumFractionDigits = 2
        return f
    }()

    private static let whole: NumberFormatter = {
        let f = NumberFormatter()
        f.locale = Locale(identifier: "de_DE")
        f.numberStyle = .decimal
        f.maximumFractionDigits = 0
        return f
    }()

    /// "€ 1.234,56"
    static func format(_ value: Double, sign: Bool = false) -> String {
        let body = formatter.string(from: NSNumber(value: abs(value))) ?? "0,00"
        let prefix = value < 0 ? "−" : (sign && value > 0 ? "+" : "")
        return "\(prefix)€\u{2009}\(body)"
    }

    static func compact(_ value: Double) -> String {
        let prefix = value < 0 ? "−" : ""
        return "\(prefix)€\u{2009}\(whole.string(from: NSNumber(value: abs(value).rounded())) ?? "0")"
    }

    /// Integer part with thousands separator, and the two-digit cents.
    static func parts(_ value: Double) -> (whole: String, cents: String) {
        let text = formatter.string(from: NSNumber(value: abs(value))) ?? "0,00"
        let pieces = text.split(separator: ",", maxSplits: 1).map(String.init)
        return (pieces.first ?? "0", pieces.count > 1 ? pieces[1] : "00")
    }

    static func percent(_ value: Double) -> String {
        "\(Int((value * 100).rounded()))%"
    }
}

// MARK: Typography

extension Font {
    static func display(_ size: CGFloat, _ weight: Font.Weight = .semibold) -> Font {
        .system(size: size, weight: weight, design: .default).monospacedDigit()
    }
}

// MARK: Haptics

enum Haptics {
    static func tap() { UIImpactFeedbackGenerator(style: .light).impactOccurred() }
    static func soft() { UIImpactFeedbackGenerator(style: .soft).impactOccurred(intensity: 0.7) }
    static func success() { UINotificationFeedbackGenerator().notificationOccurred(.success) }
    static func error() { UINotificationFeedbackGenerator().notificationOccurred(.error) }
    static func select() { UISelectionFeedbackGenerator().selectionChanged() }
}
