import type {
  AdjacentMilestone,
  StoryBook,
  StoryChapter,
  StoryDayCluster,
  StoryEntry,
  StoryFilter,
  StoryKind,
  StoryOrder,
} from "@/types/story";

export interface StoryGroups { upcoming: StoryEntry[]; years: { year: string; items: StoryEntry[] }[] }

export const KIND_PRIORITY: Record<StoryKind, number> = {
  milestone: 0,
  memory: 1,
  place: 2,
  dream: 3,
};

const cmpAsc = (a: StoryEntry, b: StoryEntry) =>
  a.date < b.date
    ? -1
    : a.date > b.date
      ? 1
      : KIND_PRIORITY[a.kind] - KIND_PRIORITY[b.kind]
        || a.title.localeCompare(b.title)
        || a.key.localeCompare(b.key);

const cmpSameDay = (a: StoryEntry, b: StoryEntry) =>
  KIND_PRIORITY[a.kind] - KIND_PRIORITY[b.kind]
  || a.title.localeCompare(b.title)
  || a.key.localeCompare(b.key);

const istFmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kolkata",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** Converts an ISO timestamp into its Asia/Kolkata YYYY-MM-DD calendar date. Plain YYYY-MM-DD strings stay untouched. */
export function isoToIstYmd(value: string): string {
  const trimmed = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return trimmed.slice(0, 10);
  return istFmt.format(parsed);
}

/** Filters entries without altering or hiding duplicate-dated records. */
export function filterStoryEntries(entries: StoryEntry[], filter: StoryFilter): StoryEntry[] {
  if (filter === "all") return entries;
  return entries.filter((e) => e.kind === filter);
}

/** Counts entries across all Story kinds for filter chips and chapter headers. */
export function countEntriesByKind(entries: StoryEntry[]): Record<StoryFilter, number> {
  const counts: Record<StoryFilter, number> = { all: entries.length, milestone: 0, memory: 0, place: 0, dream: 0 };
  for (const e of entries) counts[e.kind] += 1;
  return counts;
}

/** Groups entries sharing an exact YYYY-MM-DD date while preserving every source record. */
export function clusterByDay(entries: StoryEntry[], order: StoryOrder): StoryDayCluster[] {
  const byDate = new Map<string, StoryEntry[]>();
  for (const e of entries) {
    const list = byDate.get(e.date);
    if (list) list.push(e);
    else byDate.set(e.date, [e]);
  }
  const dates = [...byDate.keys()].sort((a, b) => (order === "asc" ? a.localeCompare(b) : b.localeCompare(a)));
  return dates.map((date) => ({
    date,
    items: byDate.get(date)!.slice().sort(cmpSameDay),
  }));
}

/**
 * Dates are plain YYYY-MM-DD strings (compared as text).
 * Today and later = "Coming up" (soonest first); everything before today = past story (newest first, grouped by year).
 */
export function buildStory(entries: StoryEntry[], today: string): StoryGroups {
  const upcoming = entries.filter((e) => e.date >= today).sort(cmpAsc);
  const past = entries.filter((e) => e.date < today).sort((a, b) => cmpAsc(b, a));
  const years: StoryGroups["years"] = [];
  for (const e of past) {
    const y = e.date.slice(0, 4);
    const last = years[years.length - 1];
    if (last && last.year === y) last.items.push(e); else years.push({ year: y, items: [e] });
  }
  return { upcoming, years };
}

/**
 * Interactive memory-book grouping with configurable chronological direction (`asc` = First day -> Today, `desc` = Latest first),
 * non-destructive same-day clustering, and kind filtering.
 */
export function buildStoryBook(
  entries: StoryEntry[],
  today: string,
  options: { order?: StoryOrder; filter?: StoryFilter } = {},
): StoryBook {
  const order = options.order ?? "asc";
  const filter = options.filter ?? "all";
  const filtered = filterStoryEntries(entries, filter);

  const upcomingItems = filtered.filter((e) => e.date >= today);
  const upcoming = clusterByDay(upcomingItems, "asc");

  const pastItems = filtered.filter((e) => e.date < today);
  const byYear = new Map<string, StoryEntry[]>();
  for (const e of pastItems) {
    const year = e.date.slice(0, 4);
    const bucket = byYear.get(year);
    if (bucket) bucket.push(e);
    else byYear.set(year, [e]);
  }

  const years = [...byYear.keys()].sort((a, b) => (order === "asc" ? a.localeCompare(b) : b.localeCompare(a)));
  const chapters: StoryChapter[] = years.map((year) => {
    const items = byYear.get(year)!;
    return {
      year,
      days: clusterByDay(items, order),
      count: items.length,
    };
  });

  return { upcoming, chapters };
}

/** Finds chronological previous/next milestones relative to `currentId`. */
export function findAdjacentMilestones(
  milestones: AdjacentMilestone[],
  currentId: string,
): { previous: AdjacentMilestone | null; next: AdjacentMilestone | null } {
  const sorted = milestones.slice().sort((a, b) =>
    a.date < b.date ? -1 : a.date > b.date ? 1 : a.title.localeCompare(b.title) || a.id.localeCompare(b.id),
  );
  const idx = sorted.findIndex((m) => m.id === currentId);
  if (idx === -1) return { previous: null, next: null };
  return {
    previous: idx > 0 ? sorted[idx - 1] : null,
    next: idx < sorted.length - 1 ? sorted[idx + 1] : null,
  };
}
