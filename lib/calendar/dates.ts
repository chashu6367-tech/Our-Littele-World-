import type { CalendarCategory, CalendarEvent, CalendarRecurrence } from "@/types/calendar";

const MS_PER_DAY = 86_400_000;

export const YEARLY_ELIGIBLE_CATEGORIES: readonly CalendarCategory[] = [
  "birthday",
  "anniversary",
  "occasion",
];

export const CALENDAR_CATEGORY_META: Record<
  CalendarCategory,
  { label: string; group: "important" | "plan" }
> = {
  birthday: { label: "Birthday", group: "important" },
  anniversary: { label: "Anniversary", group: "important" },
  occasion: { label: "Special occasion", group: "important" },
  trip: { label: "Trip", group: "plan" },
  date: { label: "Date", group: "plan" },
  outing: { label: "Outing", group: "plan" },
  activity: { label: "Activity", group: "plan" },
};

export function isYearlyAllowedCategory(category: CalendarCategory): boolean {
  return (YEARLY_ELIGIBLE_CATEGORIES as readonly string[]).includes(category);
}

/** Current calendar date (YYYY-MM-DD) in Asia/Kolkata (IST). */
export function todayIst(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

export function parseYmd(ymd: string): { year: number; month: number; day: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const d = new Date(Date.UTC(year, month - 1, day));
  if (
    d.getUTCFullYear() !== year ||
    d.getUTCMonth() + 1 !== month ||
    d.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

export function formatYmd(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** Converts canonical YYYY-MM-DD into user-facing DD/MM/YYYY without timezone shifts. */
export function formatYmdToDmy(ymd: string): string {
  const p = parseYmd(ymd);
  if (!p) return "";
  return `${String(p.day).padStart(2, "0")}/${String(p.month).padStart(2, "0")}/${String(p.year).padStart(4, "0")}`;
}

/** Parses DD/MM/YYYY (or DD-MM-YYYY) strictly into canonical YYYY-MM-DD, rejecting invalid calendar days. */
export function parseDmyToYmd(input: string): string | null {
  const m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(input.trim());
  if (!m) return null;
  const day = Number(m[1]);
  const month = Number(m[2]);
  const year = Number(m[3]);
  if (year < 1900 || year > 2100) return null;
  const candidate = formatYmd(year, month, day);
  return parseYmd(candidate) ? candidate : null;
}

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function clampMonthDay(year: number, month: number, day: number): number {
  if (month === 2 && day === 29 && !isLeapYear(year)) return 28;
  return day;
}

export function utcDayNumber(year: number, month: number, day: number): number {
  return Math.floor(Date.UTC(year, month - 1, day) / MS_PER_DAY);
}

export function diffDaysYmd(fromYmd: string, toYmd: string): number {
  const a = parseYmd(fromYmd);
  const b = parseYmd(toYmd);
  if (!a || !b) return 0;
  return utcDayNumber(b.year, b.month, b.day) - utcDayNumber(a.year, a.month, a.day);
}

/**
 * Computes the next active occurrence for an event relative to `todayYmd` (Asia/Kolkata).
 * Yearly events clamp Feb 29 to Feb 28 in non-leap years and automatically advance after passing.
 */
export function computeNextOccurrence(
  eventDate: string,
  recurrence: CalendarRecurrence,
  todayYmd: string,
): { nextDate: string; daysUntil: number; yearCount: number | null } {
  const orig = parseYmd(eventDate);
  const now = parseYmd(todayYmd);
  if (!orig || !now) {
    return { nextDate: eventDate, daysUntil: 0, yearCount: null };
  }

  if (recurrence === "none") {
    return {
      nextDate: eventDate,
      daysUntil: utcDayNumber(orig.year, orig.month, orig.day) - utcDayNumber(now.year, now.month, now.day),
      yearCount: null,
    };
  }

  const todayNum = utcDayNumber(now.year, now.month, now.day);
  const startYear = Math.max(now.year, orig.year);

  for (const targetYear of [startYear, startYear + 1]) {
    const day = clampMonthDay(targetYear, orig.month, orig.day);
    const targetNum = utcDayNumber(targetYear, orig.month, day);
    const daysUntil = targetNum - todayNum;
    if (daysUntil >= 0) {
      const diff = targetYear - orig.year;
      return {
        nextDate: formatYmd(targetYear, orig.month, day),
        daysUntil,
        yearCount: diff >= 1 ? diff : null,
      };
    }
  }

  return { nextDate: eventDate, daysUntil: 0, yearCount: null };
}

/** Exact UTC epoch ms for a date (+ optional HH:MM[:SS]) interpreted in Asia/Kolkata (+05:30). */
export function istInstantMs(dateYmd: string, timeHm: string | null): number {
  const t = timeHm ? (timeHm.length === 5 ? `${timeHm}:00` : timeHm.slice(0, 8)) : "00:00:00";
  return Date.parse(`${dateYmd}T${t}+05:30`);
}

export function formatIstTime(timeHm: string | null): string | null {
  if (!timeHm) return null;
  const m = /^(\d{2}):(\d{2})/.exec(timeHm);
  if (!m) return null;
  const h24 = Number(m[1]);
  const min = m[2];
  const suffix = h24 >= 12 ? "PM" : "AM";
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${min} ${suffix} IST`;
}

export function formatOrdinal(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  switch (n % 10) {
    case 1:
      return `${n}st`;
    case 2:
      return `${n}nd`;
    case 3:
      return `${n}rd`;
    default:
      return `${n}th`;
  }
}

export function formatCountdownLabel(
  daysUntil: number,
  nextDate: string,
  eventTime: string | null,
  nowMs: number,
): string {
  if (daysUntil < 0) {
    return daysUntil === -1 ? "Yesterday" : `${Math.abs(daysUntil)} days ago`;
  }
  if (daysUntil === 0) {
    if (!eventTime) return "Today";
    const targetMs = istInstantMs(nextDate, eventTime);
    const diffMs = targetMs - nowMs;
    if (diffMs <= -60_000) return "Earlier today";
    if (diffMs <= 60_000) return "Starting now";
    const totalMin = Math.ceil(diffMs / 60_000);
    const hrs = Math.floor(totalMin / 60);
    const mins = totalMin % 60;
    if (hrs > 0) return mins > 0 ? `In ${hrs}h ${mins}m` : `In ${hrs}h`;
    return `In ${mins}m`;
  }
  if (daysUntil === 1) return "Tomorrow";
  return `In ${daysUntil} days`;
}

export interface MonthCell {
  ymd: string;
  day: number;
  inMonth: boolean;
}

export function buildMonthGrid(year: number, month1to12: number): MonthCell[] {
  const firstDow = new Date(Date.UTC(year, month1to12 - 1, 1)).getUTCDay(); // 0 = Sun
  const daysInMonth = new Date(Date.UTC(year, month1to12, 0)).getUTCDate();
  const prevDays = new Date(Date.UTC(year, month1to12 - 1, 0)).getUTCDate();
  const prevYear = month1to12 === 1 ? year - 1 : year;
  const prevMonth = month1to12 === 1 ? 12 : month1to12 - 1;
  const nextYear = month1to12 === 12 ? year + 1 : year;
  const nextMonth = month1to12 === 12 ? 1 : month1to12 + 1;

  const cells: MonthCell[] = [];
  for (let i = firstDow - 1; i >= 0; i--) {
    const day = prevDays - i;
    cells.push({ ymd: formatYmd(prevYear, prevMonth, day), day, inMonth: false });
  }
  for (let day = 1; day <= daysInMonth; day++) {
    cells.push({ ymd: formatYmd(year, month1to12, day), day, inMonth: true });
  }
  const totalCells = cells.length <= 35 ? 35 : 42;
  let nextDay = 1;
  while (cells.length < totalCells) {
    cells.push({ ymd: formatYmd(nextYear, nextMonth, nextDay), day: nextDay, inMonth: false });
    nextDay++;
  }
  return cells;
}

export function formatCompactCountdown(daysUntil: number): string | null {
  if (daysUntil < 0) return null;
  if (daysUntil === 0) return "Today!";
  if (daysUntil === 1) return "Tomorrow";
  return `${daysUntil} days left`;
}

export function yearlyOccurrenceForYear(
  eventDate: string,
  targetYear: number,
): number | null {
  const orig = parseYmd(eventDate);
  if (!orig) return null;
  const diff = targetYear - orig.year;
  return diff >= 1 ? diff : null;
}

export function formatYearlyOccurrenceLabel(
  category: CalendarCategory,
  yearCount: number | null,
): string {
  if (yearCount === null || yearCount < 1) return "Yearly";
  if (category === "anniversary") return `${formatOrdinal(yearCount)} anniversary`;
  if (category === "birthday") return `${formatOrdinal(yearCount)} birthday`;
  return `${formatOrdinal(yearCount)} year`;
}

export function formatYmdWithWeekday(ymd: string): string {
  const p = parseYmd(ymd);
  if (!p) return ymd;
  return new Date(Date.UTC(p.year, p.month - 1, p.day)).toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function eventMatchesYmd(event: Pick<CalendarEvent, "eventDate" | "recurrence">, ymd: string): boolean {
  if (event.recurrence === "none") return event.eventDate === ymd;
  const orig = parseYmd(event.eventDate);
  const cell = parseYmd(ymd);
  if (!orig || !cell || cell.year < orig.year) return false;
  return cell.month === orig.month && cell.day === clampMonthDay(cell.year, orig.month, orig.day);
}

const istDateTimeFormatter = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

export function formatIstDateTime(iso: string | null | undefined): string {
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
