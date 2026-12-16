"use client";
import { useId, useState } from "react";
import { ChevronDown, History } from "lucide-react";
import type { CalendarEvent } from "@/types/calendar";
import { formatIstDateTime } from "@/lib/calendar/dates";
import {
  buildEventAttributionSummary,
  formatCalendarActionLabel,
  sortCalendarActivityDesc,
} from "@/lib/calendar/activity";

interface CalendarActivityTimelineProps {
  event: Pick<
    CalendarEvent,
    | "id"
    | "creatorName"
    | "createdAt"
    | "updatedAt"
    | "lastUpdatedByName"
    | "lastUpdatedAt"
    | "isCompleted"
    | "completedByName"
    | "completedAt"
    | "recurrence"
    | "activity"
  >;
}

export function CalendarActivityTimeline({ event }: CalendarActivityTimelineProps) {
  const [open, setOpen] = useState(false);
  const panelId = useId();

  const attributionLines = buildEventAttributionSummary(event, formatIstDateTime);
  const sortedActivity = sortCalendarActivityDesc(event.activity ?? []);
  const activityCount = sortedActivity.length;

  const createdMs = event.createdAt ? new Date(event.createdAt).getTime() : NaN;
  const updatedMs = event.updatedAt ? new Date(event.updatedAt).getTime() : NaN;
  const hasUnrecordedPreV2Update =
    !event.lastUpdatedByName &&
    Number.isFinite(createdMs) &&
    Number.isFinite(updatedMs) &&
    updatedMs - createdMs > 1000 &&
    sortedActivity.length <= 1;

  return (
    <div className="mt-3.5 border-t border-ink/8 pt-3">
      <div className="flex flex-wrap items-start justify-between gap-2.5">
        <dl className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted">
          {attributionLines.map((line) => (
            <div key={line.kind} className="inline-flex flex-wrap items-baseline gap-1">
              <dt>{line.label}</dt>
              <dd className="font-medium text-ink/85">{line.actor}</dd>
              {line.formattedTimestamp && (
                <>
                  <span aria-hidden>·</span>
                  <time
                    suppressHydrationWarning
                    dateTime={line.isoTimestamp}
                    className="tabular-nums text-muted"
                  >
                    {line.formattedTimestamp}
                  </time>
                </>
              )}
            </div>
          ))}
        </dl>

        <button
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setOpen((v) => !v)}
          className="inline-flex min-h-7 shrink-0 items-center gap-1.5 rounded-full border border-ink/12 bg-field px-2.5 py-1 text-xs font-medium text-muted transition-colors hover:border-rose/40 hover:text-ink"
        >
          <History size={12} aria-hidden />
          <span>
            Activity history{activityCount > 0 ? ` · ${activityCount}` : ""}
          </span>
          <ChevronDown
            size={13}
            aria-hidden
            className={`transition-transform duration-150 ${open ? "rotate-180" : ""}`}
          />
        </button>
      </div>

      {open && (
        <div
          id={panelId}
          className="mt-3 rounded-xl border border-ink/10 bg-cream/65 p-3.5 text-xs"
        >
          {sortedActivity.length === 0 ? (
            <p className="text-muted">No activity entries recorded for this event yet.</p>
          ) : (
            <ol className="space-y-3" aria-label="Event activity timeline">
              {sortedActivity.map((item) => {
                const timestamp = formatIstDateTime(item.createdAt);
                return (
                  <li
                    key={item.id}
                    className="relative border-l-2 border-ink/15 pl-3"
                  >
                    <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
                      <span className="font-semibold text-ink">
                        {formatCalendarActionLabel(item.action)}
                      </span>
                      <span className="text-muted">by</span>
                      <span className="font-medium text-ink/90">{item.actorLabel}</span>
                      {timestamp && (
                        <>
                          <span className="text-muted" aria-hidden>
                            ·
                          </span>
                          <time
                            suppressHydrationWarning
                            dateTime={item.createdAt}
                            className="tabular-nums text-muted"
                          >
                            {timestamp}
                          </time>
                        </>
                      )}
                    </div>

                    {item.changes.length > 0 && (
                      <ul className="mt-1.5 space-y-1 text-ink/85">
                        {item.changes.map((change) => (
                          <li
                            key={change.key}
                            className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 leading-relaxed"
                          >
                            <span className="font-medium text-ink">{change.label}:</span>
                            <span className="line-through decoration-ink/35 text-muted">
                              {change.fromText}
                            </span>
                            <span className="text-muted" aria-hidden>
                              →
                            </span>
                            <span className="font-medium text-ink">{change.toText}</span>
                          </li>
                        ))}
                      </ul>
                    )}

                    {item.action === "edited" && item.changes.length === 0 && (
                      <p className="mt-1 text-muted">Updated details</p>
                    )}
                  </li>
                );
              })}
            </ol>
          )}

          {hasUnrecordedPreV2Update && (
            <p className="mt-3 border-t border-ink/8 pt-2 text-[11px] text-muted">
              Earlier updates before activity history began were not recorded individually.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
