export const THEME_MODES = ["light", "dark", "eye-care"] as const;
export type ThemeMode = (typeof THEME_MODES)[number];

export const DEFAULT_THEME: ThemeMode = "light";
export const THEME_STORAGE_KEY = "olw_theme_v1";
export const THEME_COOKIE_NAME = "olw_theme";

export interface ThemeMeta {
  label: string;
  description: string;
  themeColor: string;
  colorScheme: "light" | "dark";
  swatches: readonly [string, string, string, string];
}

export const THEME_META: Record<ThemeMode, ThemeMeta> = {
  light: {
    label: "Light",
    description: "Warm cream & soft blush",
    themeColor: "#faf6f0",
    colorScheme: "light",
    swatches: ["#faf6f0", "#ffffff", "#a8485a", "#2b2124"],
  },
  dark: {
    label: "Dark",
    description: "Charcoal with warm rose & gold",
    themeColor: "#161214",
    colorScheme: "dark",
    swatches: ["#161214", "#251e22", "#d97788", "#f3ebe6"],
  },
  "eye-care": {
    label: "Eye Care",
    description: "Warm ivory parchment, gentler contrast",
    themeColor: "#f4ebd9",
    colorScheme: "light",
    swatches: ["#f4ebd9", "#faf3e5", "#9d4b58", "#3b2f28"],
  },
};

export function normalizeThemeMode(value: unknown): ThemeMode {
  if (typeof value === "string" && (THEME_MODES as readonly string[]).includes(value)) {
    return value as ThemeMode;
  }
  return DEFAULT_THEME;
}

export function nextThemeMode(current: ThemeMode): ThemeMode {
  const idx = THEME_MODES.indexOf(normalizeThemeMode(current));
  return THEME_MODES[(idx + 1) % THEME_MODES.length];
}

export function parseThemeCookie(cookieString: string | null | undefined): ThemeMode | null {
  if (!cookieString) return null;
  const pairs = cookieString.split(";");
  for (const pair of pairs) {
    const idx = pair.indexOf("=");
    if (idx === -1) continue;
    const name = pair.slice(0, idx).trim();
    if (name !== THEME_COOKIE_NAME) continue;
    const raw = decodeURIComponent(pair.slice(idx + 1).trim());
    if ((THEME_MODES as readonly string[]).includes(raw)) {
      return raw as ThemeMode;
    }
    return null;
  }
  return null;
}

export function buildThemeCookieString(mode: ThemeMode, isHttps = false): string {
  const safe = normalizeThemeMode(mode);
  return `${THEME_COOKIE_NAME}=${encodeURIComponent(safe)}; Path=/; Max-Age=31536000; SameSite=Lax${isHttps ? "; Secure" : ""}`;
}

export function readSavedThemeClient(): ThemeMode {
  if (typeof window === "undefined") return DEFAULT_THEME;
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (stored && (THEME_MODES as readonly string[]).includes(stored)) {
      return stored as ThemeMode;
    }
  } catch {
    /* ignore storage errors */
  }
  const fromCookie = typeof document !== "undefined" ? parseThemeCookie(document.cookie) : null;
  return fromCookie ?? DEFAULT_THEME;
}

export const THEME_INIT_SCRIPT = `(function(){try{var k=${JSON.stringify(THEME_STORAGE_KEY)},c=${JSON.stringify(THEME_COOKIE_NAME)},m=${JSON.stringify(THEME_MODES)},t=${JSON.stringify({
  light: THEME_META.light.themeColor,
  dark: THEME_META.dark.themeColor,
  "eye-care": THEME_META["eye-care"].themeColor,
})},v=null;try{v=localStorage.getItem(k)}catch(e){}if(m.indexOf(v)===-1){var p=("; "+document.cookie).split("; "+c+"=");if(p.length===2)v=decodeURIComponent(p.pop().split(";").shift()||"")}if(m.indexOf(v)===-1)v=${JSON.stringify(DEFAULT_THEME)};var r=document.documentElement;r.dataset.theme=v;r.style.colorScheme=v==="dark"?"dark":"light";var meta=document.querySelector('meta[name="theme-color"]');if(meta&&t[v])meta.setAttribute("content",t[v]);}catch(e){}})();`;
