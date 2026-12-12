export const LOCK_COOKIE_NAME = "olw_lock_ok";
export const AUTO_LOCK_OPTIONS = [0, 10, 30, 60, 300, 600] as const;
export type AutoLockSeconds = (typeof AUTO_LOCK_OPTIONS)[number];
export const IMMEDIATE_FALLBACK_TTL_SECONDS = 60;

export interface LockCookiePayload {
  uid: string;
  iat: number;
  exp: number;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function isValidAutoLockSeconds(v: unknown): v is AutoLockSeconds {
  return typeof v === "number" && Number.isInteger(v) && (AUTO_LOCK_OPTIONS as readonly number[]).includes(v);
}

export function effectiveCookieTtlSeconds(autoLockSeconds: number): number {
  return autoLockSeconds === 0 ? IMMEDIATE_FALLBACK_TTL_SECONDS : autoLockSeconds;
}

export function lockCookieOptions(clear = false) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    path: "/",
    secure: process.env.NODE_ENV === "production",
    ...(clear ? { maxAge: 0 } : {}),
  };
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(str: string): Uint8Array | null {
  try {
    const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((str.length + 3) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

async function importHmacKey(secretOverride?: string): Promise<CryptoKey | null> {
  const secret = secretOverride ?? process.env.APP_LOCK_SECRET;
  if (!secret || secret.length < 32) return null;
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
}

export async function createLockCookieToken(
  userId: string,
  ttlSeconds: number,
  nowSec = Math.floor(Date.now() / 1000),
  secretOverride?: string,
): Promise<string> {
  const key = await importHmacKey(secretOverride);
  if (!key) throw new Error("APP_LOCK_SECRET is missing or too short.");
  const payload: LockCookiePayload = {
    uid: userId,
    iat: nowSec,
    exp: nowSec + Math.max(1, Math.floor(ttlSeconds)),
  };
  const payloadPart = toBase64Url(encoder.encode(JSON.stringify(payload)));
  const sigBuf = await crypto.subtle.sign("HMAC", key, encoder.encode(payloadPart));
  const sigPart = toBase64Url(new Uint8Array(sigBuf));
  return `${payloadPart}.${sigPart}`;
}

export async function verifyLockCookieToken(
  token: string | undefined,
  expectedUserId: string,
  nowSec = Math.floor(Date.now() / 1000),
  secretOverride?: string,
): Promise<boolean> {
  if (!token || !expectedUserId) return false;
  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return false;

  const key = await importHmacKey(secretOverride);
  if (!key) return false;

  const providedSig = fromBase64Url(parts[1]);
  const payloadBytes = fromBase64Url(parts[0]);
  if (!providedSig || !payloadBytes) return false;

  const expectedSigBuf = await crypto.subtle.sign("HMAC", key, encoder.encode(parts[0]));
  if (!constantTimeEqual(providedSig, new Uint8Array(expectedSigBuf))) return false;

  try {
    const parsed = JSON.parse(decoder.decode(payloadBytes)) as Partial<LockCookiePayload>;
    if (parsed.uid !== expectedUserId) return false;
    if (typeof parsed.iat !== "number" || typeof parsed.exp !== "number") return false;
    if (!Number.isFinite(parsed.iat) || !Number.isFinite(parsed.exp)) return false;
    if (parsed.iat > nowSec + 5) return false;
    if (parsed.exp <= nowSec) return false;
    return true;
  } catch {
    return false;
  }
}
