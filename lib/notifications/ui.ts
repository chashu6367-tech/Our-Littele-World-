import type { NotificationItem } from "@/types/notifications";

/**
 * Formats an unread count for compact badge display:
 * hidden (null) at 0 or below, exact digits for 1..99, "99+" above 99.
 */
export function formatUnreadBadgeCount(count: number): string | null {
  if (!Number.isFinite(count)) return null;
  const safe = Math.trunc(count);
  if (safe <= 0) return null;
  if (safe > 99) return "99+";
  return String(safe);
}

export function formatUnreadAriaLabel(count: number): string {
  if (!Number.isFinite(count) || Math.trunc(count) <= 0) {
    return "Notifications";
  }
  const safe = Math.trunc(count);
  if (safe === 1) return "Notifications, 1 unread";
  if (safe > 99) return "Notifications, more than 99 unread";
  return `Notifications, ${safe} unread`;
}

/**
 * Merges paginated notification pages without duplicates and keeps deterministic
 * newest-first order (createdAt DESC, id DESC).
 */
export function mergeNotificationPages(
  existing: readonly NotificationItem[],
  incoming: readonly NotificationItem[],
): NotificationItem[] {
  const byId = new Map<string, NotificationItem>();
  for (const item of existing) {
    byId.set(item.id, item);
  }
  for (const item of incoming) {
    byId.set(item.id, item);
  }
  return Array.from(byId.values()).sort((a, b) => {
    const aMs = Date.parse(a.createdAt);
    const bMs = Date.parse(b.createdAt);
    if (!Number.isNaN(aMs) && !Number.isNaN(bMs) && aMs !== bMs) {
      return bMs - aMs;
    }
    if (a.createdAt !== b.createdAt) {
      return a.createdAt < b.createdAt ? 1 : -1;
    }
    return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
  });
}

/**
 * Extra UI safeguard ensuring locked surprise notifications never display a body preview
 * even if stale client state somehow held one before visibleAt.
 */
export function canShowNotificationPreview(
  item: Pick<NotificationItem, "referenceType" | "action" | "visibleAt" | "body">,
  nowMs = Date.now(),
): boolean {
  if (!item.body) return false;
  if (item.referenceType === "surprise" && item.action === "unlocked") {
    const visMs = Date.parse(item.visibleAt);
    if (Number.isNaN(visMs) || visMs > nowMs) {
      return false;
    }
  }
  return true;
}

export function getNotificationCategoryLabel(
  item: Pick<NotificationItem, "referenceType" | "action">,
): string {
  if (item.action === "birthday_reveal") return "Birthday";
  switch (item.referenceType) {
    case "letter":
      return "Letter";
    case "handwritten_letter":
      return "Handwritten";
    case "memory":
      return "Memory";
    case "dream":
      return "Dream";
    case "place":
      return "Place";
    case "surprise":
      return "Surprise";
    case "milestone":
      return "Milestone";
    case "journal_entry":
      return "Journal";
    case "song":
      return "Music";
    default:
      return "Update";
  }
}
