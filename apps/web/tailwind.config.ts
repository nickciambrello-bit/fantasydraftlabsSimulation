import type { Config } from "tailwindcss";
import colors from "tailwindcss/colors";

// Color system: one hue = one meaning, everywhere (Draft, Season, Playoffs).
// Use these names in pages, never raw hues like emerald-300 or red-400.
// The full guide, with the contrast numbers behind it, is in apps/web/COLORS.md.
//
//   accent  emerald  brand + "act here": buttons, links, the selected tab,
//                    your team, the pick we recommend
//   good    emerald  a better outcome: a gain, a win chance up, success
//   bad     rose     a worse outcome: a loss, bust odds, errors
//   warn    amber    check this: injury status, a mismatch, a caution note
//   info    sky      neutral fact or mode: replay mode, notes
//   keeper  violet   keepers (a league concept, not good or bad)
//   fg      white    text, in three steps that all pass WCAG AA (4.5:1)
//
// good and accent share a hue on purpose (the brand green already reads as
// "good"), so a good number always carries a sign or a word too ("+3.2",
// "Sure win"). That also keeps meaning for color-blind users.
const config: Config = {
  content: ["./app/**/*.{js,ts,jsx,tsx,mdx}", "./components/**/*.{js,ts,jsx,tsx,mdx}"],
  theme: {
    extend: {
      fontFamily: {
        sans: ["var(--font-sans)", "ui-sans-serif", "system-ui", "sans-serif"],
        display: ["var(--font-display)", "var(--font-sans)", "ui-sans-serif", "sans-serif"],
      },
      colors: {
        ink: { 950: "#05070c", 900: "#080b12", 800: "#0d121c", 700: "#141b28" },
        accent: colors.emerald,
        brand2: colors.cyan,
        good: colors.emerald,
        bad: colors.rose,
        warn: colors.amber,
        info: colors.sky,
        keeper: colors.violet,
        fg: {
          // Main text and numbers (about 16:1 on the page background).
          DEFAULT: "#e6edf3",
          // Secondary text: descriptions, table cells (about 9.5:1).
          muted: "rgb(255 255 255 / 0.72)",
          // Labels, captions, footnotes, placeholders (about 6:1, the floor).
          subtle: "rgb(255 255 255 / 0.55)",
        },
      },
      boxShadow: {
        glow: "0 0 0 1px rgba(52,211,153,.25), 0 8px 30px -8px rgba(52,211,153,.45)",
      },
    },
  },
  plugins: [],
};
export default config;
