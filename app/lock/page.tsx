import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { LOCK_COOKIE_NAME, verifyLockCookieToken } from "@/lib/app-lock/cookie-edge";
import { AppLockGate } from "@/features/lock/AppLockGate";

export default async function LockPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: lockRow, error } = await supabase
    .from("app_locks")
    .select("enabled, secret_kind, failed_attempts, locked_until")
    .eq("user_id", user.id)
    .maybeSingle();

  if (!error && !lockRow?.enabled) redirect("/world/home");
  if (!error && lockRow?.enabled) {
    const token = (await cookies()).get(LOCK_COOKIE_NAME)?.value;
    if (await verifyLockCookieToken(token, user.id)) redirect("/world/home");
  }

  return (
    <AppLockGate
      secretKind={lockRow?.secret_kind === "password" ? "password" : "pin"}
      initialLockedUntil={lockRow?.locked_until ?? null}
      loadError={!!error}
    />
  );
}
