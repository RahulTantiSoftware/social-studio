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
  title: "Rivaansh Studio — All-in-One AI Video Studio",
  description:
    "Create Animation, Explainers, Cartoons, 3D & Realistic AI Human videos — Reels and Long-Form — in minutes without camera or editor. Prepaid Studio Credits starting at ₹99.",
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
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f6f7fb" },
    { media: "(prefers-color-scheme: dark)", color: "#06070d" },
  ],
};

const THEME_INIT_SCRIPT = `(function(){try{var k='social-studio-theme';var s=localStorage.getItem(k);var t=(s==='light'||s==='dark')?s:(window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light');var r=document.documentElement;r.classList.remove('light','dark');r.classList.add(t);r.dataset.theme=t;r.style.colorScheme=t;}catch(e){document.documentElement.classList.add('dark');}})();`;

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" suppressHydrationWarning className={plusJakarta.variable}>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="studio-ambient-bg min-h-dvh text-zinc-100 antialiased selection:bg-amber-400/30 selection:text-amber-100 transition-colors duration-200">
        {children}
      </body>
    </html>
  );
}
