import type { Visibility } from "./world";
export type StoryKind = "milestone" | "memory" | "dream" | "place";
export type StoryOrder = "asc" | "desc";
export type StoryFilter = "all" | StoryKind;

/** One dated moment on the Our Story timeline. Built only from rows the caller's RLS already lets them read. */
export interface StoryEntry {
  key: string; kind: StoryKind; id: string; title: string;
  /** Calendar date, YYYY-MM-DD. */
  date: string;
  /** Narrative description / note for milestones, memories, achieved dreams, or visited places. */
  description: string | null;
  visibility: Visibility; byMe: boolean;
  /** Detail page for the source item, when one exists. */
  href: string | null;
  /** Optional location text (memories & visited places). */
  location?: string | null;
  /** Private short-lived signed thumbnail URL (WebP thumb when available, never public). */
  coverUrl?: string | null;
  /** Count of attached media items (memories). */
  mediaCount?: number;
  /** Friendly creator name ("You" or partner display name). */
  creatorName?: string;
}

export interface StoryDayCluster {
  date: string;
  items: StoryEntry[];
}

export interface StoryChapter {
  year: string;
  days: StoryDayCluster[];
  count: number;
}

export interface StoryBook {
  upcoming: StoryDayCluster[];
  chapters: StoryChapter[];
}

export interface StoryData { entries: StoryEntry[]; truncated: boolean }
export interface Milestone { id: string; title: string; description: string | null; date: string; visibility: Visibility }

export interface SameDayMoment {
  key: string;
  kind: StoryKind;
  title: string;
  href: string;
  coverUrl: string | null;
  location: string | null;
}

export interface AdjacentMilestone {
  id: string;
  title: string;
  date: string;
}

export interface MilestoneDetail extends Milestone {
  byMe: boolean;
  creatorName: string;
  sameDay?: SameDayMoment[];
  previous?: AdjacentMilestone | null;
  next?: AdjacentMilestone | null;
}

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
