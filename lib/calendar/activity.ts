import type {
  CalendarActivityAction,
  CalendarActivityActorType,
  CalendarActivityFieldDiff,
  CalendarActivityFieldKey,
  CalendarActivityItem,
  CalendarCategory,
  CalendarEvent,
  CalendarRecurrence,
  FormattedCalendarFieldChange,
} from "../../types/calendar";

const CATEGORY_LABELS: Record<CalendarCategory, string> = {
  birthday: "Birthday",
  anniversary: "Anniversary",
  occasion: "Special Occasion",
  trip: "Trip",
  date: "Date",
  outing: "Outing",
  activity: "Activity",
};

const RECURRENCE_LABELS: Record<CalendarRecurrence, string> = {
  none: "One-time",
  yearly: "Yearly",
};

const ACTION_LABELS: Record<CalendarActivityAction, string> = {
  created: "Created",
  edited: "Edited",
  completed: "Completed",
  reopened: "Reopened",
  deleted: "Deleted",
  restored: "Restored",
};

const FIELD_ORDER: readonly CalendarActivityFieldKey[] = [
  "title",
  "category",
  "event_date",
  "event_time",
  "recurrence",
  "location_text",
  "description",
  "linked_memory_id",
  "linked_place_id",
];

const FIELD_LABELS: Record<CalendarActivityFieldKey, string> = {
  title: "Title",
  description: "Note",
  location_text: "Location",
  category: "Category",
  event_date: "Date",
  event_time: "Time",
  recurrence: "Repeat",
  linked_memory_id: "Linked memory",
  linked_place_id: "Linked place",
};

export interface CalendarActivityRefs {
  memories?: ReadonlyMap<string, string>;
  places?: ReadonlyMap<string, string>;
}

export type RawCalendarChangedFields = Partial<
  Record<CalendarActivityFieldKey, CalendarActivityFieldDiff>
> | null;

export function resolvePartnerLabel(
  actorId: string | null | undefined,
  actorType: CalendarActivityActorType,
  partnerLabels: Readonly<Record<string, string>>,
  snapshotLabel?: string | null,
): string {
  if (actorType === "system") return "System";
  if (actorId) {
    const mapped = partnerLabels[actorId];
    if (typeof mapped === "string" && mapped.trim().length > 0) {
      return mapped.trim();
    }
  }
  if (typeof snapshotLabel === "string" && snapshotLabel.trim().length > 0) {
    return snapshotLabel.trim();
  }
  return "Partner";
}

export function formatCalendarActionLabel(action: CalendarActivityAction): string {
  return ACTION_LABELS[action] ?? "Edited";
}

export function sortCalendarActivityDesc<
  T extends Pick<CalendarActivityItem, "id" | "seq" | "createdAt">,
>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => {
    if (a.seq !== b.seq) return b.seq - a.seq;
    if (a.createdAt !== b.createdAt) {
      return a.createdAt < b.createdAt ? 1 : -1;
    }
    return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
  });
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

export function collectLinkedIdsFromRawChanges(
  changedFieldsList: readonly (RawCalendarChangedFields | undefined)[],
): { memoryIds: string[]; placeIds: string[] } {
  const memorySet = new Set<string>();
  const placeSet = new Set<string>();

  for (const fields of changedFieldsList) {
    if (!fields) continue;

    const memDiff = fields.linked_memory_id;
    if (memDiff) {
      if (isNonEmptyString(memDiff.from)) memorySet.add(memDiff.from.trim());
      if (isNonEmptyString(memDiff.to)) memorySet.add(memDiff.to.trim());
    }

    const placeDiff = fields.linked_place_id;
    if (placeDiff) {
      if (isNonEmptyString(placeDiff.from)) placeSet.add(placeDiff.from.trim());
      if (isNonEmptyString(placeDiff.to)) placeSet.add(placeDiff.to.trim());
    }
  }

  return {
    memoryIds: Array.from(memorySet),
    placeIds: Array.from(placeSet),
  };
}

function formatYmdAsDmy(value: unknown): string {
  if (!isNonEmptyString(value)) return "None";
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!m) return "Invalid date";
  return `${m[3]}/${m[2]}/${m[1]}`;
}

function formatPgTime(value: unknown): string {
  if (!isNonEmptyString(value)) return "None";
  const m = /^(\d{2}):(\d{2})(?::\d{2})?$/.exec(value.trim());
  if (!m) return "None";
  const hours = Number(m[1]);
  const minutes = Number(m[2]);
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return "None";
  const period = hours >= 12 ? "PM" : "AM";
  const h12 = hours % 12 === 0 ? 12 : hours % 12;
  return `${h12}:${String(minutes).padStart(2, "0")} ${period}`;
}

function formatTextValue(value: unknown): string {
  if (!isNonEmptyString(value)) return "None";
  const trimmed = value.trim().replace(/\s+/g, " ");
  if (trimmed.length <= 120) return trimmed;
  return `${trimmed.slice(0, 117)}…`;
}

function formatLinkedTitle(
  value: unknown,
  map: ReadonlyMap<string, string> | undefined,
  unavailableLabel: string,
): string {
  if (!isNonEmptyString(value)) return "None";
  const title = map?.get(value.trim());
  if (typeof title === "string" && title.trim().length > 0) {
    return title.trim();
  }
  return unavailableLabel;
}

function formatFieldValue(
  key: CalendarActivityFieldKey,
  value: unknown,
  refs?: CalendarActivityRefs,
): string {
  switch (key) {
    case "title":
    case "description":
    case "location_text":
      return formatTextValue(value);
    case "category": {
      if (!isNonEmptyString(value)) return "None";
      return CATEGORY_LABELS[value as CalendarCategory] ?? "Other";
    }
    case "event_date":
      return formatYmdAsDmy(value);
    case "event_time":
      return formatPgTime(value);
    case "recurrence": {
      if (!isNonEmptyString(value)) return "None";
      return RECURRENCE_LABELS[value as CalendarRecurrence] ?? "One-time";
    }
    case "linked_memory_id":
      return formatLinkedTitle(value, refs?.memories, "Unavailable/private memory");
    case "linked_place_id":
      return formatLinkedTitle(value, refs?.places, "Unavailable/private place");
  }
}

export function formatCalendarFieldChanges(
  changedFields: RawCalendarChangedFields | undefined,
  refs?: CalendarActivityRefs,
): FormattedCalendarFieldChange[] {
  if (!changedFields || typeof changedFields !== "object") return [];

  const result: FormattedCalendarFieldChange[] = [];
  for (const key of FIELD_ORDER) {
    const diff = changedFields[key];
    if (!diff || typeof diff !== "object") continue;
    result.push({
      key,
      label: FIELD_LABELS[key],
      fromText: formatFieldValue(key, diff.from, refs),
      toText: formatFieldValue(key, diff.to, refs),
    });
  }
  return result;
}

export interface EventAttributionLine {
  kind: "created" | "updated" | "completed";
  label: string;
  actor: string;
  isoTimestamp: string;
  formattedTimestamp: string;
}

export function buildEventAttributionSummary(
  event: Pick<
    CalendarEvent,
    | "creatorName"
    | "createdAt"
    | "lastUpdatedByName"
    | "lastUpdatedAt"
    | "isCompleted"
    | "completedByName"
    | "completedAt"
    | "recurrence"
  >,
  formatDateTime: (iso: string | null | undefined) => string,
): EventAttributionLine[] {
  const lines: EventAttributionLine[] = [];

  if (event.createdAt) {
    lines.push({
      kind: "created",
      label: "Added by",
      actor: event.creatorName || "Partner",
      isoTimestamp: event.createdAt,
      formattedTimestamp: formatDateTime(event.createdAt),
    });
  }

  if (event.lastUpdatedAt && event.lastUpdatedByName) {
    lines.push({
      kind: "updated",
      label: "Last updated by",
      actor: event.lastUpdatedByName,
      isoTimestamp: event.lastUpdatedAt,
      formattedTimestamp: formatDateTime(event.lastUpdatedAt),
    });
  }

  if (event.recurrence === "none" && event.isCompleted && event.completedAt) {
    lines.push({
      kind: "completed",
      label: "Completed by",
      actor: event.completedByName || "Partner",
      isoTimestamp: event.completedAt,
      formattedTimestamp: formatDateTime(event.completedAt),
    });
  }

  return lines;
}
