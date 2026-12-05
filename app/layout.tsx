import type { Metadata, Viewport } from "next";
import type React from "react";
import { Public_Sans, Space_Grotesk, Space_Mono } from "next/font/google";
import { SpeedInsights } from "@vercel/speed-insights/next";
import "./globals.css";

// Self-hosted via next/font: served from our own origin with no render-blocking
// cross-origin stylesheet and a size-adjusted fallback to cut the swap reflow.
// The roles are set in globals.css (--font-sans, --font-display, --font-mono).
//
// latin-ext and vietnamese as well as latin: members' names are on every
// screen, and a name with a letter outside basic Latin (Łukasz, Bùi, Ödön) used
// to fall back to another typeface for that one letter.

// Everything people read.
const publicSans = Public_Sans({
  subsets: ["latin", "latin-ext", "vietnamese"],
  display: "swap",
  variable: "--font-public-sans",
});

// The Chambers wordmark (`font-display`).
const spaceGrotesk = Space_Grotesk({
  subsets: ["latin", "latin-ext", "vietnamese"],
  display: "swap",
  variable: "--font-space-grotesk",
});

// Reservation codes (`font-mono`), which used to fall back to whatever
// monospace the device had. Space Mono is Space Grotesk's sibling.
const spaceMono = Space_Mono({
  subsets: ["latin", "latin-ext", "vietnamese"],
  weight: ["400", "700"],
  display: "swap",
  variable: "--font-space-mono",
});

export const metadata: Metadata = {
  title: "Chambers",
  description: "SGA's Space Manager",
  manifest: "/manifest.json",
};

export const viewport: Viewport = {
  themeColor: "#0a1628",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${publicSans.variable} ${spaceGrotesk.variable} ${spaceMono.variable}`}>
      <body>
        {children}
        <SpeedInsights />
      </body>
    </html>
  );
}
