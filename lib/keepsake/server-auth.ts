import "server-only";
import { cookies } from "next/headers";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { LOCK_COOKIE_NAME, verifyLockCookieToken } from "@/lib/app-lock/cookie-edge";
import { noStoreJson } from "@/lib/app-lock/server";

export type KeepsakeAuthResult =
  | {
      ok: true;
      supabase: SupabaseClient;
      userId: string;
      worldId: string;
    }
  | {
      ok: false;
      response: ReturnType<typeof noStoreJson>;
    };

/**
 * Shared server-side authorization gate for keepsake routes:
 * 1. Authenticated Supabase user (401)
 * 2. Member of the couple_world via RLS (403)
 * 3. App Lock verification via signed HTTP-only cookie, failing closed (423)
 */
export async function requireUnlockedKeepsakeWorld(): Promise<KeepsakeAuthResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { ok: false, response: noStoreJson({ error: "Unauthorized" }, 401) };
  }

  const { data: world, error: worldErr } = await supabase
    .from("couple_worlds")
    .select("id")
    .limit(1)
    .maybeSingle();
  if (worldErr || !world) {
    return { ok: false, response: noStoreJson({ error: "Forbidden" }, 403) };
  }

  const { data: lockRow, error: lockErr } = await supabase
    .from("app_locks")
    .select("enabled")
    .eq("user_id", user.id)
    .maybeSingle();
  if (lockErr) {
    return { ok: false, response: noStoreJson({ error: "Locked" }, 423) };
  }

  if (lockRow?.enabled) {
    const token = (await cookies()).get(LOCK_COOKIE_NAME)?.value;
    const unlocked = await verifyLockCookieToken(token, user.id);
    if (!unlocked) {
      return { ok: false, response: noStoreJson({ error: "Locked" }, 423) };
    }
  }

  return {
    ok: true,
    supabase,
    userId: user.id,
    worldId: world.id,
  };
}
