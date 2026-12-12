import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  LOCK_COOKIE_NAME,
  createLockCookieToken,
  effectiveCookieTtlSeconds,
  isValidAutoLockSeconds,
  lockCookieOptions,
  verifyLockCookieToken,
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

    const body = (await request.json().catch(() => null)) as {
      enabled?: unknown;
      autoLockSeconds?: unknown;
      currentSecret?: unknown;
    } | null;

    const admin = createAdminClient();
    const { data: existing, error: fetchErr } = await admin
      .from("app_locks")
      .select("enabled, secret_kind, secret_hash, secret_salt, auto_lock_seconds, locked_until")
      .eq("user_id", user.id)
      .maybeSingle();
    if (fetchErr) return noStoreJson({ error: "Unable to read lock settings." }, 500);
    if (!existing) return noStoreJson({ error: "Set up a PIN or password first." }, 400);

    const nextEnabled = typeof body?.enabled === "boolean" ? body.enabled : existing.enabled;
    const nextAutoLock =
      body?.autoLockSeconds !== undefined
        ? isValidAutoLockSeconds(body.autoLockSeconds)
          ? body.autoLockSeconds
          : null
        : existing.auto_lock_seconds;
    if (nextAutoLock === null) return noStoreJson({ error: "Invalid auto-lock duration." }, 400);

    const token = (await cookies()).get(LOCK_COOKIE_NAME)?.value;
    const isUnlocked = existing.enabled ? await verifyLockCookieToken(token, user.id) : true;

    if ((existing.enabled && !nextEnabled) || (existing.enabled && !isUnlocked)) {
      if (existing.locked_until && new Date(existing.locked_until).getTime() > Date.now()) {
        return noStoreJson({ error: "Too many incorrect attempts. Please wait before updating lock settings.", lockedUntil: existing.locked_until }, 429);
      }
      const current = typeof body?.currentSecret === "string" ? body.currentSecret : "";
      if (!current) return noStoreJson({ error: "Enter your current PIN or password to confirm." }, 400);
      if (!verifyAppLockSecret(current, existing.secret_hash, existing.secret_salt)) {
        const { data: failRows } = await admin.rpc("record_app_lock_failure", { p_user_id: user.id });
        const failure = Array.isArray(failRows) ? failRows[0] : failRows;
        return noStoreJson({ error: "Current PIN or password is incorrect.", lockedUntil: failure?.locked_until ?? null }, 401);
      }
      await admin.rpc("reset_app_lock_failures", { p_user_id: user.id });
    }

    const { error: updErr } = await admin
      .from("app_locks")
      .update({
        enabled: nextEnabled,
        auto_lock_seconds: nextAutoLock,
        updated_at: new Date().toISOString(),
      })
      .eq("user_id", user.id);
    if (updErr) return noStoreJson({ error: "Could not update lock settings." }, 500);

    const res = noStoreJson({ ok: true, enabled: nextEnabled, secretKind: existing.secret_kind, autoLockSeconds: nextAutoLock });
    if (nextEnabled) {
      const fresh = await createLockCookieToken(user.id, effectiveCookieTtlSeconds(nextAutoLock));
      res.cookies.set(LOCK_COOKIE_NAME, fresh, lockCookieOptions(false));
    } else {
      res.cookies.set(LOCK_COOKIE_NAME, "", lockCookieOptions(true));
    }
    return res;
  } catch {
    return noStoreJson({ error: "Unable to update lock settings." }, 500);
  }
}
