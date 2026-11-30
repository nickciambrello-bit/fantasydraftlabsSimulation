import type { Metadata, Viewport } from "next";
import { Inter, Space_Grotesk } from "next/font/google";
import "./globals.css";

const sans = Inter({ subsets: ["latin"], variable: "--font-sans", display: "swap" });
const display = Space_Grotesk({ subsets: ["latin"], variable: "--font-display", weight: ["500", "600", "700"], display: "swap" });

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
