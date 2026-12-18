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
  /** Detail page for the source item, when one exists. */
  href: string | null;
}
export interface StoryData { entries: StoryEntry[]; truncated: boolean }
export interface Milestone { id: string; title: string; description: string | null; date: string; visibility: Visibility }
export interface MilestoneDetail extends Milestone { byMe: boolean; creatorName: string }
export type UpcomingSourceKind = StoryKind | "letter" | "handwritten" | "anniversary";

/** A shared milestone ahead or an upcoming anniversary of a shared moment, for the Us page. */
export interface UpcomingMilestone {
  id: string;
  kind: UpcomingSourceKind;
  title: string;
  description: string | null;
  /** Next upcoming occurrence date, YYYY-MM-DD. */
  date: string;
  /** Original date of the memory/letter/milestone, YYYY-MM-DD. */
  originDate: string;
  daysUntil: number;
  /** Non-null when this item is an anniversary from 1+ years ago. */
  yearsAgo: number | null;
  byMe: boolean;
  href: string | null;
}
