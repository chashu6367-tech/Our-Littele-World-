"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import {
  CalendarDays,
  CalendarHeart,
  Camera,
  Check,
  Clock,
  Heart,
  MapPin,
  Pencil,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { genericMessage } from "@/lib/auth/messages";
import { fmtDate } from "@/lib/format";
import { Sheet } from "@/components/Sheet";
import { StateCard } from "@/components/StateCard";
import { CalendarActivityTimeline } from "@/features/calendar/CalendarActivityTimeline";
import { getCalendarCategoryTheme } from "@/lib/calendar/categories";
import {
  buildMonthGrid,
  computeNextOccurrence,
  eventMatchesYmd,
  formatCompactCountdown,
  formatCountdownLabel,
  formatIstTime,
  formatYearlyOccurrenceLabel,
  formatYmdWithWeekday,
  istInstantMs,
  todayIst,
} from "@/lib/calendar/dates";
import { CalendarEventForm } from "./CalendarEventForm";
import { MonthGrid, type CalendarGridItem } from "./MonthGrid";
import type { CalendarEvent, CalendarPageData } from "@/types/calendar";

type TabMode = "upcoming" | "month" | "completed";

export function CalendarView({
  data,
  worldId,
  meId,
}: {
  data: CalendarPageData;
  worldId: string;
  meId: string;
}) {
  const router = useRouter();
  const reduce = useReducedMotion();
  const [tab, setTab] = useState<TabMode>("upcoming");
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [sheetState, setSheetState] = useState<
    | null
    | { mode: "create"; initialDate?: string; presetAnniversary?: boolean }
    | { mode: "edit"; event: CalendarEvent }
  >(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [bannerError, setBannerError] = useState("");
  const [undoItem, setUndoItem] = useState<{ id: string; title: string } | null>(null);

  const today = todayIst(new Date(nowMs));
  const [todayY, todayM] = today.split("-").map(Number);
  const [viewYear, setViewYear] = useState(todayY);
  const [viewMonth, setViewMonth] = useState(todayM); // 1..12
  const [selectedYmd, setSelectedYmd] = useState(today);

  useEffect(() => {
    const tick = () => setNowMs(Date.now());
    const id = window.setInterval(tick, 30_000);
    const onVis = () => {
      if (document.visibilityState === "visible") tick();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);

  const enriched = useMemo<CalendarGridItem[]>(() => {
    return data.events.map((event) => {
      const { nextDate, daysUntil, yearCount } = computeNextOccurrence(
        event.eventDate,
        event.recurrence,
        today,
      );
      return { event, nextDate, daysUntil, yearCount };
    });
  }, [data.events, today]);

  const upcomingEvents = useMemo(() => {
    return enriched
      .filter((item) => !item.event.isCompleted && item.daysUntil >= 0)
      .sort((a, b) => {
        if (a.daysUntil !== b.daysUntil) return a.daysUntil - b.daysUntil;
        return (
          istInstantMs(a.nextDate, a.event.eventTime) -
          istInstantMs(b.nextDate, b.event.eventTime)
        );
      });
  }, [enriched]);

  const pastDuePlans = useMemo(() => {
    return enriched
      .filter(
        (item) =>
          !item.event.isCompleted &&
          item.event.recurrence === "none" &&
          item.daysUntil < 0,
      )
      .sort((a, b) => b.daysUntil - a.daysUntil);
  }, [enriched]);

  const completedEvents = useMemo(() => {
    return enriched
      .filter((item) => item.event.isCompleted)
      .sort((a, b) => {
        const at = a.event.completedAt ? Date.parse(a.event.completedAt) : 0;
        const bt = b.event.completedAt ? Date.parse(b.event.completedAt) : 0;
        return bt - at;
      });
  }, [enriched]);

  const nextSpotlight = upcomingEvents[0] ?? null;
  const spotlightTheme = nextSpotlight
    ? getCalendarCategoryTheme(nextSpotlight.event.category)
    : null;

  const hasAnniversaryEvent = useMemo(
    () => data.events.some((e) => e.category === "anniversary"),
    [data.events],
  );

  const monthCells = useMemo(
    () => buildMonthGrid(viewYear, viewMonth),
    [viewYear, viewMonth],
  );

  const eventsByCell = useMemo(() => {
    const map = new Map<string, CalendarGridItem[]>();
    for (const cell of monthCells) {
      const matches = enriched.filter((item) => eventMatchesYmd(item.event, cell.ymd));
      if (matches.length > 0) map.set(cell.ymd, matches);
    }
    return map;
  }, [monthCells, enriched]);

  const selectedDayEvents = eventsByCell.get(selectedYmd) ?? [];

  function shiftMonth(delta: number) {
    let m = viewMonth + delta;
    let y = viewYear;
    if (m < 1) {
      m = 12;
      y -= 1;
    } else if (m > 12) {
      m = 1;
      y += 1;
    }
    setViewYear(y);
    setViewMonth(m);
  }

  function jumpToday() {
    const [y, m] = today.split("-").map(Number);
    setViewYear(y);
    setViewMonth(m);
    setSelectedYmd(today);
  }

  async function toggleCompleted(ev: CalendarEvent, nextDone: boolean) {
    if (busyId || ev.recurrence === "yearly") return;
    setBusyId(ev.id);
    setBannerError("");
    const supabase = createClient();
    const { data: updated, error: err } = await supabase
      .from("calendar_events")
      .update({ is_completed: nextDone })
      .eq("id", ev.id)
      .select("id");
    setBusyId(null);
    if (err || !updated?.length) {
      setBannerError(genericMessage(err, "calendar-toggle"));
      return;
    }
    router.refresh();
  }

  async function softDelete(ev: CalendarEvent) {
    if (busyId) return;
    setBusyId(ev.id);
    setBannerError("");
    const supabase = createClient();
    const { data: updated, error: err } = await supabase
      .from("calendar_events")
      .update({ deleted_at: new Date().toISOString() })
      .eq("id", ev.id)
      .select("id");
    setBusyId(null);
    if (err || !updated?.length) {
      setBannerError(genericMessage(err, "calendar-delete"));
      return;
    }
    setUndoItem({ id: ev.id, title: ev.title });
    router.refresh();
  }

  async function restoreDeleted() {
    if (!undoItem || busyId) return;
    const target = undoItem;
    setBusyId(target.id);
    setBannerError("");
    const supabase = createClient();
    const { data: restored, error: err } = await supabase
      .from("calendar_events")
      .update({ deleted_at: null })
      .eq("id", target.id)
      .select("id");
    setBusyId(null);
    if (err || !restored?.length) {
      setBannerError(genericMessage(err, "calendar-restore"));
      return;
    }
    setUndoItem(null);
    router.refresh();
  }

  function renderEventCard(item: CalendarGridItem, options?: { completedStyle?: boolean }) {
    const { event, nextDate, daysUntil, yearCount } = item;
    const theme = getCalendarCategoryTheme(event.category);
    const timeLabel = formatIstTime(event.eventTime);
    const isCompletedCard = !!options?.completedStyle || event.isCompleted;
    const isYearly = event.recurrence === "yearly";
    const countdown = isCompletedCard
      ? "Experienced together"
      : daysUntil === 0 && event.eventTime
        ? formatCountdownLabel(daysUntil, nextDate, event.eventTime, nowMs)
        : formatCompactCountdown(daysUntil) ??
          formatCountdownLabel(daysUntil, nextDate, event.eventTime, nowMs);
    const busy = busyId === event.id;

    return (
      <li
        key={event.id}
        style={
          isYearly && !isCompletedCard
            ? { borderColor: theme.borderVar }
            : undefined
        }
        className={`surface p-5 transition-all hover:border-ink/15 ${
          isCompletedCard ? "bg-surface/85" : ""
        }`}
      >
        <div className="flex flex-col gap-3.5 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex min-w-0 flex-1 items-start gap-3.5">
            <span
              className="mt-0.5 grid size-11 shrink-0 place-items-center rounded-2xl border"
              style={{
                backgroundColor: theme.bgVar,
                borderColor: theme.borderVar,
                color: theme.fgVar,
              }}
            >
              <theme.icon size={19} aria-hidden />
            </span>

            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className="rounded-full px-2.5 py-0.5 text-[0.7rem] font-medium tracking-wide"
                  style={{
                    backgroundColor: theme.bgVar,
                    color: theme.fgVar,
                  }}
                >
                  {theme.label}
                </span>
                {isYearly && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-blush/80 px-2.5 py-0.5 text-[0.7rem] font-medium text-rose">
                    <Sparkles size={11} aria-hidden />
                    {formatYearlyOccurrenceLabel(event.category, yearCount)}
                  </span>
                )}
              </div>

              <h3 className="mt-2 font-display text-xl leading-snug text-ink">
                {event.title}
              </h3>

              <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted">
                <span>{formatYmdWithWeekday(isCompletedCard ? event.eventDate : nextDate)}</span>
                {timeLabel && (
                  <span className="inline-flex items-center gap-1">
                    <Clock size={14} aria-hidden />
                    {timeLabel}
                  </span>
                )}
                {event.locationText && (
                  <span className="inline-flex items-center gap-1">
                    <MapPin size={14} aria-hidden />
                    {event.locationText}
                  </span>
                )}
              </div>

              {event.description && (
                <p className="mt-2.5 whitespace-pre-line text-sm leading-relaxed text-ink/85">
                  {event.description}
                </p>
              )}

              {(event.linkedMemory ||
                event.linkedMemoryId ||
                event.linkedPlace ||
                event.linkedPlaceId ||
                isCompletedCard) && (
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  {event.linkedMemory ? (
                    <Link
                      href={`/world/memories/${event.linkedMemory.id}`}
                      className="inline-flex items-center gap-1.5 rounded-full border border-ink/12 bg-field px-3 py-1 text-xs font-medium text-ink transition-colors hover:border-rose hover:text-rose"
                    >
                      <Camera size={13} aria-hidden />
                      Memory: {event.linkedMemory.title}
                    </Link>
                  ) : event.linkedMemoryId ? (
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-ink/10 bg-cream px-3 py-1 text-xs text-muted">
                      <Camera size={13} aria-hidden />
                      Unavailable/private memory
                    </span>
                  ) : null}
                  {event.linkedPlace ? (
                    <Link
                      href={`/world/places/${event.linkedPlace.id}`}
                      className="inline-flex items-center gap-1.5 rounded-full border border-ink/12 bg-field px-3 py-1 text-xs font-medium text-ink transition-colors hover:border-rose hover:text-rose"
                    >
                      <MapPin size={13} aria-hidden />
                      Place: {event.linkedPlace.name}
                    </Link>
                  ) : event.linkedPlaceId ? (
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-ink/10 bg-cream px-3 py-1 text-xs text-muted">
                      <MapPin size={13} aria-hidden />
                      Unavailable/private place
                    </span>
                  ) : null}
                  {isCompletedCard && !event.linkedMemory && !event.linkedPlace && (
                    <button
                      type="button"
                      onClick={() => setSheetState({ mode: "edit", event })}
                      className="inline-flex items-center gap-1.5 rounded-full border border-dashed border-ink/20 bg-field px-3 py-1 text-xs text-muted transition-colors hover:border-rose hover:text-rose"
                    >
                      <Camera size={12} aria-hidden />
                      Link a memory or place
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 sm:shrink-0 sm:flex-col sm:items-end sm:pt-0">
            {isCompletedCard ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-cream px-3 py-1 text-xs font-medium text-muted">
                <Check size={12} aria-hidden />
                {countdown}
              </span>
            ) : (
              <span
                suppressHydrationWarning
                style={
                  daysUntil === 0
                    ? undefined
                    : daysUntil > 0
                      ? { backgroundColor: theme.bgVar, color: theme.fgVar }
                      : undefined
                }
                className={`rounded-full px-3 py-1 text-xs font-semibold ${
                  daysUntil === 0
                    ? "bg-rose text-media-ink"
                    : daysUntil < 0
                      ? "bg-cream text-muted"
                      : ""
                }`}
              >
                {countdown}
              </span>
            )}

            <div className="flex flex-wrap items-center gap-1">
              {event.recurrence === "none" && (
                <motion.button
                  whileTap={reduce ? undefined : { scale: 0.96 }}
                  type="button"
                  disabled={busy}
                  onClick={() => toggleCompleted(event, !event.isCompleted)}
                  aria-label={
                    event.isCompleted
                      ? `Reopen ${event.title}`
                      : `Mark ${event.title} completed`
                  }
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-ink/15 bg-field px-3 text-xs font-medium text-ink transition-colors hover:border-rose hover:text-rose disabled:opacity-50"
                >
                  {event.isCompleted ? (
                    <>
                      <RotateCcw size={13} aria-hidden />
                      Reopen
                    </>
                  ) : (
                    <>
                      <Check size={13} aria-hidden />
                      Done
                    </>
                  )}
                </motion.button>
              )}

              <button
                type="button"
                disabled={busy}
                onClick={() => setSheetState({ mode: "edit", event })}
                aria-label={`Edit ${event.title}`}
                className="grid size-9 place-items-center rounded-full border border-ink/15 bg-field text-muted transition-colors hover:border-ink/30 hover:text-ink disabled:opacity-50"
              >
                <Pencil size={14} aria-hidden />
              </button>

              <button
                type="button"
                disabled={busy}
                onClick={() => softDelete(event)}
                aria-label={`Remove ${event.title}`}
                className="grid size-9 place-items-center rounded-full border border-ink/15 bg-field text-muted transition-colors hover:border-rose hover:text-rose disabled:opacity-50"
              >
                <Trash2 size={14} aria-hidden />
              </button>
            </div>
          </div>
        </div>

        <CalendarActivityTimeline event={event} />
      </li>
    );
  }

  return (
    <div className="space-y-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="eyebrow">Together Calendar</p>
          <h1 className="mt-2 font-display text-3xl leading-tight sm:text-4xl">
            Days ahead, <span className="italic text-rose">together</span>.
          </h1>
          <p className="mt-2 max-w-xl text-sm text-muted">
            Birthdays, anniversaries, trips, and quiet plans — your shared timeline in India Standard Time.
          </p>
        </div>

        <motion.button
          whileTap={reduce ? undefined : { scale: 0.97 }}
          type="button"
          onClick={() => setSheetState({ mode: "create" })}
          className="inline-flex min-h-11 items-center gap-2 rounded-full bg-rose px-5 text-sm font-medium text-media-ink shadow-soft transition-opacity hover:opacity-90"
        >
          <Plus size={18} aria-hidden />
          Add a moment
        </motion.button>
      </header>

      {bannerError && (
        <p role="alert" className="rounded-2xl border border-rose/30 bg-blush/40 px-4 py-3 text-sm text-rose">
          {bannerError}
        </p>
      )}

      {undoItem && (
        <div
          role="status"
          className="surface flex flex-wrap items-center justify-between gap-3 border border-rose/25 bg-blush/35 px-5 py-3.5"
        >
          <p className="text-sm text-ink">
            Removed <span className="font-medium">&ldquo;{undoItem.title}&rdquo;</span> from your calendar.
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busyId === undoItem.id}
              onClick={restoreDeleted}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-rose px-4 text-xs font-medium text-media-ink transition-opacity hover:opacity-90 disabled:opacity-60"
            >
              <RotateCcw size={13} aria-hidden />
              Undo
            </button>
            <button
              type="button"
              onClick={() => setUndoItem(null)}
              className="min-h-9 rounded-full px-3 text-xs text-muted hover:text-ink"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {nextSpotlight && spotlightTheme && (
        <section
          style={{ borderColor: spotlightTheme.borderVar }}
          className="surface relative overflow-hidden p-6 sm:p-7"
        >
          <div
            aria-hidden
            className="pointer-events-none absolute -right-14 -top-14 size-48 rounded-full opacity-45 blur-3xl"
            style={{ backgroundColor: spotlightTheme.bgVar }}
          />
          <div className="relative flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 flex-1 items-start gap-4">
              <span
                className="mt-0.5 grid size-12 shrink-0 place-items-center rounded-2xl border sm:size-14"
                style={{
                  backgroundColor: spotlightTheme.bgVar,
                  borderColor: spotlightTheme.borderVar,
                  color: spotlightTheme.fgVar,
                }}
              >
                <spotlightTheme.icon size={24} aria-hidden />
              </span>

              <div className="min-w-0 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="eyebrow text-rose">Next up together</span>
                  <span
                    className="rounded-full px-2.5 py-0.5 text-[0.7rem] font-medium"
                    style={{
                      backgroundColor: spotlightTheme.bgVar,
                      color: spotlightTheme.fgVar,
                    }}
                  >
                    {spotlightTheme.label}
                  </span>
                  {nextSpotlight.event.recurrence === "yearly" && (
                    <span className="rounded-full bg-blush/80 px-2.5 py-0.5 text-[0.7rem] font-medium text-rose">
                      {formatYearlyOccurrenceLabel(
                        nextSpotlight.event.category,
                        nextSpotlight.yearCount,
                      )}
                    </span>
                  )}
                </div>

                <h2 className="font-display text-2xl leading-tight text-ink sm:text-3xl">
                  {nextSpotlight.event.title}
                </h2>

                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted">
                  <span>{formatYmdWithWeekday(nextSpotlight.nextDate)}</span>
                  {formatIstTime(nextSpotlight.event.eventTime) && (
                    <span className="inline-flex items-center gap-1">
                      <Clock size={14} aria-hidden />
                      {formatIstTime(nextSpotlight.event.eventTime)}
                    </span>
                  )}
                  {nextSpotlight.event.locationText && (
                    <span className="inline-flex items-center gap-1">
                      <MapPin size={14} aria-hidden />
                      {nextSpotlight.event.locationText}
                    </span>
                  )}
                </div>

                {(nextSpotlight.event.linkedMemory || nextSpotlight.event.linkedPlace) && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {nextSpotlight.event.linkedMemory && (
                      <Link
                        href={`/world/memories/${nextSpotlight.event.linkedMemory.id}`}
                        className="inline-flex items-center gap-1.5 rounded-full border border-ink/12 bg-field px-3 py-1 text-xs font-medium text-ink transition-colors hover:border-rose hover:text-rose"
                      >
                        <Camera size={12} aria-hidden />
                        {nextSpotlight.event.linkedMemory.title}
                      </Link>
                    )}
                    {nextSpotlight.event.linkedPlace && (
                      <Link
                        href={`/world/places/${nextSpotlight.event.linkedPlace.id}`}
                        className="inline-flex items-center gap-1.5 rounded-full border border-ink/12 bg-field px-3 py-1 text-xs font-medium text-ink transition-colors hover:border-rose hover:text-rose"
                      >
                        <MapPin size={12} aria-hidden />
                        {nextSpotlight.event.linkedPlace.name}
                      </Link>
                    )}
                  </div>
                )}
              </div>
            </div>

            <div
              className="flex items-center justify-between gap-3 rounded-2xl border px-4 py-3 sm:block sm:shrink-0 sm:px-5 sm:py-3.5 sm:text-center"
              style={{
                backgroundColor: spotlightTheme.bgVar,
                borderColor: spotlightTheme.borderVar,
              }}
            >
              <p
                suppressHydrationWarning
                className="font-display text-2xl sm:text-3xl"
                style={{ color: spotlightTheme.fgVar }}
              >
                {nextSpotlight.daysUntil === 0 && nextSpotlight.event.eventTime
                  ? formatCountdownLabel(
                      nextSpotlight.daysUntil,
                      nextSpotlight.nextDate,
                      nextSpotlight.event.eventTime,
                      nowMs,
                    )
                  : formatCompactCountdown(nextSpotlight.daysUntil) ??
                    formatCountdownLabel(
                      nextSpotlight.daysUntil,
                      nextSpotlight.nextDate,
                      nextSpotlight.event.eventTime,
                      nowMs,
                    )}
              </p>
              <p className="mt-0.5 text-xs text-muted">
                {nextSpotlight.daysUntil === 0
                  ? "Celebrating today"
                  : fmtDate(nextSpotlight.nextDate)}
              </p>
            </div>
          </div>
        </section>
      )}

      {!hasAnniversaryEvent && data.relationshipStartDate && (
        <div className="surface flex flex-wrap items-center justify-between gap-3 px-5 py-4">
          <p className="text-sm text-muted">
            Together since{" "}
            <span className="font-medium text-ink">
              {fmtDate(data.relationshipStartDate)}
            </span>{" "}
            — keep an automatic yearly anniversary countdown right here?
          </p>
          <button
            type="button"
            onClick={() =>
              setSheetState({
                mode: "create",
                initialDate: data.relationshipStartDate ?? today,
                presetAnniversary: true,
              })
            }
            className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-blush px-4 text-xs font-medium text-rose transition-opacity hover:opacity-90"
          >
            <Heart size={14} aria-hidden />
            Add our anniversary
          </button>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Calendar views"
          className="inline-flex rounded-full border border-ink/10 bg-surface p-1 shadow-soft"
        >
          {(
            [
              { id: "upcoming", label: `Upcoming (${upcomingEvents.length})` },
              { id: "month", label: "Month" },
              { id: "completed", label: `Completed (${completedEvents.length})` },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
              className={`min-h-10 rounded-full px-4 text-sm font-medium transition-colors ${
                tab === t.id
                  ? "bg-rose text-media-ink"
                  : "text-muted hover:text-ink"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {tab === "upcoming" && (
        <div className="space-y-8">
          {upcomingEvents.length === 0 && pastDuePlans.length === 0 ? (
            <StateCard
              icon={CalendarHeart}
              title="Nothing on the calendar yet"
              body="Mark your birthdays, anniversary, weekend getaways, or an ordinary coffee date so you always have something to look forward to together."
              action={
                <button
                  type="button"
                  onClick={() => setSheetState({ mode: "create" })}
                  className="inline-flex min-h-11 items-center gap-2 rounded-full bg-rose px-5 text-sm font-medium text-media-ink shadow-soft"
                >
                  <Plus size={17} aria-hidden />
                  Add first moment
                </button>
              }
            />
          ) : (
            <>
              {upcomingEvents.length > 0 && (
                <ul className="space-y-3.5">
                  {upcomingEvents.map((item) => renderEventCard(item))}
                </ul>
              )}

              {pastDuePlans.length > 0 && (
                <section className="space-y-3.5">
                  <h2 className="eyebrow">Earlier plans waiting to wrap up</h2>
                  <ul className="space-y-3.5">
                    {pastDuePlans.map((item) => renderEventCard(item))}
                  </ul>
                </section>
              )}
            </>
          )}
        </div>
      )}

      {tab === "month" && (
        <div className="space-y-6">
          <MonthGrid
            viewYear={viewYear}
            viewMonth={viewMonth}
            todayYmd={today}
            selectedYmd={selectedYmd}
            cells={monthCells}
            eventsByCell={eventsByCell}
            onSelectYmd={setSelectedYmd}
            onShiftMonth={shiftMonth}
            onJumpToday={jumpToday}
          />

          <section className="space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="eyebrow">
                  {selectedYmd === today ? "Selected day · Today" : "Selected day"}
                </p>
                <h3 className="mt-0.5 font-display text-xl text-ink sm:text-2xl">
                  {formatYmdWithWeekday(selectedYmd)}
                </h3>
              </div>
              <motion.button
                whileTap={reduce ? undefined : { scale: 0.96 }}
                type="button"
                onClick={() =>
                  setSheetState({ mode: "create", initialDate: selectedYmd })
                }
                className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-ink/15 bg-field px-4 text-xs font-medium text-ink transition-colors hover:border-rose hover:text-rose"
              >
                <Plus size={14} aria-hidden />
                Add on this day
              </motion.button>
            </div>

            {selectedDayEvents.length === 0 ? (
              <div className="surface flex flex-wrap items-center justify-between gap-4 px-5 py-6">
                <div className="flex items-center gap-3.5">
                  <span className="grid size-10 shrink-0 place-items-center rounded-full bg-cream text-muted">
                    <CalendarDays size={18} aria-hidden />
                  </span>
                  <div>
                    <p className="text-sm font-medium text-ink">
                      An open page on {fmtDate(selectedYmd)}
                    </p>
                    <p className="text-xs text-muted">
                      Nothing is planned for this day yet — add a date, trip, or milestone anytime.
                    </p>
                  </div>
                </div>
              </div>
            ) : (
              <ul className="space-y-3.5">
                {selectedDayEvents.map((item) => renderEventCard(item))}
              </ul>
            )}
          </section>
        </div>
      )}

      {tab === "completed" && (
        <div className="space-y-4">
          {completedEvents.length === 0 ? (
            <StateCard
              icon={Heart}
              title="Chapters lived together will gather here"
              body="When you finish a trip, coffee date, or outing, mark it done — and connect a Memory or Place from that day."
            />
          ) : (
            <>
              <p className="text-sm text-muted">
                {completedEvents.length}{" "}
                {completedEvents.length === 1 ? "moment" : "moments"} you&apos;ve lived together.
              </p>
              <ul className="space-y-3.5">
                {completedEvents.map((item) =>
                  renderEventCard(item, { completedStyle: true }),
                )}
              </ul>
            </>
          )}
        </div>
      )}

      <Sheet
        open={sheetState !== null}
        onClose={() => setSheetState(null)}
        title={sheetState?.mode === "edit" ? "Edit moment" : "New calendar moment"}
      >
        {sheetState?.mode === "edit" && (
          <CalendarEventForm
            worldId={worldId}
            meId={meId}
            event={sheetState.event}
            linkableMemories={data.linkableMemories}
            linkablePlaces={data.linkablePlaces}
            onCancel={() => setSheetState(null)}
            onDone={() => {
              setSheetState(null);
              router.refresh();
            }}
          />
        )}
        {sheetState?.mode === "create" && (
          <CalendarEventForm
            worldId={worldId}
            meId={meId}
            initialDate={sheetState.initialDate}
            defaultTitle={sheetState.presetAnniversary ? "Our anniversary" : undefined}
            defaultCategory={sheetState.presetAnniversary ? "anniversary" : undefined}
            defaultRecurrence={sheetState.presetAnniversary ? "yearly" : undefined}
            linkableMemories={data.linkableMemories}
            linkablePlaces={data.linkablePlaces}
            onCancel={() => setSheetState(null)}
            onDone={() => {
              setSheetState(null);
              router.refresh();
            }}
          />
        )}
      </Sheet>
    </div>
  );
}
