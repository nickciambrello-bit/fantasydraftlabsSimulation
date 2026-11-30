import type { Config } from "tailwindcss";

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
      },
      boxShadow: {
        glow: "0 0 0 1px rgba(52,211,153,.25), 0 8px 30px -8px rgba(52,211,153,.45)",
      },
    },
  },
  plugins: [],
};
export default config;
