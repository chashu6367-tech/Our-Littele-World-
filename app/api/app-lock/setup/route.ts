import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  LOCK_COOKIE_NAME,
  createLockCookieToken,
  effectiveCookieTtlSeconds,
  isValidAutoLockSeconds,
  lockCookieOptions,
} from "@/lib/app-lock/cookie-edge";
import { hashAppLockSecret, validateAppLockSecret, verifyAppLockSecret } from "@/lib/app-lock/crypto-node";
import { noStoreJson, verifySameOrigin } from "@/lib/app-lock/server";

export const runtime = "nodejs";

export async function POST(request: Request) {
  if (!verifySameOrigin(request)) return noStoreJson({ error: "Invalid request origin." }, 403);

  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return noStoreJson({ error: "Authentication required." }, 401);

    const body = (await request.json().catch(() => null)) as {
      secretKind?: unknown;
      secret?: unknown;
      currentSecret?: unknown;
      autoLockSeconds?: unknown;
    } | null;

    const checked = validateAppLockSecret(body?.secretKind, body?.secret);
    if (!checked.ok) return noStoreJson({ error: checked.error }, 400);

    const admin = createAdminClient();
    const { data: existing, error: fetchErr } = await admin
      .from("app_locks")
      .select("enabled, secret_hash, secret_salt, auto_lock_seconds, locked_until")
      .eq("user_id", user.id)
      .maybeSingle();
    if (fetchErr) return noStoreJson({ error: "Unable to read existing lock configuration." }, 500);

    if (existing?.enabled) {
      if (existing.locked_until && new Date(existing.locked_until).getTime() > Date.now()) {
        return noStoreJson({ error: "Too many incorrect attempts. Please wait before changing your lock.", lockedUntil: existing.locked_until }, 429);
      }
      const current = typeof body?.currentSecret === "string" ? body.currentSecret : "";
      if (!current) return noStoreJson({ error: "Enter your current PIN or password first." }, 400);
      if (!verifyAppLockSecret(current, existing.secret_hash, existing.secret_salt)) {
        const { data: failRows } = await admin.rpc("record_app_lock_failure", { p_user_id: user.id });
        const failure = Array.isArray(failRows) ? failRows[0] : failRows;
        return noStoreJson({ error: "Current PIN or password is incorrect.", lockedUntil: failure?.locked_until ?? null }, 401);
      }
    }

    const autoLockSeconds =
      body?.autoLockSeconds !== undefined
        ? isValidAutoLockSeconds(body.autoLockSeconds)
          ? body.autoLockSeconds
          : null
        : (existing?.auto_lock_seconds ?? 60);
    if (autoLockSeconds === null) return noStoreJson({ error: "Invalid auto-lock duration." }, 400);

    const { hash, salt } = hashAppLockSecret(checked.secret);
    const { error: upsertErr } = await admin
      .from("app_locks")
      .upsert(
        {
          user_id: user.id,
          enabled: true,
          secret_kind: checked.kind,
          secret_hash: hash,
          secret_salt: salt,
          auto_lock_seconds: autoLockSeconds,
          failed_attempts: 0,
          locked_until: null,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id" },
      );
    if (upsertErr) return noStoreJson({ error: "Could not save lock configuration." }, 500);

    const token = await createLockCookieToken(user.id, effectiveCookieTtlSeconds(autoLockSeconds));
    const res = noStoreJson({ ok: true, enabled: true, secretKind: checked.kind, autoLockSeconds });
    res.cookies.set(LOCK_COOKIE_NAME, token, lockCookieOptions(false));
    return res;
  } catch {
    return noStoreJson({ error: "Unable to configure app lock." }, 500);
  }
}
