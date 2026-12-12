import assert from "node:assert/strict";
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import test from "node:test";
import {
  IMMEDIATE_FALLBACK_TTL_SECONDS,
  createLockCookieToken,
  effectiveCookieTtlSeconds,
  isValidAutoLockSeconds,
  verifyLockCookieToken,
} from "../lib/app-lock/cookie-edge.ts";
import {
  hashAppLockSecret,
  validateAppLockSecret,
  verifyAppLockSecret,
} from "../lib/app-lock/crypto-node.ts";
import { verifySameOrigin } from "../lib/app-lock/origin.ts";

const TEST_SECRET = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const USER_A = "11111111-1111-1111-1111-111111111111";
const USER_B = "22222222-2222-2222-2222-222222222222";

test("cookie token signs and verifies for matching user before expiry", async () => {
  const now = 1_700_000_000;
  const token = await createLockCookieToken(USER_A, 60, now, TEST_SECRET);
  assert.equal(await verifyLockCookieToken(token, USER_A, now + 30, TEST_SECRET), true);
});

test("cookie token rejects wrong user ID", async () => {
  const now = 1_700_000_000;
  const token = await createLockCookieToken(USER_A, 60, now, TEST_SECRET);
  assert.equal(await verifyLockCookieToken(token, USER_B, now + 10, TEST_SECRET), false);
});

test("cookie token rejects expired payload", async () => {
  const now = 1_700_000_000;
  const token = await createLockCookieToken(USER_A, 10, now, TEST_SECRET);
  assert.equal(await verifyLockCookieToken(token, USER_A, now + 10, TEST_SECRET), false);
  assert.equal(await verifyLockCookieToken(token, USER_A, now + 11, TEST_SECRET), false);
});

test("cookie token rejects tampered signature or missing secret", async () => {
  const now = 1_700_000_000;
  const token = await createLockCookieToken(USER_A, 60, now, TEST_SECRET);
  const [payload, sig] = token.split(".");
  const tampered = `${payload}.${sig.slice(0, -1)}${sig.endsWith("a") ? "b" : "a"}`;
  assert.equal(await verifyLockCookieToken(tampered, USER_A, now + 1, TEST_SECRET), false);
  assert.equal(await verifyLockCookieToken(token, USER_A, now + 1, "short"), false);
});

test("auto-lock options and immediate 60s fallback TTL", () => {
  assert.equal(effectiveCookieTtlSeconds(0), IMMEDIATE_FALLBACK_TTL_SECONDS);
  assert.equal(effectiveCookieTtlSeconds(10), 10);
  assert.equal(effectiveCookieTtlSeconds(60), 60);
  assert.equal(effectiveCookieTtlSeconds(600), 600);
  assert.equal(isValidAutoLockSeconds(60), true);
  assert.equal(isValidAutoLockSeconds(0), true);
  assert.equal(isValidAutoLockSeconds(45), false);
});

test("scrypt with 16-byte random salt verifies matching secret and rejects wrong secret", () => {
  const salt1 = randomBytes(16).toString("hex");
  const salt2 = randomBytes(16).toString("hex");
  assert.notEqual(salt1, salt2);
  const hash1 = scryptSync("123456", salt1, 64, { N: 16384, r: 8, p: 1 });
  const checkOk = scryptSync("123456", salt1, 64, { N: 16384, r: 8, p: 1 });
  const checkBad = scryptSync("654321", salt1, 64, { N: 16384, r: 8, p: 1 });
  assert.equal(timingSafeEqual(hash1, checkOk), true);
  assert.equal(timingSafeEqual(hash1, checkBad), false);
});

test("validateAppLockSecret validates PIN and password formats", () => {
  assert.deepEqual(validateAppLockSecret("pin", "1234"), { ok: true, kind: "pin", secret: "1234" });
  assert.deepEqual(validateAppLockSecret("pin", "123456789012"), { ok: true, kind: "pin", secret: "123456789012" });
  assert.equal(validateAppLockSecret("pin", "123").ok, false);
  assert.equal(validateAppLockSecret("pin", "12ab").ok, false);
  assert.equal(validateAppLockSecret("pin", "1234567890123").ok, false);

  assert.deepEqual(validateAppLockSecret("password", "secret99"), { ok: true, kind: "password", secret: "secret99" });
  assert.equal(validateAppLockSecret("password", "12345").ok, false);
  assert.equal(validateAppLockSecret("password", "      ").ok, false);
  assert.equal(validateAppLockSecret("password", "a".repeat(129)).ok, false);
  assert.equal(validateAppLockSecret("biometric", "1234").ok, false);
});

test("hashAppLockSecret and verifyAppLockSecret use unique salts and constant-time checks", () => {
  const first = hashAppLockSecret("246810");
  const second = hashAppLockSecret("246810");
  assert.notEqual(first.salt, second.salt);
  assert.notEqual(first.hash, second.hash);
  assert.equal(verifyAppLockSecret("246810", first.hash, first.salt), true);
  assert.equal(verifyAppLockSecret("018642", first.hash, first.salt), false);
  assert.equal(verifyAppLockSecret("246810", "not-hex", first.salt), false);
  assert.equal(verifyAppLockSecret("", first.hash, first.salt), false);
});

test("verifySameOrigin accepts matching Origin/Referer and rejects cross-origin or missing headers", () => {
  const reqSameOrigin = new Request("https://ourlitteleworld.vercel.app/api/app-lock/lock", {
    method: "POST",
    headers: { origin: "https://ourlitteleworld.vercel.app" },
  });
  assert.equal(verifySameOrigin(reqSameOrigin), true);

  const reqSameReferer = new Request("https://ourlitteleworld.vercel.app/api/app-lock/lock", {
    method: "POST",
    headers: { referer: "https://ourlitteleworld.vercel.app/world/settings" },
  });
  assert.equal(verifySameOrigin(reqSameReferer), true);

  const reqCrossOrigin = new Request("https://ourlitteleworld.vercel.app/api/app-lock/lock", {
    method: "POST",
    headers: { origin: "https://evil.example" },
  });
  assert.equal(verifySameOrigin(reqCrossOrigin), false);

  const reqNoHeaders = new Request("https://ourlitteleworld.vercel.app/api/app-lock/lock", {
    method: "POST",
  });
  assert.equal(verifySameOrigin(reqNoHeaders), false);
});
