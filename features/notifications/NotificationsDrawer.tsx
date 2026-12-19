"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  Bell,
  Cake,
  Camera,
  Check,
  CheckCheck,
  Compass,
  Gift,
  History,
  Inbox,
  Mail,
  MapPin,
  PenLine,
  RefreshCw,
  Sparkles,
  X,
} from "lucide-react";
import { Sheet } from "@/components/Sheet";
import { createClient } from "@/lib/supabase/client";
import {
  dismissNotification,
  fetchNotifications,
  getNotificationHistory,
  getUnreadNotificationCount,
  markAllNotificationsRead,
  markNotificationRead,
  resolveAccessibleNotificationTarget,
} from "@/lib/data/notifications";
import {
  canShowNotificationPreview,
  formatUnreadBadgeCount,
  getNotificationCategoryLabel,
  mergeNotificationPages,
} from "@/lib/notifications/ui";
import type {
  NotificationCursor,
  NotificationItem,
  NotificationsPageResult,
} from "@/types/notifications";

type Tab = "inbox" | "history";

function CategoryIcon({ item }: { item: NotificationItem }) {
  if (item.action === "birthday_reveal") return <Cake size={16} aria-hidden />;
  switch (item.referenceType) {
    case "letter":
      return <Mail size={16} aria-hidden />;
    case "handwritten_letter":
      return <PenLine size={16} aria-hidden />;
    case "memory":
      return <Camera size={16} aria-hidden />;
    case "dream":
      return <Sparkles size={16} aria-hidden />;
    case "place":
      return <MapPin size={16} aria-hidden />;
    case "surprise":
      return <Gift size={16} aria-hidden />;
    case "milestone":
      return <Compass size={16} aria-hidden />;
    default:
      return <Bell size={16} aria-hidden />;
  }
}

export function NotificationsDrawer({
  open,
  onClose,
  worldId,
  meId,
  unreadCount,
  onUnreadCountChange,
  initialInbox,
  initialError = false,
  refreshSignal,
}: {
  open: boolean;
  onClose: () => void;
  worldId: string;
  meId: string;
  unreadCount: number;
  onUnreadCountChange: (count: number) => void;
  initialInbox: NotificationsPageResult;
  initialError?: boolean;
  refreshSignal: number;
}) {
  const router = useRouter();
  const [tab, setTab] = useState<Tab>("inbox");

  const [inboxItems, setInboxItems] = useState<NotificationItem[]>(initialInbox.items);
  const [inboxCursor, setInboxCursor] = useState<NotificationCursor | null>(initialInbox.nextCursor);
  const [inboxHasMore, setInboxHasMore] = useState<boolean>(initialInbox.hasMore);

  const [historyItems, setHistoryItems] = useState<NotificationItem[]>([]);
  const [historyCursor, setHistoryCursor] = useState<NotificationCursor | null>(null);
  const [historyHasMore, setHistoryHasMore] = useState<boolean>(false);
  const [historyLoaded, setHistoryLoaded] = useState<boolean>(false);

  const [loading, setLoading] = useState<boolean>(false);
  const [loadingMore, setLoadingMore] = useState<boolean>(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [markingAll, setMarkingAll] = useState<boolean>(false);
  const [error, setError] = useState<string>(initialError ? "Notifications could not be loaded right now." : "");
  const [statusMessage, setStatusMessage] = useState<string>("");

  const reqSeqRef = useRef(0);
  const inFlightRef = useRef(false);
  const prevOpenRef = useRef(false);
  const lastPassiveRefreshRef = useRef(0);
  const statusTimerRef = useRef<number | null>(null);

  const ctx = { userId: meId, worldId };

  const flashStatus = useCallback((msg: string) => {
    setStatusMessage(msg);
    if (statusTimerRef.current !== null) {
      window.clearTimeout(statusTimerRef.current);
    }
    statusTimerRef.current = window.setTimeout(() => {
      setStatusMessage("");
      statusTimerRef.current = null;
    }, 3500);
  }, []);

  useEffect(() => {
    return () => {
      if (statusTimerRef.current !== null) {
        window.clearTimeout(statusTimerRef.current);
      }
    };
  }, []);

  const refreshUnread = useCallback(async () => {
    try {
      const count = await getUnreadNotificationCount(createClient(), {
        userId: meId,
        worldId,
      });
      onUnreadCountChange(count);
    } catch {
      // Keep last known count on transient background errors.
    }
  }, [meId, worldId, onUnreadCountChange]);

  const loadTab = useCallback(
    async (targetTab: Tab, options: { append?: boolean; quiet?: boolean } = {}) => {
      const append = options.append ?? false;
      if (append && inFlightRef.current) return;

      const seq = ++reqSeqRef.current;
      inFlightRef.current = true;
      if (append) {
        setLoadingMore(true);
      } else if (!options.quiet) {
        setLoading(true);
      }
      setError("");

      try {
        const supabase = createClient();
        const cursor = append
          ? targetTab === "inbox"
            ? inboxCursor
            : historyCursor
          : null;

        const [page, countRes] = await Promise.all([
          targetTab === "inbox"
            ? fetchNotifications(supabase, { userId: meId, worldId }, { cursor })
            : getNotificationHistory(supabase, { userId: meId, worldId }, { cursor }),
          append
            ? Promise.resolve<number | null>(null)
            : getUnreadNotificationCount(supabase, { userId: meId, worldId }).catch(() => null),
        ]);

        if (seq !== reqSeqRef.current) return;

        if (targetTab === "inbox") {
          setInboxItems((prev) => (append ? mergeNotificationPages(prev, page.items) : page.items));
          setInboxCursor(page.nextCursor);
          setInboxHasMore(page.hasMore);
        } else {
          setHistoryItems((prev) => (append ? mergeNotificationPages(prev, page.items) : page.items));
          setHistoryCursor(page.nextCursor);
          setHistoryHasMore(page.hasMore);
          setHistoryLoaded(true);
        }

        if (countRes !== null) {
          onUnreadCountChange(countRes);
        }
        lastPassiveRefreshRef.current = Date.now();
      } catch {
        if (seq === reqSeqRef.current) {
          setError("We couldn't refresh notifications right now. Please try again.");
        }
      } finally {
        if (seq === reqSeqRef.current) {
          inFlightRef.current = false;
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [meId, worldId, inboxCursor, historyCursor, onUnreadCountChange],
  );

  // Sync SSR initial snapshot cleanly on user/world change.
  useEffect(() => {
    setInboxItems(initialInbox.items);
    setInboxCursor(initialInbox.nextCursor);
    setInboxHasMore(initialInbox.hasMore);
  }, [initialInbox]);

  // Refresh whenever the drawer transitions closed -> open.
  useEffect(() => {
    const justOpened = open && !prevOpenRef.current;
    prevOpenRef.current = open;
    if (!justOpened) return;
    setError("");
    setStatusMessage("");
    void loadTab(tab, { quiet: tab === "inbox" ? inboxItems.length > 0 : historyLoaded });
  }, [open, tab, loadTab, inboxItems.length, historyLoaded]);

  // Refresh unread count when pathname changes (signal from WorldShell).
  useEffect(() => {
    if (refreshSignal === 0) return;
    const now = Date.now();
    if (now - lastPassiveRefreshRef.current < 1500) return;
    lastPassiveRefreshRef.current = now;
    void refreshUnread();
  }, [refreshSignal, refreshUnread]);

  // Refresh gracefully when tab regains focus/visibility (cooldown prevents duplicate bursts).
  useEffect(() => {
    const handleActive = () => {
      if (document.visibilityState === "hidden") return;
      const now = Date.now();
      if (now - lastPassiveRefreshRef.current < 15_000) return;
      lastPassiveRefreshRef.current = now;
      if (open) {
        void loadTab(tab, { quiet: true });
      } else {
        void refreshUnread();
      }
    };
    window.addEventListener("focus", handleActive);
    document.addEventListener("visibilitychange", handleActive);
    return () => {
      window.removeEventListener("focus", handleActive);
      document.removeEventListener("visibilitychange", handleActive);
    };
  }, [open, tab, loadTab, refreshUnread]);

  function handleTabChange(nextTab: Tab) {
    setTab(nextTab);
    setError("");
    setStatusMessage("");
    if (nextTab === "history" && !historyLoaded) {
      void loadTab("history");
    } else if (nextTab === "inbox") {
      void loadTab("inbox", { quiet: inboxItems.length > 0 });
    }
  }

  function applyReadLocally(id: string, readAt: string) {
    setInboxItems((prev) =>
      prev.map((item) => (item.id === id ? { ...item, readAt, isRead: true } : item)),
    );
    setHistoryItems((prev) =>
      prev.map((item) => (item.id === id ? { ...item, readAt, isRead: true } : item)),
    );
  }

  function applyDismissLocally(id: string, dismissedAt: string) {
    setInboxItems((prev) => prev.filter((item) => item.id !== id));
    setHistoryItems((prev) =>
      prev.map((item) => (item.id === id ? { ...item, dismissedAt } : item)),
    );
  }

  async function handleMarkRead(item: NotificationItem) {
    if (item.isRead || item.dismissedAt || busyId || markingAll) return;
    setBusyId(item.id);
    setError("");
    try {
      const res = await markNotificationRead(createClient(), ctx, item.id);
      if (res.ok) {
        applyReadLocally(item.id, res.readAt ?? new Date().toISOString());
        onUnreadCountChange(Math.max(0, unreadCount - res.updatedCount));
        flashStatus("Marked as read.");
      } else if (res.reason === "already_processed") {
        void loadTab(tab, { quiet: true });
      } else {
        setError(res.message);
      }
    } catch {
      setError("Could not mark notification as read. Please try again.");
    } finally {
      setBusyId(null);
    }
  }

  async function handleMarkAllRead() {
    if (unreadCount <= 0 || markingAll || busyId) return;
    setMarkingAll(true);
    setError("");
    try {
      const res = await markAllNotificationsRead(createClient(), ctx);
      if (res.ok) {
        const stamp = res.readAt ?? new Date().toISOString();
        setInboxItems((prev) =>
          prev.map((item) =>
            !item.isRead && !item.dismissedAt ? { ...item, readAt: stamp, isRead: true } : item,
          ),
        );
        setHistoryItems((prev) =>
          prev.map((item) =>
            !item.isRead && !item.dismissedAt ? { ...item, readAt: stamp, isRead: true } : item,
          ),
        );
        onUnreadCountChange(0);
        flashStatus(
          res.updatedCount > 0 ? "All notifications marked as read." : "You're already all caught up.",
        );
      } else {
        setError(res.message);
      }
    } catch {
      setError("Could not mark all notifications as read. Please try again.");
    } finally {
      setMarkingAll(false);
    }
  }

  async function handleDismiss(item: NotificationItem) {
    if (item.dismissedAt || busyId || markingAll) return;
    setBusyId(item.id);
    setError("");
    try {
      const res = await dismissNotification(createClient(), ctx, item.id);
      if (res.ok) {
        applyDismissLocally(item.id, res.dismissedAt ?? new Date().toISOString());
        if (!item.isRead) {
          onUnreadCountChange(Math.max(0, unreadCount - 1));
        }
        flashStatus("Notification dismissed.");
      } else if (res.reason === "already_processed") {
        void loadTab(tab, { quiet: true });
      } else {
        setError(res.message);
      }
    } catch {
      setError("Could not dismiss notification. Please try again.");
    } finally {
      setBusyId(null);
    }
  }

  async function handleOpenItem(item: NotificationItem) {
    if (busyId || markingAll) return;
    setBusyId(item.id);
    setError("");

    try {
      const supabase = createClient();
      const safeTarget = await resolveAccessibleNotificationTarget(supabase, ctx, item.id);

      if (!item.isRead && !item.dismissedAt) {
        const readRes = await markNotificationRead(supabase, ctx, item.id);
        if (readRes.ok) {
          applyReadLocally(item.id, readRes.readAt ?? new Date().toISOString());
          onUnreadCountChange(Math.max(0, unreadCount - readRes.updatedCount));
        }
      }

      if (!safeTarget) {
        setError("This item is no longer available.");
        void loadTab(tab, { quiet: true });
        return;
      }

      onClose();
      router.push(safeTarget);
    } catch {
      setError("Could not open this notification right now. Please try again.");
    } finally {
      setBusyId(null);
    }
  }

  const items = tab === "inbox" ? inboxItems : historyItems;
  const hasMore = tab === "inbox" ? inboxHasMore : historyHasMore;
  const badge = formatUnreadBadgeCount(unreadCount);

  return (
    <Sheet open={open} onClose={onClose} title="Notifications">
      <div id="notifications-drawer" className="mt-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ink/10 pb-3">
          <div role="tablist" aria-label="Notification views" className="inline-flex rounded-full bg-cream p-1">
            <button
              type="button"
              role="tab"
              aria-selected={tab === "inbox"}
              onClick={() => handleTabChange("inbox")}
              className={`inline-flex min-h-10 items-center gap-1.5 rounded-full px-3.5 text-sm transition-colors motion-reduce:transition-none ${
                tab === "inbox"
                  ? "bg-surface font-medium text-ink shadow-soft"
                  : "text-muted hover:text-ink"
              }`}
            >
              <Inbox size={15} aria-hidden />
              <span>Inbox</span>
              {badge && (
                <span className="rounded-full bg-rose px-1.5 py-0.5 text-[0.65rem] font-semibold leading-none tabular-nums text-media-ink">
                  {badge}
                </span>
              )}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "history"}
              onClick={() => handleTabChange("history")}
              className={`inline-flex min-h-10 items-center gap-1.5 rounded-full px-3.5 text-sm transition-colors motion-reduce:transition-none ${
                tab === "history"
                  ? "bg-surface font-medium text-ink shadow-soft"
                  : "text-muted hover:text-ink"
              }`}
            >
              <History size={15} aria-hidden />
              <span>History</span>
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={() => void handleMarkAllRead()}
                disabled={markingAll || loading || !!busyId}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-blush px-3.5 text-xs font-medium text-rose transition-colors motion-reduce:transition-none hover:bg-rose hover:text-media-ink disabled:opacity-60"
              >
                <CheckCheck size={14} aria-hidden />
                <span>{markingAll ? "Marking…" : "Mark all read"}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void loadTab(tab)}
              disabled={loading || loadingMore || markingAll}
              aria-label="Refresh notifications"
              title="Refresh notifications"
              className="grid size-10 place-items-center rounded-full border border-ink/10 bg-surface text-muted transition-colors motion-reduce:transition-none hover:border-rose/40 hover:text-rose disabled:opacity-60"
            >
              <RefreshCw
                size={15}
                aria-hidden
                className={loading ? "animate-spin motion-reduce:animate-none" : ""}
              />
            </button>
          </div>
        </div>

        <p
          role="alert"
          aria-live="polite"
          className={
            error
              ? "flex items-center justify-between gap-3 rounded-2xl bg-blush px-4 py-3 text-sm text-rose"
              : "sr-only"
          }
        >
          {error && (
            <>
              <span>{error}</span>
              <button
                type="button"
                onClick={() => setError("")}
                className="min-h-8 shrink-0 rounded-full px-2 text-xs underline underline-offset-2"
              >
                Dismiss
              </button>
            </>
          )}
        </p>

        <p
          role="status"
          aria-live="polite"
          className={
            statusMessage && !error
              ? "rounded-2xl bg-cream px-4 py-2.5 text-xs text-muted"
              : "sr-only"
          }
        >
          {statusMessage && !error ? statusMessage : ""}
        </p>

        {loading && items.length === 0 ? (
          <div role="status" aria-label="Loading notifications" className="space-y-3 py-2">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-24 animate-pulse rounded-2xl bg-cream motion-reduce:animate-none" />
            ))}
          </div>
        ) : items.length === 0 ? (
          <div className="rounded-3xl bg-cream/70 px-6 py-12 text-center">
            <span className="mx-auto grid size-12 place-items-center rounded-full bg-blush text-rose">
              {tab === "inbox" ? <Bell size={20} aria-hidden /> : <History size={20} aria-hidden />}
            </span>
            <p className="mt-4 font-display text-xl text-ink">
              {tab === "inbox" ? "You're all caught up." : "No notification history yet."}
            </p>
            <p className="mt-2 text-sm text-muted">
              {tab === "inbox"
                ? "New letters, memories, dreams, places, surprises, and milestones will appear here."
                : "Read and dismissed notifications will be kept here for both of you."}
            </p>
          </div>
        ) : (
          <ul className="space-y-2.5" aria-label={tab === "inbox" ? "Inbox notifications" : "Notification history"}>
            {items.map((item) => {
              const showPreview = canShowNotificationPreview(item);
              const isBusy = busyId === item.id;
              const isDismissed = item.dismissedAt !== null;
              const categoryLabel = getNotificationCategoryLabel(item);

              return (
                <li
                  key={item.id}
                  className={`rounded-2xl border p-4 transition-colors motion-reduce:transition-none ${
                    item.isRead || isDismissed
                      ? "border-ink/10 bg-cream/55"
                      : "border-rose/30 bg-surface shadow-soft"
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <span
                      aria-hidden
                      className={`mt-0.5 grid size-9 shrink-0 place-items-center rounded-full ${
                        item.isRead || isDismissed
                          ? "bg-cream text-muted"
                          : "bg-blush text-rose"
                      }`}
                    >
                      <CategoryIcon item={item} />
                    </span>

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
                        <span className="font-medium text-rose">{categoryLabel}</span>
                        <span aria-hidden>·</span>
                        <span>{item.actorLabel}</span>
                        {!item.isRead && !isDismissed && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-blush px-2 py-0.5 text-[0.65rem] font-medium text-rose">
                            <span aria-hidden className="size-1.5 rounded-full bg-rose" />
                            Unread
                          </span>
                        )}
                        {isDismissed && (
                          <span className="rounded-full bg-cream px-2 py-0.5 text-[0.65rem] text-muted">
                            Dismissed
                          </span>
                        )}
                      </div>

                      <p
                        className={`mt-1 break-words text-sm leading-snug ${
                          item.isRead || isDismissed ? "text-ink/80" : "font-medium text-ink"
                        }`}
                      >
                        {item.title}
                      </p>

                      {showPreview && (
                        <p className="mt-1 line-clamp-2 break-words text-xs leading-relaxed text-muted">
                          {item.body}
                        </p>
                      )}

                      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                        <time
                          dateTime={item.createdAt}
                          suppressHydrationWarning
                          className="text-[0.72rem] text-muted"
                        >
                          {item.formattedCreatedAt}
                        </time>

                        <div className="flex flex-wrap items-center gap-1">
                          {item.isTargetAccessible && (
                            <button
                              type="button"
                              onClick={() => void handleOpenItem(item)}
                              disabled={isBusy || markingAll}
                              className="inline-flex min-h-9 items-center gap-1 rounded-full bg-cream px-3 text-xs font-medium text-ink transition-colors motion-reduce:transition-none hover:bg-blush hover:text-rose disabled:opacity-60"
                            >
                              <span>{isBusy ? "Opening…" : "Open"}</span>
                              <ArrowUpRight size={13} aria-hidden />
                            </button>
                          )}
                          {!item.isRead && !isDismissed && (
                            <button
                              type="button"
                              onClick={() => void handleMarkRead(item)}
                              disabled={isBusy || markingAll}
                              aria-label={`Mark read: ${item.title}`}
                              title="Mark read"
                              className="grid size-9 place-items-center rounded-full border border-ink/10 bg-surface text-muted transition-colors motion-reduce:transition-none hover:border-rose/40 hover:text-rose disabled:opacity-60"
                            >
                              <Check size={14} aria-hidden />
                            </button>
                          )}
                          {!isDismissed && (
                            <button
                              type="button"
                              onClick={() => void handleDismiss(item)}
                              disabled={isBusy || markingAll}
                              aria-label={`Dismiss: ${item.title}`}
                              title="Dismiss"
                              className="grid size-9 place-items-center rounded-full border border-ink/10 bg-surface text-muted transition-colors motion-reduce:transition-none hover:border-rose/40 hover:text-rose disabled:opacity-60"
                            >
                              <X size={14} aria-hidden />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        {hasMore && (
          <div className="pt-1 text-center">
            <button
              type="button"
              onClick={() => void loadTab(tab, { append: true })}
              disabled={loadingMore || loading}
              className="inline-flex min-h-11 items-center justify-center rounded-full border border-ink/15 bg-surface px-6 text-sm text-ink transition-colors motion-reduce:transition-none hover:border-rose hover:text-rose disabled:opacity-60"
            >
              {loadingMore ? "Loading more…" : "Load more"}
            </button>
          </div>
        )}
      </div>
    </Sheet>
  );
}
