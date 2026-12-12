import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  LOCK_COOKIE_NAME,
  createLockCookieToken,
  effectiveCookieTtlSeconds,
  isValidAutoLockSeconds,
  lockCookieOptions,
} from "@/lib/app-lock/cookie-edge";
import { hashAppLockSecret, validateAppLockSecret } from "@/lib/app-lock/crypto-node";
import { noStoreJson, verifySameOrigin, verifySupabasePassword } from "@/lib/app-lock/server";

export const runtime = "nodejs";

export async function POST(request: Request) {
  if (!verifySameOrigin(request)) return noStoreJson({ error: "Invalid request origin." }, 403);

  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user || !user.email) return noStoreJson({ error: "Authentication required." }, 401);

    const body = (await request.json().catch(() => null)) as {
      accountPassword?: unknown;
      disable?: unknown;
      secretKind?: unknown;
      secret?: unknown;
      autoLockSeconds?: unknown;
    } | null;

    const accountPassword = typeof body?.accountPassword === "string" ? body.accountPassword : "";
    if (!accountPassword) return noStoreJson({ error: "Enter your account password to reset App Lock." }, 400);

    const passwordOk = await verifySupabasePassword(user.email, accountPassword);
    if (!passwordOk) return noStoreJson({ error: "Incorrect account password." }, 401);

    const admin = createAdminClient();
    const disable = body?.disable === true;

    if (disable) {
      const { error: updErr } = await admin
        .from("app_locks")
        .update({
          enabled: false,
          failed_attempts: 0,
          locked_until: null,
          updated_at: new Date().toISOString(),
        })
        .eq("user_id", user.id);
      if (updErr) return noStoreJson({ error: "Could not reset app lock." }, 500);

      const res = noStoreJson({ ok: true, enabled: false });
      res.cookies.set(LOCK_COOKIE_NAME, "", lockCookieOptions(true));
      return res;
    }

    const checked = validateAppLockSecret(body?.secretKind, body?.secret);
    if (!checked.ok) return noStoreJson({ error: checked.error }, 400);

    const autoLockSeconds =
      body?.autoLockSeconds !== undefined
        ? isValidAutoLockSeconds(body.autoLockSeconds)
          ? body.autoLockSeconds
          : null
        : 60;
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
    if (upsertErr) return noStoreJson({ error: "Could not save new lock secret." }, 500);

    const token = await createLockCookieToken(user.id, effectiveCookieTtlSeconds(autoLockSeconds));
    const res = noStoreJson({ ok: true, enabled: true, secretKind: checked.kind, autoLockSeconds });
    res.cookies.set(LOCK_COOKIE_NAME, token, lockCookieOptions(false));
    return res;
  } catch {
    return noStoreJson({ error: "Unable to reset app lock." }, 500);
  }
}
