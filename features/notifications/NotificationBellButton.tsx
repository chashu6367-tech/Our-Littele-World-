"use client";

import { Bell } from "lucide-react";
import { formatUnreadAriaLabel, formatUnreadBadgeCount } from "@/lib/notifications/ui";

export function NotificationBellButton({
  unreadCount,
  open,
  onClick,
  variant = "icon",
  className = "",
}: {
  unreadCount: number;
  open: boolean;
  onClick: () => void;
  variant?: "icon" | "rail";
  className?: string;
}) {
  const badge = formatUnreadBadgeCount(unreadCount);
  const ariaLabel = formatUnreadAriaLabel(unreadCount);

  if (variant === "rail") {
    return (
      <button
        type="button"
        onClick={onClick}
        aria-label={ariaLabel}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls="notifications-drawer"
        className={`group relative flex min-h-11 w-full shrink-0 items-center gap-3 rounded-full px-4 text-sm transition-colors motion-reduce:transition-none ${
          open ? "bg-blush text-rose" : "text-muted hover:bg-cream/80 hover:text-ink"
        } ${className}`}
      >
        <Bell
          size={18}
          aria-hidden
          className="shrink-0 transition-transform duration-300 motion-reduce:transition-none group-hover:translate-x-0.5"
        />
        <span className="truncate">Notifications</span>
        {badge && (
          <span
            aria-hidden
            className="ml-auto inline-flex min-w-5 items-center justify-center rounded-full bg-rose px-1.5 py-0.5 text-[0.7rem] font-semibold leading-none tabular-nums text-media-ink"
          >
            {badge}
          </span>
        )}
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={ariaLabel}
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-controls="notifications-drawer"
      className={`relative grid size-11 shrink-0 place-items-center rounded-full transition-colors motion-reduce:transition-none ${
        open
          ? "bg-rose text-media-ink"
          : "bg-blush text-rose hover:bg-rose hover:text-media-ink"
      } ${className}`}
    >
      <Bell size={18} aria-hidden />
      {badge && (
        <span
          aria-hidden
          className="pointer-events-none absolute -right-0.5 -top-0.5 inline-flex min-w-5 items-center justify-center rounded-full bg-rose px-1 py-0.5 text-[0.62rem] font-semibold leading-none tabular-nums text-media-ink ring-2 ring-paper"
        >
          {badge}
        </span>
      )}
    </button>
  );
}
