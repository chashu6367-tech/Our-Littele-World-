import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { LOCK_COOKIE_NAME, verifyLockCookieToken } from "@/lib/app-lock/cookie-edge";
import { noStoreJson } from "@/lib/app-lock/server";

export const runtime = "nodejs";

export async function GET() {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return noStoreJson({ error: "Authentication required." }, 401);

    const { data: row, error } = await supabase
      .from("app_locks")
      .select("enabled, secret_kind, auto_lock_seconds, failed_attempts, locked_until")
      .eq("user_id", user.id)
      .maybeSingle();
    if (error) return noStoreJson({ error: "Could not load lock settings." }, 500);

    const enabled = !!row?.enabled;
    const token = (await cookies()).get(LOCK_COOKIE_NAME)?.value;
    const unlocked = enabled ? await verifyLockCookieToken(token, user.id) : true;

    return noStoreJson({
      configured: !!row,
      enabled,
      secretKind: row?.secret_kind ?? null,
      autoLockSeconds: row?.auto_lock_seconds ?? 60,
      locked: enabled && !unlocked,
      failedAttempts: row?.failed_attempts ?? 0,
      lockedUntil: row?.locked_until ?? null,
    });
  } catch {
    return noStoreJson({ error: "Lock status is unavailable." }, 500);
  }
}
