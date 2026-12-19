import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  NotificationAction,
  NotificationContext,
  NotificationCursor,
  NotificationItem,
  NotificationKind,
  NotificationListOptions,
  NotificationMutationResult,
  NotificationReferenceType,
  NotificationRow,
  NotificationsPageResult,
} from "@/types/notifications";

export const DEFAULT_NOTIFICATIONS_LIMIT = 25;
export const MAX_NOTIFICATIONS_LIMIT = 50;

export const NOTIFICATION_SELECT_COLS =
  "id, world_id, recipient_id, actor_id, type, action, title, body, reference_type, reference_id, target_path, visible_at, read_at, dismissed_at, created_at";

export const NOTIFICATION_KINDS = [
  "new_content",
  "comment",
  "reaction",
  "surprise_unlocked",
  "milestone_reminder",
] as const satisfies readonly NotificationKind[];

export const NOTIFICATION_ACTIONS = [
  "created",
  "shared",
  "achieved",
  "visited",
  "unlocked",
  "opened",
  "birthday_reveal",
  "milestone_reminder",
] as const satisfies readonly NotificationAction[];

export const NOTIFICATION_REFERENCE_TYPES = [
  "memory",
  "letter",
  "handwritten_letter",
  "surprise",
  "milestone",
  "dream",
  "place",
  "journal_entry",
  "song",
] as const satisfies readonly NotificationReferenceType[];

const NOTIFICATION_KIND_SET = new Set<string>(NOTIFICATION_KINDS);
const NOTIFICATION_ACTION_SET = new Set<string>(NOTIFICATION_ACTIONS);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;

// Mirrors public.notifications_check_target_path exactly (strict internal /world/... paths only).
const SAFE_TARGET_PATH_RE =
  /^\/world\/(letters(\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\/handwritten)|memories\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|dreams|places\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|surprises|story\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|birthday)$/;

type PartnerLabelRow = {
  user_id: string;
  canonical_label: string;
};

type ExistingStateRow = {
  id: string;
  read_at: string | null;
  dismissed_at: string | null;
};

const istDateTimeFormatter = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

export function isValidNotificationUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

export function isSupportedNotificationKind(value: unknown): value is NotificationKind {
  return typeof value === "string" && NOTIFICATION_KIND_SET.has(value);
}

export function isSupportedNotificationAction(value: unknown): value is NotificationAction {
  return typeof value === "string" && NOTIFICATION_ACTION_SET.has(value);
}

export function clampNotificationsLimit(limit?: number): number {
  if (typeof limit !== "number" || !Number.isFinite(limit)) {
    return DEFAULT_NOTIFICATIONS_LIMIT;
  }
  const rounded = Math.trunc(limit);
  if (rounded < 1) return 1;
  if (rounded > MAX_NOTIFICATIONS_LIMIT) return MAX_NOTIFICATIONS_LIMIT;
  return rounded;
}

/**
 * Formats an ISO timestamp consistently in Asia/Kolkata (matching lib/calendar/dates.ts).
 * Example: "19 Dec 2026, 12:00 AM IST".
 */
export function formatNotificationTimestamp(iso: string | null | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const parts = istDateTimeFormatter.formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";
  const day = get("day");
  const month = get("month");
  const year = get("year");
  const hour = get("hour");
  const minute = get("minute");
  const dayPeriod = get("dayPeriod").toUpperCase();
  if (!day || !month || !year || !hour || !minute) return "";
  return `${day} ${month} ${year}, ${hour}:${minute}${dayPeriod ? ` ${dayPeriod}` : ""} IST`;
}

/**
 * Resolves canonical partner attribution from world_partner_identities.
 * Never trusts editable profiles.display_name values.
 */
export function resolveNotificationActorLabel(
  actorId: string | null | undefined,
  partnerLabels: Readonly<Record<string, string>>,
): string {
  if (!actorId) return "System";
  const mapped = partnerLabels[actorId];
  if (typeof mapped === "string" && mapped.trim().length > 0) {
    return mapped.trim();
  }
  return "Partner";
}

/**
 * Validates target_path against both SAFE_TARGET_PATH_RE and the exact
 * (reference_type, reference_id) mapping enforced by notifications_destination_matches_ref.
 * Returns null for external URLs, malformed IDs, mismatched pairs, or unsupported paths.
 */
export function resolveSafeNotificationTargetPath(
  targetPath: string | null | undefined,
  referenceType: string | null | undefined,
  referenceId: string | null | undefined,
): string | null {
  if (typeof targetPath !== "string" || !SAFE_TARGET_PATH_RE.test(targetPath)) {
    return null;
  }

  const refType = referenceType ?? null;
  const refId = referenceId ?? null;

  if ((refType === null) !== (refId === null)) {
    return null;
  }

  if (refType === null) {
    return targetPath === "/world/birthday" ? targetPath : null;
  }

  if (!isValidNotificationUuid(refId)) {
    return null;
  }

  switch (refType) {
    case "letter":
      return targetPath === `/world/letters/${refId}` ? targetPath : null;
    case "handwritten_letter":
      return targetPath === "/world/letters/handwritten" ? targetPath : null;
    case "memory":
      return targetPath === `/world/memories/${refId}` ? targetPath : null;
    case "dream":
      return targetPath === "/world/dreams" ? targetPath : null;
    case "place":
      return targetPath === `/world/places/${refId}` ? targetPath : null;
    case "surprise":
      return targetPath === "/world/surprises" ? targetPath : null;
    case "milestone":
      return targetPath === `/world/story/${refId}` ? targetPath : null;
    default:
      return null;
  }
}

/**
 * Validates and builds a strict PostgREST keyset cursor filter for (created_at DESC, id DESC).
 * Rejects malformed timestamps or UUIDs so untrusted cursors cannot inject filter syntax.
 */
export function buildNotificationCursorFilter(
  cursor: NotificationCursor | null | undefined,
): string | null {
  if (!cursor) return null;
  if (!isValidNotificationUuid(cursor.id)) return null;
  if (typeof cursor.createdAt !== "string") return null;
  const trimmed = cursor.createdAt.trim();
  if (!ISO_TIMESTAMP_RE.test(trimmed)) return null;
  const ms = Date.parse(trimmed);
  if (Number.isNaN(ms)) return null;
  return `created_at.lt.${trimmed},and(created_at.eq.${trimmed},id.lt.${cursor.id})`;
}

export function mapNotificationRow(
  row: NotificationRow,
  partnerLabels: Readonly<Record<string, string>>,
): NotificationItem {
  const safePath = resolveSafeNotificationTargetPath(
    row.target_path,
    row.reference_type,
    row.reference_id,
  );
  return {
    id: row.id,
    worldId: row.world_id,
    recipientId: row.recipient_id,
    actorId: row.actor_id,
    actorLabel: resolveNotificationActorLabel(row.actor_id, partnerLabels),
    type: row.type,
    action: row.action,
    title: row.title,
    body: row.body,
    referenceType: row.reference_type,
    referenceId: row.reference_id,
    targetPath: safePath,
    isTargetAccessible: safePath !== null,
    visibleAt: row.visible_at,
    readAt: row.read_at,
    isRead: row.read_at !== null,
    dismissedAt: row.dismissed_at,
    createdAt: row.created_at,
    formattedCreatedAt: formatNotificationTimestamp(row.created_at),
    formattedVisibleAt: formatNotificationTimestamp(row.visible_at),
  };
}

function assertValidContext(ctx: NotificationContext): boolean {
  return isValidNotificationUuid(ctx.userId) && isValidNotificationUuid(ctx.worldId);
}

function resolveNowIso(nowMs?: number): { ms: number; iso: string } {
  const ms = typeof nowMs === "number" && Number.isFinite(nowMs) ? nowMs : Date.now();
  return { ms, iso: new Date(ms).toISOString() };
}

async function fetchPartnerLabels(
  supabase: SupabaseClient,
  worldId: string,
  actorIds: readonly string[],
): Promise<Record<string, string>> {
  const uniqueIds = Array.from(new Set(actorIds.filter(isValidNotificationUuid)));
  if (uniqueIds.length === 0) return {};

  const labels: Record<string, string> = {};
  try {
    const { data, error } = await supabase.rpc("get_world_partner_labels", {
      p_world_id: worldId,
      p_user_ids: uniqueIds,
    });
    if (!error && Array.isArray(data)) {
      for (const row of data as PartnerLabelRow[]) {
        if (row.user_id && typeof row.canonical_label === "string" && row.canonical_label.trim()) {
          labels[row.user_id] = row.canonical_label.trim();
        }
      }
    }
  } catch {
    // Fail safely to neutral "Partner" label rather than falling back to untrusted profiles.display_name.
  }
  return labels;
}

/**
 * Fetches visible notifications for the authenticated recipient using the session-bound client (RLS enforced).
 * Excludes dismissed notifications unless includeDismissed is true. Never uses service_role.
 */
export async function fetchNotifications(
  supabase: SupabaseClient,
  ctx: NotificationContext,
  options: NotificationListOptions = {},
): Promise<NotificationsPageResult> {
  if (!assertValidContext(ctx)) {
    throw new Error("Invalid notification context");
  }

  const limit = clampNotificationsLimit(options.limit);
  const { ms: nowMs, iso: nowIso } = resolveNowIso(options.nowMs);
  const cursorFilter = options.cursor ? buildNotificationCursorFilter(options.cursor) : null;
  if (options.cursor && !cursorFilter) {
    throw new Error("Invalid notification cursor");
  }

  let query = supabase
    .from("notifications")
    .select(NOTIFICATION_SELECT_COLS)
    .eq("recipient_id", ctx.userId)
    .eq("world_id", ctx.worldId)
    .lte("visible_at", nowIso);

  if (!options.includeDismissed) {
    query = query.is("dismissed_at", null);
  }
  if (options.unreadOnly) {
    query = query.is("read_at", null);
  }
  if (cursorFilter) {
    query = query.or(cursorFilter);
  }

  const { data, error } = await query
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(limit + 1)
    .returns<NotificationRow[]>();

  if (error) {
    throw new Error("Notifications could not be loaded");
  }

  // Defense-in-depth filtering alongside RLS.
  const eligible = (data ?? []).filter((row) => {
    if (row.recipient_id !== ctx.userId || row.world_id !== ctx.worldId) return false;
    const visMs = Date.parse(row.visible_at);
    if (Number.isNaN(visMs) || visMs > nowMs) return false;
    if (!options.includeDismissed && row.dismissed_at !== null) return false;
    if (options.unreadOnly && row.read_at !== null) return false;
    return true;
  });

  const hasMore = eligible.length > limit;
  const pageRows = hasMore ? eligible.slice(0, limit) : eligible;

  const actorIds = pageRows
    .map((r) => r.actor_id)
    .filter((id): id is string => id !== null);
  const partnerLabels = await fetchPartnerLabels(supabase, ctx.worldId, actorIds);

  const items = pageRows.map((row) => mapNotificationRow(row, partnerLabels));
  const last = pageRows[pageRows.length - 1];
  const nextCursor: NotificationCursor | null =
    hasMore && last ? { createdAt: last.created_at, id: last.id } : null;

  return { items, nextCursor, hasMore };
}

/**
 * Convenience wrapper returning paginated notification history including dismissed notifications.
 */
export async function getNotificationHistory(
  supabase: SupabaseClient,
  ctx: NotificationContext,
  options: Omit<NotificationListOptions, "includeDismissed"> = {},
): Promise<NotificationsPageResult> {
  return fetchNotifications(supabase, ctx, { ...options, includeDismissed: true });
}

/**
 * Returns the exact count of visible, unread, non-dismissed notifications for the authenticated recipient.
 */
export async function getUnreadNotificationCount(
  supabase: SupabaseClient,
  ctx: NotificationContext,
  options: { nowMs?: number } = {},
): Promise<number> {
  if (!assertValidContext(ctx)) {
    throw new Error("Invalid notification context");
  }

  const { iso: nowIso } = resolveNowIso(options.nowMs);
  const { count, error } = await supabase
    .from("notifications")
    .select("id", { count: "exact", head: true })
    .eq("recipient_id", ctx.userId)
    .eq("world_id", ctx.worldId)
    .lte("visible_at", nowIso)
    .is("read_at", null)
    .is("dismissed_at", null);

  if (error) {
    throw new Error("Unread notification count could not be loaded");
  }
  return count ?? 0;
}

/**
 * Marks a single visible, unread, non-dismissed notification as read for the authenticated recipient.
 * Never overwrites an existing read_at or dismissed_at timestamp.
 */
export async function markNotificationRead(
  supabase: SupabaseClient,
  ctx: NotificationContext,
  notificationId: string,
  options: { nowMs?: number } = {},
): Promise<NotificationMutationResult> {
  if (!assertValidContext(ctx)) {
    return { ok: false, reason: "unauthorized", message: "Authentication context is invalid." };
  }
  if (!isValidNotificationUuid(notificationId)) {
    return { ok: false, reason: "invalid_id", message: "Invalid notification identifier." };
  }

  const { iso: nowIso } = resolveNowIso(options.nowMs);
  const { data, error } = await supabase
    .from("notifications")
    .update({ read_at: nowIso })
    .eq("id", notificationId)
    .eq("recipient_id", ctx.userId)
    .eq("world_id", ctx.worldId)
    .lte("visible_at", nowIso)
    .is("read_at", null)
    .is("dismissed_at", null)
    .select("id, read_at")
    .returns<Array<{ id: string; read_at: string | null }>>();

  if (error) {
    return { ok: false, reason: "error", message: "Could not mark notification as read." };
  }

  if (data && data.length > 0) {
    return {
      ok: true,
      updatedCount: data.length,
      readAt: data[0].read_at ?? nowIso,
    };
  }

  // Distinguish already-read/dismissed (preserving existing timestamps) from missing/inaccessible.
  const { data: existing, error: checkErr } = await supabase
    .from("notifications")
    .select("id, read_at, dismissed_at")
    .eq("id", notificationId)
    .eq("recipient_id", ctx.userId)
    .eq("world_id", ctx.worldId)
    .lte("visible_at", nowIso)
    .maybeSingle<ExistingStateRow>();

  if (checkErr) {
    return { ok: false, reason: "error", message: "Could not verify notification state." };
  }
  if (existing && (existing.read_at !== null || existing.dismissed_at !== null)) {
    return {
      ok: false,
      reason: "already_processed",
      message: "Notification was already read or dismissed.",
    };
  }
  return { ok: false, reason: "not_found", message: "Notification is unavailable." };
}

/**
 * Marks all visible, unread, non-dismissed notifications as read for the authenticated recipient.
 * Strictly filters read_at IS NULL and dismissed_at IS NULL so existing timestamps are never altered.
 */
export async function markAllNotificationsRead(
  supabase: SupabaseClient,
  ctx: NotificationContext,
  options: { nowMs?: number } = {},
): Promise<NotificationMutationResult> {
  if (!assertValidContext(ctx)) {
    return { ok: false, reason: "unauthorized", message: "Authentication context is invalid." };
  }

  const { iso: nowIso } = resolveNowIso(options.nowMs);
  const { data, error } = await supabase
    .from("notifications")
    .update({ read_at: nowIso })
    .eq("recipient_id", ctx.userId)
    .eq("world_id", ctx.worldId)
    .lte("visible_at", nowIso)
    .is("read_at", null)
    .is("dismissed_at", null)
    .select("id, read_at")
    .returns<Array<{ id: string; read_at: string | null }>>();

  if (error) {
    return { ok: false, reason: "error", message: "Could not mark notifications as read." };
  }

  const rows = data ?? [];
  return {
    ok: true,
    updatedCount: rows.length,
    readAt: rows[0]?.read_at ?? undefined,
  };
}

/**
 * Soft-dismisses a single visible notification for the authenticated recipient (never DELETE).
 * Preserves any existing read_at timestamp and never overwrites an existing dismissed_at timestamp.
 */
export async function dismissNotification(
  supabase: SupabaseClient,
  ctx: NotificationContext,
  notificationId: string,
  options: { nowMs?: number } = {},
): Promise<NotificationMutationResult> {
  if (!assertValidContext(ctx)) {
    return { ok: false, reason: "unauthorized", message: "Authentication context is invalid." };
  }
  if (!isValidNotificationUuid(notificationId)) {
    return { ok: false, reason: "invalid_id", message: "Invalid notification identifier." };
  }

  const { iso: nowIso } = resolveNowIso(options.nowMs);
  const { data, error } = await supabase
    .from("notifications")
    .update({ dismissed_at: nowIso })
    .eq("id", notificationId)
    .eq("recipient_id", ctx.userId)
    .eq("world_id", ctx.worldId)
    .lte("visible_at", nowIso)
    .is("dismissed_at", null)
    .select("id, dismissed_at")
    .returns<Array<{ id: string; dismissed_at: string | null }>>();

  if (error) {
    return { ok: false, reason: "error", message: "Could not dismiss notification." };
  }

  if (data && data.length > 0) {
    return {
      ok: true,
      updatedCount: data.length,
      dismissedAt: data[0].dismissed_at ?? nowIso,
    };
  }

  const { data: existing, error: checkErr } = await supabase
    .from("notifications")
    .select("id, read_at, dismissed_at")
    .eq("id", notificationId)
    .eq("recipient_id", ctx.userId)
    .eq("world_id", ctx.worldId)
    .lte("visible_at", nowIso)
    .maybeSingle<ExistingStateRow>();

  if (checkErr) {
    return { ok: false, reason: "error", message: "Could not verify notification state." };
  }
  if (existing && existing.dismissed_at !== null) {
    return {
      ok: false,
      reason: "already_processed",
      message: "Notification was already dismissed.",
    };
  }
  return { ok: false, reason: "not_found", message: "Notification is unavailable." };
}

/**
 * Re-checks whether a notification and its destination route are currently visible and valid
 * under caller RLS (protects navigation against deleted, private, expired, or tampered targets).
 */
export async function resolveAccessibleNotificationTarget(
  supabase: SupabaseClient,
  ctx: NotificationContext,
  notificationId: string,
  options: { nowMs?: number } = {},
): Promise<string | null> {
  if (!assertValidContext(ctx) || !isValidNotificationUuid(notificationId)) {
    return null;
  }

  const { ms: nowMs, iso: nowIso } = resolveNowIso(options.nowMs);
  const { data, error } = await supabase
    .from("notifications")
    .select("recipient_id, world_id, visible_at, reference_type, reference_id, target_path")
    .eq("id", notificationId)
    .eq("recipient_id", ctx.userId)
    .eq("world_id", ctx.worldId)
    .lte("visible_at", nowIso)
    .maybeSingle<{
      recipient_id: string;
      world_id: string;
      visible_at: string;
      reference_type: string | null;
      reference_id: string | null;
      target_path: string | null;
    }>();

  if (error || !data) return null;
  if (data.recipient_id !== ctx.userId || data.world_id !== ctx.worldId) return null;
  const visMs = Date.parse(data.visible_at);
  if (Number.isNaN(visMs) || visMs > nowMs) return null;

  return resolveSafeNotificationTargetPath(
    data.target_path,
    data.reference_type,
    data.reference_id,
  );
}
