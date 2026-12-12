import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  LOCK_COOKIE_NAME,
  createLockCookieToken,
  effectiveCookieTtlSeconds,
  lockCookieOptions,
} from "@/lib/app-lock/cookie-edge";
import { verifyAppLockSecret } from "@/lib/app-lock/crypto-node";
import { noStoreJson, verifySameOrigin } from "@/lib/app-lock/server";

export const runtime = "nodejs";

export async function POST(request: Request) {
  if (!verifySameOrigin(request)) return noStoreJson({ error: "Invalid request origin." }, 403);

  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return noStoreJson({ error: "Authentication required." }, 401);

    const body = (await request.json().catch(() => null)) as { secret?: unknown } | null;
    const secret = typeof body?.secret === "string" ? body.secret : "";
    if (!secret) return noStoreJson({ error: "Enter your PIN or password." }, 400);

    const admin = createAdminClient();
    const { data: row, error } = await admin
      .from("app_locks")
      .select("enabled, secret_hash, secret_salt, auto_lock_seconds, locked_until")
      .eq("user_id", user.id)
      .maybeSingle();

    if (error) return noStoreJson({ error: "Unable to verify lock right now." }, 500);
    if (!row || !row.enabled) return noStoreJson({ ok: true, unlocked: true });

    if (row.locked_until && new Date(row.locked_until).getTime() > Date.now()) {
      const retrySec = Math.max(1, Math.ceil((new Date(row.locked_until).getTime() - Date.now()) / 1000));
      const res = noStoreJson({ error: "Too many incorrect attempts. Please wait before trying again.", lockedUntil: row.locked_until }, 429);
      res.headers.set("Retry-After", String(retrySec));
      return res;
    }

    const valid = verifyAppLockSecret(secret, row.secret_hash, row.secret_salt);
    if (!valid) {
      const { data: failRows, error: rpcErr } = await admin.rpc("record_app_lock_failure", { p_user_id: user.id });
      if (rpcErr) return noStoreJson({ error: "Unable to verify lock right now." }, 500);
      const failure = Array.isArray(failRows) ? failRows[0] : failRows;
      const lockedUntil = failure?.locked_until ?? null;
      const isNowLocked = !!lockedUntil && new Date(lockedUntil).getTime() > Date.now();
      const res = noStoreJson(
        {
          error: isNowLocked ? "Too many incorrect attempts. Please wait before trying again." : "Incorrect PIN or password.",
          failedAttempts: failure?.failed_attempts ?? undefined,
          lockedUntil,
        },
        isNowLocked ? 429 : 401,
      );
      if (isNowLocked && lockedUntil) {
        const retrySec = Math.max(1, Math.ceil((new Date(lockedUntil).getTime() - Date.now()) / 1000));
        res.headers.set("Retry-After", String(retrySec));
      }
      return res;
    }

    const { error: resetErr } = await admin.rpc("reset_app_lock_failures", { p_user_id: user.id });
    if (resetErr) return noStoreJson({ error: "Unable to complete unlock." }, 500);

    const token = await createLockCookieToken(user.id, effectiveCookieTtlSeconds(row.auto_lock_seconds));
    const res = noStoreJson({ ok: true, unlocked: true });
    res.cookies.set(LOCK_COOKIE_NAME, token, lockCookieOptions(false));
    return res;
  } catch {
    return noStoreJson({ error: "Lock verification unavailable." }, 500);
  }
}
