import type { Visibility } from "./world";
export type StoryKind = "milestone" | "memory" | "dream" | "place";
/** One dated moment on the Our Story timeline. Built only from rows the caller's RLS already lets them read. */
export interface StoryEntry {
  key: string; kind: StoryKind; id: string; title: string;
  /** Calendar date, YYYY-MM-DD. */
  date: string;
  /** Milestones only (used by the edit form). */
  description: string | null;
  visibility: Visibility; byMe: boolean;
  /** Detail page for the source item, when one exists. Milestones are edited in place. */
  href: string | null;
}
export interface StoryData { entries: StoryEntry[]; truncated: boolean }
export interface Milestone { id: string; title: string; description: string | null; date: string; visibility: Visibility }
/** A shared milestone still ahead, for the Us page. */
export interface UpcomingMilestone { id: string; title: string; description: string | null; date: string; byMe: boolean }
