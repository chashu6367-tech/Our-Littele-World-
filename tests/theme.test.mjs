import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_THEME,
  THEME_COOKIE_NAME,
  THEME_INIT_SCRIPT,
  THEME_META,
  THEME_MODES,
  THEME_STORAGE_KEY,
  buildThemeCookieString,
  nextThemeMode,
  normalizeThemeMode,
  parseThemeCookie,
} from "../lib/theme.ts";

test("nextThemeMode cycles Light -> Dark -> Eye Care -> Light", () => {
  assert.equal(nextThemeMode("light"), "dark");
  assert.equal(nextThemeMode("dark"), "eye-care");
  assert.equal(nextThemeMode("eye-care"), "light");
});

test("normalizeThemeMode accepts supported modes and falls back to light", () => {
  assert.equal(normalizeThemeMode("light"), "light");
  assert.equal(normalizeThemeMode("dark"), "dark");
  assert.equal(normalizeThemeMode("eye-care"), "eye-care");
  assert.equal(normalizeThemeMode("midnight"), DEFAULT_THEME);
  assert.equal(normalizeThemeMode(""), DEFAULT_THEME);
  assert.equal(normalizeThemeMode(null), DEFAULT_THEME);
  assert.equal(normalizeThemeMode(undefined), DEFAULT_THEME);
  assert.equal(normalizeThemeMode(123), DEFAULT_THEME);
});

test("parseThemeCookie parses valid olw_theme cookies and rejects invalid ones", () => {
  assert.equal(parseThemeCookie(`foo=bar; ${THEME_COOKIE_NAME}=dark; baz=1`), "dark");
  assert.equal(parseThemeCookie(`${THEME_COOKIE_NAME}=eye-care`), "eye-care");
  assert.equal(parseThemeCookie(`${THEME_COOKIE_NAME}=light`), "light");
  assert.equal(parseThemeCookie(`${THEME_COOKIE_NAME}=invalid`), null);
  assert.equal(parseThemeCookie("other=dark"), null);
  assert.equal(parseThemeCookie(""), null);
  assert.equal(parseThemeCookie(null), null);
});

test("buildThemeCookieString formats persistent SameSite=Lax cookie", () => {
  assert.equal(
    buildThemeCookieString("dark", false),
    `${THEME_COOKIE_NAME}=dark; Path=/; Max-Age=31536000; SameSite=Lax`,
  );
  assert.equal(
    buildThemeCookieString("eye-care", true),
    `${THEME_COOKIE_NAME}=eye-care; Path=/; Max-Age=31536000; SameSite=Lax; Secure`,
  );
});

test("THEME_INIT_SCRIPT stays aligned with constants and modes", () => {
  assert.ok(THEME_INIT_SCRIPT.includes(THEME_STORAGE_KEY));
  assert.ok(THEME_INIT_SCRIPT.includes(THEME_COOKIE_NAME));
  for (const mode of THEME_MODES) {
    assert.ok(THEME_INIT_SCRIPT.includes(mode));
    assert.ok(THEME_INIT_SCRIPT.includes(THEME_META[mode].themeColor));
  }
});
