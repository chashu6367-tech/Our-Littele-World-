import { createClient } from "@/lib/supabase/server";
import { LOCK_COOKIE_NAME, lockCookieOptions } from "@/lib/app-lock/cookie-edge";
import { noStoreJson, verifySameOrigin } from "@/lib/app-lock/server";

export const runtime = "nodejs";

export async function POST(request: Request) {
  if (!verifySameOrigin(request)) return noStoreJson({ error: "Invalid request origin." }, 403);

  let authenticated = false;
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    authenticated = !!user;
  } catch {
    authenticated = false;
  }

  // Always clear olw_lock_ok on same-origin lock/logout/pagehide requests,
  // even if the Supabase session already expired.
  const res = authenticated
    ? noStoreJson({ ok: true, locked: true })
    : noStoreJson({ error: "Authentication required.", locked: true }, 401);
  res.cookies.set(LOCK_COOKIE_NAME, "", lockCookieOptions(true));
  return res;
}
