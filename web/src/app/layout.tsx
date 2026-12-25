import type { Metadata, Viewport } from "next";
import { Plus_Jakarta_Sans } from "next/font/google";
import "./globals.css";

const plusJakarta = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
  variable: "--font-jakarta",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Social Studio by RivaanshPrep — AI 3D Hindi Reels Studio",
  description:
    "Create viral 3D Hindi Reels & 15-min Cinema Stories in minutes without camera or editor. Prepaid Studio Credits starting at ₹99.",
  manifest: "/manifest.webmanifest",
  verification: {
    google: "NWHUOJI6lZSbzKG_xVcooXRLHKTpzP8YaWaWoT1Tds4",
  },
  icons: {
    icon: "/logo-64.png",
    shortcut: "/logo-64.png",
    apple: "/logo-192.png",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  themeColor: "#06070d",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={`dark ${plusJakarta.variable}`}>
      <body className="studio-ambient-bg min-h-dvh text-zinc-100 antialiased selection:bg-amber-400/30 selection:text-amber-100">
        {children}
      </body>
    </html>
  );
}
