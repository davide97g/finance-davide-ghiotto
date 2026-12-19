import SwiftUI
import UIKit

/// Fintech look: warm off-white canvas, white cards, near-black ink and a
/// single lime accent; in dark mode a warm near-black canvas with the same
/// lime. Color is reserved for meaning (income/expense, category).
enum Theme {
    static let canvas = Color(light: "#EFF0EC", dark: "#0D0E0C")
    static let surface = Color(light: "#FFFFFF", dark: "#1A1C19")
    static let well = Color(light: "#F4F5F1", dark: "#242723")      // inset fields, keypad keys
    static let chip = Color(light: "#E9EBE5", dark: "#2C2F2B")
    static let line = Color(light: "#E3E5DF", dark: "#2E312D")
    static let ink = Color(light: "#121411", dark: "#F2F4EF")
    static let ink2 = Color(light: "#6C7069", dark: "#A3A79F")
    static let ink3 = Color(light: "#A3A79F", dark: "#6F736C")
    static let lime = Color(hex: "#D4F36A")
    /// Text and icons sitting on lime: always dark.
    static let onLime = Color(hex: "#121411")
    static let limeSoft = Color(light: "#EDF8C9", dark: "#2C3612")
    static let limeInk = Color(light: "#3C4A10", dark: "#D4F36A")
    static let income = Color(light: "#2E8B47", dark: "#5BCB7A")
    static let expense = Color(light: "#D23B3B", dark: "#FF6E6E")
    static let violet = Color(light: "#7B6CF6", dark: "#A99FFF")
    static let violetSoft = Color(light: "#ECEAFE", dark: "#25223D")
    /// The selected tab pill: ink in light mode, lime in dark.
    static let pill = Color(light: "#121411", dark: "#D4F36A")
    static let onPill = Color(light: "#D4F36A", dark: "#121411")
    static let rim = Color(light: "#FFFFFF", dark: "#3A3D39")
    static let toast = Color(light: "#121411", dark: "#2C2F2B")

    static let radius: CGFloat = 26
    static let pad: CGFloat = 20
}

extension Color {
    /// Resolves per trait, so `.environment(\.colorScheme, …)` and the system setting both apply.
    init(light: String, dark: String) {
        let l = UIColor(Color(hex: light)), d = UIColor(Color(hex: dark))
        self.init(uiColor: UIColor { $0.userInterfaceStyle == .dark ? d : l })
    }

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
    /// Follows the Dynamic Type setting, capped so layouts built for the
    /// default size don't break at the largest accessibility sizes.
    static func app(_ size: CGFloat, _ weight: Font.Weight = .regular, design: Font.Design = .default) -> Font {
        .system(size: TypeScale.value(size), weight: weight, design: design)
    }

    static func display(_ size: CGFloat, _ weight: Font.Weight = .semibold) -> Font {
        .system(size: TypeScale.value(size, cap: 1.2), weight: weight, design: .default).monospacedDigit()
    }
}

enum TypeScale {
    static func value(_ size: CGFloat, cap: CGFloat = 1.35) -> CGFloat {
        min(UIFontMetrics(forTextStyle: .body).scaledValue(for: size), size * cap)
    }
}

// MARK: Haptics

enum Haptics {
    static func tap() { UIImpactFeedbackGenerator(style: .light).impactOccurred() }
    static func soft() { UIImpactFeedbackGenerator(style: .soft).impactOccurred(intensity: 0.7) }
    static func success() { UINotificationFeedbackGenerator().notificationOccurred(.success) }
    static func error() { UINotificationFeedbackGenerator().notificationOccurred(.error) }
    static func warning() { UINotificationFeedbackGenerator().notificationOccurred(.warning) }
    static func select() { UISelectionFeedbackGenerator().selectionChanged() }
}

// MARK: Appearance

enum Appearance: String, CaseIterable, Identifiable {
    case system, light, dark
    static let key = "appearance"

    var id: String { rawValue }
    var label: String { rawValue.capitalized }
    var scheme: ColorScheme? {
        switch self {
        case .system: return nil
        case .light: return .light
        case .dark: return .dark
        }
    }

    static var current: Appearance {
        Appearance(rawValue: UserDefaults.standard.string(forKey: key) ?? "") ?? .system
    }
}
