/** @type {import('tailwindcss').Config} */
const token = (name) => `rgb(var(--${name}) / <alpha-value>)`;

/**
 * Same palette as the iOS app (`ios/Finance/Design/Theme.swift`): warm
 * off-white canvas, white cards, near-black ink, one lime accent. The
 * shadcn names (background, card, muted…) point at the same tokens so the
 * remaining Radix dialogs match.
 */
export default {
  darkMode: ["class"],
  content: ["./index.html", "./src/**/*.{ts,tsx,js,jsx}"],
  theme: {
    extend: {
      colors: {
        canvas: token("canvas"),
        surface: token("surface"),
        well: token("well"),
        chip: token("chip"),
        line: token("line"),
        ink: { DEFAULT: token("ink"), 2: token("ink2"), 3: token("ink3") },
        lime: { DEFAULT: token("lime"), soft: token("lime-soft"), ink: token("lime-ink") },
        "on-lime": token("on-lime"),
        income: token("income"),
        expense: token("expense"),
        earning: token("income"),
        violet: { DEFAULT: token("violet"), soft: token("violet-soft") },
        pill: { DEFAULT: token("pill"), on: token("on-pill") },
        rim: token("rim"),
        toast: token("toast"),
        warn: { DEFAULT: token("warn"), soft: token("warn-soft") },

        background: token("canvas"),
        foreground: token("ink"),
        border: token("line"),
        input: token("line"),
        ring: token("ink3"),
        primary: { DEFAULT: token("ink"), foreground: token("surface") },
        secondary: { DEFAULT: token("well"), foreground: token("ink") },
        destructive: { DEFAULT: token("expense"), foreground: "#ffffff" },
        muted: { DEFAULT: token("well"), foreground: token("ink2") },
        accent: { DEFAULT: token("well"), foreground: token("ink") },
        popover: { DEFAULT: token("surface"), foreground: token("ink") },
        card: { DEFAULT: token("surface"), foreground: token("ink") },
      },
      borderRadius: {
        card: "26px",
        lg: "0.75rem",
        md: "0.5rem",
        sm: "0.375rem",
      },
      fontFamily: {
        sans: ["-apple-system", "BlinkMacSystemFont", '"SF Pro Text"', "Inter", '"Segoe UI"', "Roboto", "system-ui", "sans-serif"],
        display: ["-apple-system", "BlinkMacSystemFont", '"SF Pro Display"', "Inter", '"Segoe UI"', "Roboto", "system-ui", "sans-serif"],
      },
      boxShadow: {
        float: "0 10px 30px -10px rgb(0 0 0 / 0.25), 0 2px 8px -2px rgb(0 0 0 / 0.12)",
        lime: "0 10px 24px -6px rgb(var(--lime) / 0.65)",
      },
      keyframes: {
        "sheet-in": { from: { transform: "translateY(100%)" }, to: { transform: "translateY(0)" } },
        "sheet-out": { from: { transform: "translateY(0)" }, to: { transform: "translateY(100%)" } },
        "fade-in": { from: { opacity: "0" }, to: { opacity: "1" } },
        "fade-out": { from: { opacity: "1" }, to: { opacity: "0" } },
        "pop-in": { "0%": { opacity: "0", transform: "translateY(10px) scale(.96)" }, "100%": { opacity: "1", transform: "none" } },
        "bounce-in": { "0%": { transform: "scale(.85)" }, "60%": { transform: "scale(1.06)" }, "100%": { transform: "scale(1)" } },
        blink: { "0%,49%": { opacity: "1" }, "50%,100%": { opacity: "0" } },
      },
      animation: {
        "sheet-in": "sheet-in .42s cubic-bezier(.32,.72,0,1)",
        "sheet-out": "sheet-out .28s cubic-bezier(.32,.72,0,1)",
        "fade-in": "fade-in .25s ease",
        "fade-out": "fade-out .2s ease",
        "pop-in": "pop-in .35s cubic-bezier(.32,.72,0,1) both",
        "bounce-in": "bounce-in .4s cubic-bezier(.32,.72,0,1)",
        blink: "blink 1s step-end infinite",
      },
    },
  },
  plugins: [],
};
