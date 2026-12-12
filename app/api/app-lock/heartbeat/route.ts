import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import {
  LOCK_COOKIE_NAME,
  createLockCookieToken,
  effectiveCookieTtlSeconds,
  lockCookieOptions,
  verifyLockCookieToken,
} from "@/lib/app-lock/cookie-edge";
import { noStoreJson, verifySameOrigin } from "@/lib/app-lock/server";

export const runtime = "nodejs";

export async function POST(request: Request) {
  if (!verifySameOrigin(request)) return noStoreJson({ error: "Invalid request origin." }, 403);

  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return noStoreJson({ error: "Authentication required." }, 401);

    const { data: row, error } = await supabase
      .from("app_locks")
      .select("enabled, auto_lock_seconds")
      .eq("user_id", user.id)
      .maybeSingle();
    if (error) return noStoreJson({ error: "Unable to check lock state." }, 500);
    if (!row?.enabled) return noStoreJson({ ok: true, enabled: false });

    const currentToken = (await cookies()).get(LOCK_COOKIE_NAME)?.value;
    const stillUnlocked = await verifyLockCookieToken(currentToken, user.id);
    if (!stillUnlocked) {
      const res = noStoreJson({ error: "Session is locked.", locked: true }, 401);
      res.cookies.set(LOCK_COOKIE_NAME, "", lockCookieOptions(true));
      return res;
    }

    const refreshed = await createLockCookieToken(user.id, effectiveCookieTtlSeconds(row.auto_lock_seconds));
    const res = noStoreJson({ ok: true, locked: false });
    res.cookies.set(LOCK_COOKIE_NAME, refreshed, lockCookieOptions(false));
    return res;
  } catch {
    return noStoreJson({ error: "Lock renewal unavailable." }, 500);
  }
}
