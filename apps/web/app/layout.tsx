import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import "./globals.css";

// Fonts ship with the app (not fetched from Google at build time, which can fail on Vercel).
const sans = localFont({ src: "./fonts/inter-latin.woff2", variable: "--font-sans", weight: "100 900", display: "swap" });
const display = localFont({ src: "./fonts/space-grotesk-latin.woff2", variable: "--font-display", weight: "300 700", display: "swap" });

export const metadata: Metadata = {
  title: { default: "Fantasy Draft Labs", template: "%s · Fantasy Draft Labs" },
  description: "Simulation-powered fantasy football: mock drafts, draft plans, keeper value, start/sit, waivers, trades and the playoff race for your Sleeper league.",
};

export const viewport: Viewport = { themeColor: "#05070c" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${sans.variable} ${display.variable}`}>
      <body className="min-h-screen font-sans antialiased">{children}</body>
    </html>
  );
}
