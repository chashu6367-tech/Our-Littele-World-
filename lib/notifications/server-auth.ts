import "server-only";
import { cookies } from "next/headers";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient, getSessionUser } from "@/lib/supabase/server";
import { LOCK_COOKIE_NAME, verifyLockCookieToken } from "@/lib/app-lock/cookie-edge";
import {
  dismissNotification,
  fetchNotifications,
  getNotificationHistory,
  getUnreadNotificationCount,
  markAllNotificationsRead,
  markNotificationRead,
  resolveAccessibleNotificationTarget,
} from "@/lib/data/notifications";
import type {
  NotificationContext,
  NotificationListOptions,
  NotificationMutationResult,
  NotificationsPageResult,
} from "@/types/notifications";

export type NotificationAuthResult =
  | {
      ok: true;
      supabase: SupabaseClient;
      ctx: NotificationContext;
    }
  | {
      ok: false;
      reason: "unauthorized" | "forbidden" | "locked";
    };

/**
 * Shared server-side authorization gate for notifications (never uses service_role):
 * 1. Verified authenticated Supabase session user.
 * 2. Active couple_worlds membership via RLS.
 * 3. App Lock check via signed HTTP-only cookie, failing closed when locked or unreadable.
 */
export async function requireUnlockedNotificationWorld(): Promise<NotificationAuthResult> {
  const [supabase, user] = await Promise.all([createClient(), getSessionUser()]);
  if (!user) {
    return { ok: false, reason: "unauthorized" };
  }

  const [{ data: world, error: worldErr }, { data: lockRow, error: lockErr }] = await Promise.all([
    supabase
      .from("couple_worlds")
      .select("id")
      .limit(1)
      .maybeSingle<{ id: string }>(),
    supabase
      .from("app_locks")
      .select("enabled")
      .eq("user_id", user.id)
      .maybeSingle<{ enabled: boolean }>(),
  ]);

  if (worldErr || !world) {
    return { ok: false, reason: "forbidden" };
  }
  if (lockErr) {
    return { ok: false, reason: "locked" };
  }
  if (lockRow?.enabled) {
    const token = (await cookies()).get(LOCK_COOKIE_NAME)?.value;
    const unlocked = await verifyLockCookieToken(token, user.id);
    if (!unlocked) {
      return { ok: false, reason: "locked" };
    }
  }

  return {
    ok: true,
    supabase,
    ctx: { userId: user.id, worldId: world.id },
  };
}

export async function loadAuthenticatedNotifications(
  options: NotificationListOptions = {},
): Promise<
  | { ok: true; data: NotificationsPageResult }
  | { ok: false; reason: "unauthorized" | "forbidden" | "locked" }
> {
  const auth = await requireUnlockedNotificationWorld();
  if (!auth.ok) return auth;
  const data = await fetchNotifications(auth.supabase, auth.ctx, options);
  return { ok: true, data };
}

export async function loadAuthenticatedNotificationHistory(
  options: Omit<NotificationListOptions, "includeDismissed"> = {},
): Promise<
  | { ok: true; data: NotificationsPageResult }
  | { ok: false; reason: "unauthorized" | "forbidden" | "locked" }
> {
  const auth = await requireUnlockedNotificationWorld();
  if (!auth.ok) return auth;
  const data = await getNotificationHistory(auth.supabase, auth.ctx, options);
  return { ok: true, data };
}

export async function loadAuthenticatedUnreadNotificationCount(): Promise<
  | { ok: true; count: number }
  | { ok: false; reason: "unauthorized" | "forbidden" | "locked" }
> {
  const auth = await requireUnlockedNotificationWorld();
  if (!auth.ok) return auth;
  const count = await getUnreadNotificationCount(auth.supabase, auth.ctx);
  return { ok: true, count };
}

export async function markAuthenticatedNotificationRead(
  notificationId: string,
): Promise<NotificationMutationResult> {
  const auth = await requireUnlockedNotificationWorld();
  if (!auth.ok) {
    return {
      ok: false,
      reason: auth.reason,
      message: "You must be signed in and unlocked to update notifications.",
    };
  }
  return markNotificationRead(auth.supabase, auth.ctx, notificationId);
}

export async function markAllAuthenticatedNotificationsRead(): Promise<NotificationMutationResult> {
  const auth = await requireUnlockedNotificationWorld();
  if (!auth.ok) {
    return {
      ok: false,
      reason: auth.reason,
      message: "You must be signed in and unlocked to update notifications.",
    };
  }
  return markAllNotificationsRead(auth.supabase, auth.ctx);
}

export async function dismissAuthenticatedNotification(
  notificationId: string,
): Promise<NotificationMutationResult> {
  const auth = await requireUnlockedNotificationWorld();
  if (!auth.ok) {
    return {
      ok: false,
      reason: auth.reason,
      message: "You must be signed in and unlocked to dismiss notifications.",
    };
  }
  return dismissNotification(auth.supabase, auth.ctx, notificationId);
}

export async function resolveAuthenticatedNotificationTarget(
  notificationId: string,
): Promise<string | null> {
  const auth = await requireUnlockedNotificationWorld();
  if (!auth.ok) return null;
  return resolveAccessibleNotificationTarget(auth.supabase, auth.ctx, notificationId);
}
