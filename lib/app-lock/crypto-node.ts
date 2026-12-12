import "server-only";
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

export type SecretKind = "pin" | "password";

const SCRYPT_OPTIONS = { N: 16384, r: 8, p: 1 } as const;
const KEY_LEN = 64;

export function validateAppLockSecret(kind: unknown, secret: unknown): { ok: true; kind: SecretKind; secret: string } | { ok: false; error: string } {
  if (kind !== "pin" && kind !== "password") {
    return { ok: false, error: "Choose either a PIN or a password." };
  }
  if (typeof secret !== "string") {
    return { ok: false, error: "Enter a PIN or password." };
  }
  if (kind === "pin") {
    if (!/^\d{4,12}$/.test(secret)) {
      return { ok: false, error: "PIN must be 4 to 12 digits." };
    }
    return { ok: true, kind, secret };
  }
  if (secret.length < 6 || secret.length > 128 || !secret.trim()) {
    return { ok: false, error: "Password must be 6 to 128 characters." };
  }
  return { ok: true, kind, secret };
}

export function hashAppLockSecret(secret: string): { hash: string; salt: string } {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(secret, salt, KEY_LEN, SCRYPT_OPTIONS).toString("hex");
  return { hash, salt };
}

export function verifyAppLockSecret(secret: string, storedHashHex: string, storedSaltHex: string): boolean {
  if (!secret || !storedHashHex || !storedSaltHex) return false;
  try {
    const expected = Buffer.from(storedHashHex, "hex");
    if (expected.length !== KEY_LEN) return false;
    const derived = scryptSync(secret, storedSaltHex, KEY_LEN, SCRYPT_OPTIONS);
    return derived.length === expected.length && timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}
