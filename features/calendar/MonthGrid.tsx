"use client";
import { Check, ChevronLeft, ChevronRight } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { getCalendarCategoryTheme } from "@/lib/calendar/categories";
import {
  formatCompactCountdown,
  formatIstTime,
  formatOrdinal,
  parseYmd,
  yearlyOccurrenceForYear,
  type MonthCell,
} from "@/lib/calendar/dates";
import type { CalendarEvent } from "@/types/calendar";

export interface CalendarGridItem {
  event: CalendarEvent;
  nextDate: string;
  daysUntil: number;
  yearCount: number | null;
}

const WEEKDAYS_FULL = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const WEEKDAYS_SHORT = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"] as const;

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

export function MonthGrid({
  viewYear,
  viewMonth,
  todayYmd,
  selectedYmd,
  cells,
  eventsByCell,
  onSelectYmd,
  onShiftMonth,
  onJumpToday,
}: {
  viewYear: number;
  viewMonth: number;
  todayYmd: string;
  selectedYmd: string;
  cells: MonthCell[];
  eventsByCell: Map<string, CalendarGridItem[]>;
  onSelectYmd: (ymd: string) => void;
  onShiftMonth: (delta: number) => void;
  onJumpToday: () => void;
}) {
  const reduce = useReducedMotion();

  const monthEventCount = cells.reduce(
    (sum, c) => (c.inMonth ? sum + (eventsByCell.get(c.ymd)?.length ?? 0) : sum),
    0,
  );

  return (
    <section className="surface p-3.5 sm:p-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 sm:mb-5">
        <div>
          <div className="flex flex-wrap items-baseline gap-2.5">
            <h2 className="font-display text-2xl text-ink sm:text-3xl">
              {MONTH_NAMES[viewMonth - 1]} {viewYear}
            </h2>
            <span className="rounded-full bg-cream px-2.5 py-0.5 text-xs font-medium text-muted">
              {monthEventCount === 0
                ? "Quiet month"
                : `${monthEventCount} ${monthEventCount === 1 ? "moment" : "moments"}`}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2">
          <motion.button
            whileTap={reduce ? undefined : { scale: 0.94 }}
            type="button"
            onClick={() => onShiftMonth(-1)}
            aria-label="Previous month"
            className="grid size-10 place-items-center rounded-full border border-ink/15 bg-field text-ink transition-colors hover:border-rose hover:text-rose"
          >
            <ChevronLeft size={18} aria-hidden />
          </motion.button>
          <motion.button
            whileTap={reduce ? undefined : { scale: 0.96 }}
            type="button"
            onClick={onJumpToday}
            className="min-h-10 rounded-full border border-ink/15 bg-field px-4 text-xs font-medium text-ink transition-colors hover:border-rose hover:text-rose"
          >
            Today
          </motion.button>
          <motion.button
            whileTap={reduce ? undefined : { scale: 0.94 }}
            type="button"
            onClick={() => onShiftMonth(1)}
            aria-label="Next month"
            className="grid size-10 place-items-center rounded-full border border-ink/15 bg-field text-ink transition-colors hover:border-rose hover:text-rose"
          >
            <ChevronRight size={18} aria-hidden />
          </motion.button>
        </div>
      </div>

      <div className="grid grid-cols-[repeat(7,minmax(0,1fr))] gap-1 text-center text-[0.68rem] text-muted sm:gap-2 sm:text-xs">
        {WEEKDAYS_FULL.map((day, idx) => (
          <div key={day} className="py-1.5 font-medium tracking-wide">
            <span className="hidden sm:inline">{day}</span>
            <span className="sm:hidden">{WEEKDAYS_SHORT[idx]}</span>
          </div>
        ))}
      </div>

      <div className="mt-1 grid grid-cols-[repeat(7,minmax(0,1fr))] gap-1 sm:gap-2">
        {cells.map((cell) => {
          const items = eventsByCell.get(cell.ymd) ?? [];
          const isToday = cell.ymd === todayYmd;
          const isSelected = cell.ymd === selectedYmd;
          const isPast = cell.ymd < todayYmd;
          const count = items.length;
          const cellParsed = parseYmd(cell.ymd);
          const single = count === 1 ? items[0] : null;
          const singleTheme = single
            ? getCalendarCategoryTheme(single.event.category)
            : null;
          const singleAllDone = single ? single.event.isCompleted : false;

          const tileStyle =
            single && singleTheme && cell.inMonth
              ? {
                  backgroundColor: singleAllDone ? undefined : singleTheme.bgVar,
                  borderColor: isSelected ? "var(--color-rose)" : singleTheme.borderVar,
                }
              : undefined;

          let tileClasses =
            "group relative flex min-h-[82px] min-w-0 flex-col justify-between overflow-hidden rounded-xl border p-1.5 text-left transition-all sm:min-h-[124px] sm:rounded-2xl sm:p-2.5 ";

          if (!cell.inMonth) {
            tileClasses +=
              "border-transparent bg-cream/25 text-muted/45 hover:border-ink/10 hover:bg-cream/45 ";
          } else if (single) {
            tileClasses += singleAllDone
              ? "border-[1.5px] bg-cream/65 text-ink/85 shadow-soft hover:border-rose/50 "
              : "border-[1.5px] text-ink shadow-soft hover:brightness-[0.98] ";
          } else if (count >= 2) {
            tileClasses +=
              "border-[1.5px] border-rose/30 bg-surface text-ink shadow-soft hover:border-rose/55 ";
          } else if (isPast) {
            tileClasses +=
              "border-ink/8 bg-cream/35 text-muted/75 hover:border-ink/20 hover:bg-cream/55 ";
          } else {
            tileClasses +=
              "border-ink/10 bg-field text-ink hover:border-ink/25 hover:bg-surface ";
          }

          if (isSelected) {
            tileClasses +=
              "ring-2 ring-rose ring-offset-1 ring-offset-surface shadow-soft border-rose ";
          } else if (isToday) {
            tileClasses += "ring-1 ring-rose/70 ";
          }

          const singleYearNum =
            single && single.event.recurrence === "yearly" && cellParsed
              ? yearlyOccurrenceForYear(single.event.eventDate, cellParsed.year)
              : null;

          const activeTileSubline = (() => {
            if (!single) return null;
            if (single.event.isCompleted) return "Done";
            if (cell.ymd === single.nextDate && single.daysUntil >= 0 && single.daysUntil <= 45) {
              return formatCompactCountdown(single.daysUntil);
            }
            if (single.event.recurrence === "yearly" && singleYearNum) {
              return `${formatOrdinal(singleYearNum)} year`;
            }
            if (single.event.eventTime) {
              return formatIstTime(single.event.eventTime)?.replace(" IST", "") ?? null;
            }
            if (single.event.recurrence === "none" && isPast) {
              return "Past";
            }
            return null;
          })();

          return (
            <motion.button
              key={cell.ymd}
              whileTap={reduce ? undefined : { scale: 0.97 }}
              type="button"
              onClick={() => onSelectYmd(cell.ymd)}
              style={tileStyle}
              aria-current={isToday ? "date" : undefined}
              aria-pressed={isSelected}
              aria-label={`${cell.ymd}${isToday ? ", Today" : ""}${
                count > 0 ? `, ${items.map((x) => x.event.title).join(", ")}` : ""
              }`}
              className={tileClasses}
            >
              {/* Top Row: Day number + Today / Year / Count indicator */}
              <div className="flex w-full items-start justify-between gap-1">
                <span
                  className={`inline-flex items-center justify-center text-[0.7rem] leading-none sm:text-xs ${
                    isToday
                      ? "rounded-full bg-rose px-1.5 py-0.5 font-semibold text-media-ink"
                      : cell.inMonth
                        ? isPast && count === 0
                          ? "font-medium text-muted/75"
                          : "font-semibold text-ink"
                        : "font-medium text-muted/45"
                  }`}
                >
                  {cell.day}
                </span>

                {count > 1 && (
                  <span className="rounded-full bg-blush px-1.5 py-0.5 text-[0.58rem] font-semibold leading-none text-rose sm:text-[0.65rem]">
                    {count}
                  </span>
                )}

                {single && singleTheme && (
                  <div className="hidden items-center gap-1 sm:flex">
                    {single.event.recurrence === "yearly" && singleYearNum && (
                      <span
                        className="rounded-full px-1.5 py-0.5 text-[0.6rem] font-semibold leading-none"
                        style={{
                          backgroundColor: "var(--color-surface)",
                          color: singleTheme.fgVar,
                        }}
                      >
                        {formatOrdinal(singleYearNum)} yr
                      </span>
                    )}
                    <span
                      className="grid size-6 shrink-0 place-items-center rounded-full border border-ink/5"
                      style={{
                        backgroundColor: "var(--color-surface)",
                        color: singleTheme.fgVar,
                      }}
                    >
                      <singleTheme.icon size={12} aria-hidden />
                    </span>
                  </div>
                )}

                {isToday && count === 0 && (
                  <span className="hidden text-[0.6rem] font-medium uppercase tracking-wider text-rose sm:inline">
                    Today
                  </span>
                )}
              </div>

              {/* Content Row: Single event */}
              {single && singleTheme && (
                <div className={`mt-1 w-full min-w-0 ${!cell.inMonth ? "opacity-60" : ""}`}>
                  {/* Desktop: full-width 2-line title + crisp countdown pill */}
                  <div className="hidden sm:block">
                    <p className="line-clamp-2 w-full break-words text-[0.76rem] font-semibold leading-snug text-ink">
                      {single.event.title}
                    </p>
                    {activeTileSubline && (
                      <p
                        suppressHydrationWarning
                        className="mt-1.5 inline-flex max-w-full items-center gap-1 rounded-full bg-surface/90 px-2 py-0.5 text-[0.68rem] font-semibold leading-tight"
                        style={{
                          color: single.event.isCompleted
                            ? "var(--color-muted)"
                            : singleTheme.fgVar,
                        }}
                      >
                        {single.event.isCompleted && <Check size={10} aria-hidden className="shrink-0" />}
                        <span className="truncate">{activeTileSubline}</span>
                      </p>
                    )}
                  </div>

                  {/* Mobile: Icon badge + concise readable 2-line label */}
                  <div className="flex flex-col items-start gap-1 sm:hidden">
                    <span
                      className="grid size-5 place-items-center rounded-full"
                      style={{
                        backgroundColor: "var(--color-surface)",
                        color: singleTheme.fgVar,
                      }}
                    >
                      <singleTheme.icon size={11} aria-hidden />
                    </span>
                    <span className="line-clamp-2 w-full break-words text-[0.58rem] font-medium leading-[1.15] text-ink">
                      {single.event.title}
                    </span>
                  </div>
                </div>
              )}

              {/* Content Row: Multiple events */}
              {count >= 2 && (
                <div className={`mt-1 w-full min-w-0 ${!cell.inMonth ? "opacity-60" : ""}`}>
                  {/* Desktop: stacked category chips + overflow indicator */}
                  <div className="hidden flex-col gap-1 sm:flex">
                    {items.slice(0, 2).map((item) => {
                      const theme = getCalendarCategoryTheme(item.event.category);
                      return (
                        <div
                          key={item.event.id}
                          className="flex items-start gap-1 rounded-lg px-1.5 py-0.5"
                          style={{
                            backgroundColor: theme.bgVar,
                          }}
                        >
                          <theme.icon
                            size={11}
                            aria-hidden
                            style={{ color: theme.fgVar, flexShrink: 0, marginTop: "2px" }}
                          />
                          <span
                            className={`min-w-0 break-words text-[0.67rem] font-medium leading-tight text-ink ${
                              count === 2 ? "line-clamp-2" : "truncate"
                            }`}
                          >
                            {item.event.title}
                          </span>
                        </div>
                      );
                    })}
                    {count > 2 && (
                      <div className="flex items-center justify-between gap-1 px-0.5">
                        <span className="text-[0.62rem] font-semibold text-rose">
                          +{count - 2} more
                        </span>
                        <span className="flex items-center gap-0.5">
                          {items.slice(2, 5).map((extra) => {
                            const et = getCalendarCategoryTheme(extra.event.category);
                            return (
                              <et.icon
                                key={extra.event.id}
                                size={10}
                                aria-hidden
                                style={{ color: et.fgVar }}
                              />
                            );
                          })}
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Mobile: multiple distinct category icon chips + count label */}
                  <div className="flex flex-col items-start gap-1 sm:hidden">
                    <div className="flex flex-wrap items-center gap-0.5">
                      {items.slice(0, 3).map((item) => {
                        const theme = getCalendarCategoryTheme(item.event.category);
                        return (
                          <span
                            key={item.event.id}
                            className="grid size-4 place-items-center rounded-full"
                            style={{
                              backgroundColor: theme.bgVar,
                              color: theme.fgVar,
                            }}
                          >
                            <theme.icon size={9} aria-hidden />
                          </span>
                        );
                      })}
                    </div>
                    <span className="w-full truncate text-[0.58rem] font-medium leading-tight text-muted">
                      {count} moments
                    </span>
                  </div>
                </div>
              )}
            </motion.button>
          );
        })}
      </div>
    </section>
  );
}
