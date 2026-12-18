import type { UpcomingMilestone, UpcomingSourceKind } from "@/types/story";

export const UPCOMING_WINDOW_DAYS = 30;
const MS_PER_DAY = 86_400_000;

export interface AnniversaryCandidate {
  id: string;
  kind: UpcomingSourceKind;
  title: string;
  description: string | null;
  /** Original calendar date, YYYY-MM-DD. */
  originDate: string;
  byMe: boolean;
  href: string | null;
}

function parseYmd(ymd: string): { year: number; month: number; day: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(ymd);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { year, month, day };
}

function formatYmd(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function clampDayForYear(year: number, month: number, day: number): number {
  if (month === 2 && day === 29 && !isLeapYear(year)) return 28;
  return day;
}

function utcDayNumber(year: number, month: number, day: number): number {
  return Math.floor(Date.UTC(year, month - 1, day) / MS_PER_DAY);
}

/**
 * Computes the next anniversary occurrence (YYYY-MM-DD) within [0, windowDays] from `today` (YYYY-MM-DD).
 * Returns null if the original date is less than 1 year before that occurrence or falls outside the window.
 */
export function computeUpcomingAnniversary(
  originDate: string,
  today: string,
  windowDays = UPCOMING_WINDOW_DAYS,
): { nextDate: string; daysUntil: number; yearsAgo: number } | null {
  const orig = parseYmd(originDate);
  const now = parseYmd(today);
  if (!orig || !now) return null;

  const todayDayNum = utcDayNumber(now.year, now.month, now.day);

  for (const targetYear of [now.year, now.year + 1]) {
    const yearsAgo = targetYear - orig.year;
    if (yearsAgo < 1) continue;

    const targetDay = clampDayForYear(targetYear, orig.month, orig.day);
    const targetDayNum = utcDayNumber(targetYear, orig.month, targetDay);
    const daysUntil = targetDayNum - todayDayNum;

    if (daysUntil >= 0 && daysUntil <= windowDays) {
      return {
        nextDate: formatYmd(targetYear, orig.month, targetDay),
        daysUntil,
        yearsAgo,
      };
    }
  }
  return null;
}

export function buildUpcomingList(
  futureMilestones: {
    id: string;
    title: string;
    description: string | null;
    date: string;
    byMe: boolean;
  }[],
  candidates: AnniversaryCandidate[],
  today: string,
  limit = 10,
  windowDays = UPCOMING_WINDOW_DAYS,
): UpcomingMilestone[] {
  const todayParts = parseYmd(today);
  const todayDayNum = todayParts ? utcDayNumber(todayParts.year, todayParts.month, todayParts.day) : 0;

  const items: UpcomingMilestone[] = [];

  for (const m of futureMilestones) {
    if (m.date < today) continue;
    const parts = parseYmd(m.date);
    const daysUntil = parts && todayParts ? Math.max(0, utcDayNumber(parts.year, parts.month, parts.day) - todayDayNum) : 0;
    items.push({
      id: `future-milestone-${m.id}`,
      kind: "milestone",
      title: m.title,
      description: m.description,
      date: m.date,
      originDate: m.date,
      daysUntil,
      yearsAgo: null,
      byMe: m.byMe,
      href: `/world/story/${m.id}`,
    });
  }

  for (const c of candidates) {
    const ann = computeUpcomingAnniversary(c.originDate, today, windowDays);
    if (!ann) continue;
    items.push({
      id: `anniv-${c.kind}-${c.id}`,
      kind: c.kind,
      title: c.title,
      description: c.description,
      date: ann.nextDate,
      originDate: c.originDate.slice(0, 10),
      daysUntil: ann.daysUntil,
      yearsAgo: ann.yearsAgo,
      byMe: c.byMe,
      href: c.href,
    });
  }

  items.sort((a, b) =>
    a.daysUntil !== b.daysUntil
      ? a.daysUntil - b.daysUntil
      : a.date < b.date
        ? -1
        : a.date > b.date
          ? 1
          : a.title.localeCompare(b.title) || a.id.localeCompare(b.id),
  );

  return items.slice(0, limit);
}
