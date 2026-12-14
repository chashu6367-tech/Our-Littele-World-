"use client";
import { createContext, useCallback, useContext, useEffect, useState } from "react";
import {
  DEFAULT_THEME,
  THEME_META,
  THEME_STORAGE_KEY,
  type ThemeMode,
  buildThemeCookieString,
  normalizeThemeMode,
  readSavedThemeClient,
} from "@/lib/theme";

interface ThemeContextValue {
  theme: ThemeMode;
  mounted: boolean;
  setTheme: (next: ThemeMode) => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  theme: DEFAULT_THEME,
  mounted: false,
  setTheme: () => {},
});

function applyThemeToDom(mode: ThemeMode) {
  const safe = normalizeThemeMode(mode);
  const meta = THEME_META[safe];
  const root = document.documentElement;
  root.dataset.theme = safe;
  root.style.colorScheme = meta.colorScheme;
  const themeColorMeta = document.querySelector('meta[name="theme-color"]');
  if (themeColorMeta) {
    themeColorMeta.setAttribute("content", meta.themeColor);
  }
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = useState<ThemeMode>(DEFAULT_THEME);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    const rootAttr = document.documentElement.dataset.theme;
    const initial = rootAttr ? normalizeThemeMode(rootAttr) : readSavedThemeClient();
    applyThemeToDom(initial);
    setThemeState(initial);
    setMounted(true);

    const onStorage = (event: StorageEvent) => {
      if (event.key !== THEME_STORAGE_KEY) return;
      const synced = normalizeThemeMode(event.newValue);
      applyThemeToDom(synced);
      setThemeState(synced);
      const isHttps = window.location.protocol === "https:";
      document.cookie = buildThemeCookieString(synced, isHttps);
    };

    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const setTheme = useCallback((next: ThemeMode) => {
    const safe = normalizeThemeMode(next);
    applyThemeToDom(safe);
    setThemeState(safe);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, safe);
    } catch {
      /* ignore storage errors */
    }
    const isHttps = typeof window !== "undefined" && window.location.protocol === "https:";
    document.cookie = buildThemeCookieString(safe, isHttps);
  }, []);

  return (
    <ThemeContext.Provider value={{ theme, mounted, setTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  return useContext(ThemeContext);
}
