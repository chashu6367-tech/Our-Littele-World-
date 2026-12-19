import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { WorldShell } from "@/components/WorldShell";
import { createClient, getSessionUser } from "@/lib/supabase/server";
import { LOCK_COOKIE_NAME, verifyLockCookieToken } from "@/lib/app-lock/cookie-edge";
import { getWorldContext } from "@/lib/data/world";
import { fetchNotifications, getUnreadNotificationCount } from "@/lib/data/notifications";
import type { NotificationsPageResult } from "@/types/notifications";

const EMPTY_NOTIFICATIONS: NotificationsPageResult = {
  items: [],
  nextCursor: null,
  hasMore: false,
};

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

  let initialNotifications = EMPTY_NOTIFICATIONS;
  let initialUnreadCount = 0;
  let initialNotificationsError = false;
  try {
    const notifCtx = { userId: user.id, worldId: ctx.world.id };
    const [page, unread] = await Promise.all([
      fetchNotifications(supabase, notifCtx),
      getUnreadNotificationCount(supabase, notifCtx),
    ]);
    initialNotifications = page;
    initialUnreadCount = unread;
  } catch {
    initialNotificationsError = true;
  }

  return (
    <WorldShell
      me={ctx.me.displayName}
      meId={ctx.me.id}
      worldId={ctx.world.id}
      partner={ctx.partner?.displayName ?? null}
      worldName={ctx.world.name}
      initialNotifications={initialNotifications}
      initialUnreadCount={initialUnreadCount}
      initialNotificationsError={initialNotificationsError}
    >
      {children}
    </WorldShell>
  );
}
