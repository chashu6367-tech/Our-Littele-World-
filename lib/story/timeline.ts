import type { StoryEntry } from "@/types/story";

export interface StoryGroups { upcoming: StoryEntry[]; years: { year: string; items: StoryEntry[] }[] }
const cmp = (a: StoryEntry, b: StoryEntry) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.title.localeCompare(b.title) || a.key.localeCompare(b.key));

/** Dates are plain YYYY-MM-DD strings (compared as text). Today and later = "Coming up" (soonest first); everything else = the story so far (newest first, grouped by year). */
export function buildStory(entries: StoryEntry[], today: string): StoryGroups {
  const upcoming = entries.filter((e) => e.date >= today).sort(cmp);
  const past = entries.filter((e) => e.date < today).sort((a, b) => cmp(b, a));
  const years: StoryGroups["years"] = [];
  for (const e of past) {
    const y = e.date.slice(0, 4);
    const last = years[years.length - 1];
    if (last && last.year === y) last.items.push(e); else years.push({ year: y, items: [e] });
  }
  return { upcoming, years };
}
