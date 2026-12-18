import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { WorldShell } from "@/components/WorldShell";
import { createClient, getSessionUser } from "@/lib/supabase/server";
import { LOCK_COOKIE_NAME, verifyLockCookieToken } from "@/lib/app-lock/cookie-edge";
import { getWorldContext } from "@/lib/data/world";

export default async function WorldLayout({ children }: { children: React.ReactNode }) {
  const [supabase, user] = await Promise.all([createClient(), getSessionUser()]);
  if (!user) redirect("/login");

  const [{ data: lockRow, error: lockErr }, ctx] = await Promise.all([
    supabase
      .from("app_locks")
      .select("enabled")
      .eq("user_id", user.id)
      .maybeSingle(),
    getWorldContext(),
  ]);
  if (lockErr) redirect("/lock");
  if (lockRow?.enabled) {
    const token = (await cookies()).get(LOCK_COOKIE_NAME)?.value;
    if (!(await verifyLockCookieToken(token, user.id))) redirect("/lock");
  }

  return <WorldShell me={ctx.me.displayName} meId={ctx.me.id} worldId={ctx.world.id} partner={ctx.partner?.displayName ?? null} worldName={ctx.world.name}>{children}</WorldShell>;
}
