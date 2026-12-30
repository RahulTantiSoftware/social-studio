"use client";

import { useEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";

export type StudioTheme = "light" | "dark";

const STORAGE_KEY = "social-studio-theme";

function resolveSystemTheme(): StudioTheme {
  if (typeof window === "undefined") return "dark";
  return window.matchMedia &&
    window.matchMedia("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
}

function readEffectiveTheme(): StudioTheme {
  if (typeof document !== "undefined") {
    if (document.documentElement.classList.contains("light")) return "light";
    if (document.documentElement.classList.contains("dark")) return "dark";
  }
  if (typeof window !== "undefined") {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved === "light" || saved === "dark") return saved;
    } catch {
      // ignore storage errors
    }
  }
  return resolveSystemTheme();
}

export function applyStudioTheme(theme: StudioTheme, persist = false) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.classList.remove("light", "dark");
  root.classList.add(theme);
  root.dataset.theme = theme;
  root.style.colorScheme = theme;

  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute("content", theme === "light" ? "#f6f7fb" : "#06070d");
  }

  if (persist && typeof window !== "undefined") {
    try {
      window.localStorage.setItem(STORAGE_KEY, theme);
    } catch {
      // ignore storage errors
    }
  }
}

export function ThemeToggle({
  compact = false,
  className = "",
}: {
  compact?: boolean;
  className?: string;
}) {
  const [theme, setTheme] = useState<StudioTheme>("dark");
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    const initial = readEffectiveTheme();
    setTheme(initial);
    applyStudioTheme(initial, false);
    setMounted(true);

    // Follow OS/browser theme live whenever the user has not manually overridden it
    const mql = window.matchMedia("(prefers-color-scheme: dark)");
    const onSystemChange = (ev: MediaQueryListEvent) => {
      try {
        const saved = window.localStorage.getItem(STORAGE_KEY);
        if (saved === "light" || saved === "dark") return;
      } catch {
        // ignore
      }
      const next: StudioTheme = ev.matches ? "dark" : "light";
      setTheme(next);
      applyStudioTheme(next, false);
    };
    const onStorage = (ev: StorageEvent) => {
      if (ev.key !== STORAGE_KEY) return;
      const next: StudioTheme =
        ev.newValue === "light" || ev.newValue === "dark"
          ? ev.newValue
          : resolveSystemTheme();
      setTheme(next);
      applyStudioTheme(next, false);
    };

    mql.addEventListener("change", onSystemChange);
    window.addEventListener("storage", onStorage);
    return () => {
      mql.removeEventListener("change", onSystemChange);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  function handleToggle() {
    const next: StudioTheme = theme === "dark" ? "light" : "dark";
    setTheme(next);
    applyStudioTheme(next, true);
  }

  const isDark = theme === "dark";

  return (
    <button
      type="button"
      onClick={handleToggle}
      aria-label={isDark ? "Switch to Light Mode" : "Switch to Dark Mode"}
      title={isDark ? "Switch to Light Mode" : "Switch to Dark Mode"}
      className={`studio-theme-toggle inline-flex shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-full border transition active:scale-95 ${
        compact ? "p-1.5" : "px-2.5 py-1.5 text-[11px] font-semibold"
      } ${
        isDark
          ? "border-white/[0.1] bg-white/[0.04] text-amber-300 hover:border-amber-300/40 hover:bg-amber-400/10"
          : "border-slate-300/80 bg-white text-indigo-700 shadow-xs hover:border-indigo-400 hover:bg-indigo-50"
      } ${className}`}
    >
      {mounted ? (
        isDark ? (
          <Sun className="h-3.5 w-3.5 shrink-0" />
        ) : (
          <Moon className="h-3.5 w-3.5 shrink-0" />
        )
      ) : (
        <Sun className="h-3.5 w-3.5 shrink-0 opacity-60" />
      )}
      {!compact && (
        <span className="hidden sm:inline">{isDark ? "Light" : "Dark"}</span>
      )}
    </button>
  );
}
