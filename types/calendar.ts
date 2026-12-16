export type CalendarCategory =
  | "birthday"
  | "anniversary"
  | "occasion"
  | "trip"
  | "date"
  | "outing"
  | "activity";

export type CalendarRecurrence = "none" | "yearly";

export interface LinkedMemoryRef {
  id: string;
  title: string;
  date: string | null;
}

export interface LinkedPlaceRef {
  id: string;
  name: string;
  locationText: string | null;
}

export interface CalendarEvent {
  id: string;
  title: string;
  description: string | null;
  locationText: string | null;
  category: CalendarCategory;
  /** YYYY-MM-DD */
  eventDate: string;
  /** HH:MM:SS or null (interpreted in Asia/Kolkata) */
  eventTime: string | null;
  recurrence: CalendarRecurrence;
  isCompleted: boolean;
  completedAt: string | null;
  completedBy: string | null;
  completedByName: string | null;
  linkedMemoryId: string | null;
  linkedPlaceId: string | null;
  linkedMemory: LinkedMemoryRef | null;
  linkedPlace: LinkedPlaceRef | null;
  byMe: boolean;
  creatorName: string;
  createdAt: string;
  updatedAt: string;
  updatedBy: string | null;
  lastUpdatedByName: string | null;
  lastUpdatedAt: string | null;
  activity: CalendarActivityItem[];
}

export type CalendarActivityAction =
  | "created"
  | "edited"
  | "completed"
  | "reopened"
  | "deleted"
  | "restored";

export type CalendarActivityActorType = "partner" | "system";

export type CalendarActivityFieldKey =
  | "title"
  | "description"
  | "location_text"
  | "category"
  | "event_date"
  | "event_time"
  | "recurrence"
  | "linked_memory_id"
  | "linked_place_id";

export interface CalendarActivityFieldDiff {
  from: unknown;
  to: unknown;
}

export interface FormattedCalendarFieldChange {
  key: CalendarActivityFieldKey;
  label: string;
  fromText: string;
  toText: string;
}

export interface CalendarActivityItem {
  id: string;
  seq: number;
  eventId: string;
  action: CalendarActivityAction;
  actorId: string | null;
  actorType: CalendarActivityActorType;
  actorLabel: string;
  changes: FormattedCalendarFieldChange[];
  createdAt: string;
}

export interface CalendarPageData {
  events: CalendarEvent[];
  linkableMemories: LinkedMemoryRef[];
  linkablePlaces: LinkedPlaceRef[];
  relationshipStartDate: string | null;
}
