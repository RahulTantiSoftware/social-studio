import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Social Studio by RivaanshPrep — AI 3D Hindi Reels Studio",
  description:
    "Create viral 3D Hindi Reels in minutes without camera or editor. Prepaid Studio Credits starting at ₹99.",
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
  themeColor: "#09090b",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-dvh bg-zinc-950 text-zinc-100 antialiased">
        {children}
      </body>
    </html>
  );
}
