import type { Visibility } from "./world";
export interface JournalSummary {
  id: string;
  /** Optional: an entry may have no title. */
  title: string | null;
  /** First part of the body only; the full text is loaded on the reading page. */
  excerpt: string;
  /** Journal date, a calendar day (YYYY-MM-DD). Editable; this is the displayed and ordering date. */
  entryDate: string;
  visibility: Visibility; byMe: boolean;
}
export interface JournalDetail extends Omit<JournalSummary, "excerpt"> { body: string; creatorName: string }
export interface JournalList { entries: JournalSummary[]; /** True when the 100-entry limit was reached, so older entries are not shown. */ truncated: boolean }
