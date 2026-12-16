import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import {
  collectLinkedIdsFromRawChanges,
  formatCalendarFieldChanges,
  resolvePartnerLabel,
  sortCalendarActivityDesc,
  type RawCalendarChangedFields,
} from "@/lib/calendar/activity";
import type {
  CalendarActivityAction,
  CalendarActivityActorType,
  CalendarActivityItem,
  CalendarCategory,
  CalendarEvent,
  CalendarPageData,
  CalendarRecurrence,
  LinkedMemoryRef,
  LinkedPlaceRef,
} from "@/types/calendar";

type EventRow = {
  id: string;
  title: string;
  description: string | null;
  location_text: string | null;
  category: CalendarCategory;
  event_date: string;
  event_time: string | null;
  recurrence: CalendarRecurrence;
  is_completed: boolean;
  completed_at: string | null;
  completed_by: string | null;
  linked_memory_id: string | null;
  linked_place_id: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
  updated_by: string | null;
};

type ActivityRow = {
  id: string;
  seq: number;
  event_id: string;
  actor_id: string | null;
  actor_type: CalendarActivityActorType;
  actor_label: string;
  action: CalendarActivityAction;
  changed_fields: RawCalendarChangedFields;
  created_at: string;
};

type MemoryRow = { id: string; title: string; memory_date: string | null };
type PlaceRow = { id: string; name: string; location_text: string | null };
type PartnerLabelRow = { user_id: string; canonical_label: string };

/** Loads shared calendar events, activity history, partner labels, and linkable shared memories & places. */
export const getCalendarData = cache(
  async (
    meId: string,
    worldId: string,
    relationshipStartDate: string | null,
  ): Promise<CalendarPageData> => {
    const supabase = await createClient();

    const [eventsRes, memoriesRes, placesRes, activityRes] = await Promise.all([
      supabase
        .from("calendar_events")
        .select(
          "id, title, description, location_text, category, event_date, event_time, recurrence, is_completed, completed_at, completed_by, linked_memory_id, linked_place_id, created_by, created_at, updated_at, updated_by",
        )
        .eq("world_id", worldId)
        .is("deleted_at", null)
        .order("event_date", { ascending: true })
        .order("created_at", { ascending: false })
        .returns<EventRow[]>(),
      supabase
        .from("memories")
        .select("id, title, memory_date")
        .eq("world_id", worldId)
        .eq("visibility", "shared")
        .is("deleted_at", null)
        .order("memory_date", { ascending: false, nullsFirst: false })
        .order("created_at", { ascending: false })
        .limit(120)
        .returns<MemoryRow[]>(),
      supabase
        .from("places")
        .select("id, name, location_text")
        .eq("world_id", worldId)
        .eq("visibility", "shared")
        .is("deleted_at", null)
        .order("created_at", { ascending: false })
        .limit(120)
        .returns<PlaceRow[]>(),
      supabase
        .from("calendar_event_activity")
        .select(
          "id, seq, event_id, actor_id, actor_type, actor_label, action, changed_fields, created_at",
        )
        .eq("world_id", worldId)
        .order("seq", { ascending: false })
        .returns<ActivityRow[]>(),
    ]);

    if (eventsRes.error || activityRes.error) {
      throw new Error("Calendar lookup failed");
    }

    const rows = eventsRes.data ?? [];
    const liveEventIdSet = new Set(rows.map((r) => r.id));
    const liveActivityRows = (activityRes.data ?? []).filter((a) =>
      liveEventIdSet.has(a.event_id),
    );

    const memoryMap = new Map<string, LinkedMemoryRef>();
    for (const m of memoriesRes.data ?? []) {
      memoryMap.set(m.id, { id: m.id, title: m.title, date: m.memory_date });
    }

    const placeMap = new Map<string, LinkedPlaceRef>();
    for (const p of placesRes.data ?? []) {
      placeMap.set(p.id, { id: p.id, name: p.name, locationText: p.location_text });
    }

    const historyRefIds = collectLinkedIdsFromRawChanges(
      liveActivityRows.map((a) => a.changed_fields),
    );

    const missingMemoryIds = Array.from(
      new Set([
        ...rows
          .map((r) => r.linked_memory_id)
          .filter((id): id is string => !!id && !memoryMap.has(id)),
        ...historyRefIds.memoryIds.filter((id) => !memoryMap.has(id)),
      ]),
    );
    const missingPlaceIds = Array.from(
      new Set([
        ...rows
          .map((r) => r.linked_place_id)
          .filter((id): id is string => !!id && !placeMap.has(id)),
        ...historyRefIds.placeIds.filter((id) => !placeMap.has(id)),
      ]),
    );

    const labelUserIds = Array.from(
      new Set([
        ...rows
          .flatMap((r) => [r.created_by, r.updated_by, r.completed_by])
          .filter((id): id is string => !!id),
        ...liveActivityRows
          .map((a) => a.actor_id)
          .filter((id): id is string => !!id),
      ]),
    );

    const [extraMemRes, extraPlaceRes, labelsRes] = await Promise.all([
      missingMemoryIds.length > 0
        ? supabase
            .from("memories")
            .select("id, title, memory_date")
            .eq("world_id", worldId)
            .eq("visibility", "shared")
            .is("deleted_at", null)
            .in("id", missingMemoryIds)
            .returns<MemoryRow[]>()
        : Promise.resolve({ data: [] as MemoryRow[] }),
      missingPlaceIds.length > 0
        ? supabase
            .from("places")
            .select("id, name, location_text")
            .eq("world_id", worldId)
            .eq("visibility", "shared")
            .is("deleted_at", null)
            .in("id", missingPlaceIds)
            .returns<PlaceRow[]>()
        : Promise.resolve({ data: [] as PlaceRow[] }),
      labelUserIds.length > 0
        ? supabase.rpc("get_world_partner_labels", {
            p_world_id: worldId,
            p_user_ids: labelUserIds,
          })
        : Promise.resolve({ data: [] as PartnerLabelRow[], error: null }),
    ]);

    for (const m of extraMemRes.data ?? []) {
      memoryMap.set(m.id, { id: m.id, title: m.title, date: m.memory_date });
    }
    for (const p of extraPlaceRes.data ?? []) {
      placeMap.set(p.id, { id: p.id, name: p.name, locationText: p.location_text });
    }

    const memoryTitles = new Map<string, string>();
    for (const [id, m] of memoryMap) {
      memoryTitles.set(id, m.title);
    }
    const placeTitles = new Map<string, string>();
    for (const [id, p] of placeMap) {
      placeTitles.set(id, p.name);
    }

    const partnerLabels: Record<string, string> = {};
    if (!labelsRes.error && Array.isArray(labelsRes.data)) {
      for (const row of labelsRes.data as PartnerLabelRow[]) {
        if (row.user_id && row.canonical_label) {
          partnerLabels[row.user_id] = row.canonical_label;
        }
      }
    }

    const activityByEventId = new Map<string, CalendarActivityItem[]>();
    for (const row of liveActivityRows) {
      const resolvedLabel = resolvePartnerLabel(
        row.actor_id,
        row.actor_type,
        partnerLabels,
        row.actor_label,
      );
      const item: CalendarActivityItem = {
        id: row.id,
        seq: Number(row.seq),
        eventId: row.event_id,
        action: row.action,
        actorId: row.actor_id,
        actorType: row.actor_type,
        actorLabel: resolvedLabel,
        changes: formatCalendarFieldChanges(row.changed_fields, {
          memories: memoryTitles,
          places: placeTitles,
        }),
        createdAt: row.created_at,
      };
      const existing = activityByEventId.get(row.event_id);
      if (existing) {
        existing.push(item);
      } else {
        activityByEventId.set(row.event_id, [item]);
      }
    }

    const events: CalendarEvent[] = rows.map((r) => {
      const sortedActivity = sortCalendarActivityDesc(activityByEventId.get(r.id) ?? []);
      const createdActivity = sortedActivity.find((a) => a.action === "created");
      const completedActivity = r.completed_by
        ? sortedActivity.find(
            (a) => a.action === "completed" && a.actorId === r.completed_by,
          )
        : undefined;
      const latestMeaningful = sortedActivity.find((a) => a.action !== "created");

      const creatorName = resolvePartnerLabel(
        r.created_by,
        "partner",
        partnerLabels,
        createdActivity?.actorLabel,
      );
      const completedByName = r.completed_by
        ? resolvePartnerLabel(
            r.completed_by,
            "partner",
            partnerLabels,
            completedActivity?.actorLabel,
          )
        : null;

      let lastUpdatedByName: string | null = null;
      let lastUpdatedAt: string | null = null;
      if (r.updated_by) {
        lastUpdatedByName = resolvePartnerLabel(r.updated_by, "partner", partnerLabels);
        lastUpdatedAt = r.updated_at;
      } else if (latestMeaningful?.actorType === "system") {
        lastUpdatedByName = "System";
        lastUpdatedAt = r.updated_at;
      }

      return {
        id: r.id,
        title: r.title,
        description: r.description,
        locationText: r.location_text,
        category: r.category,
        eventDate: r.event_date,
        eventTime: r.event_time,
        recurrence: r.recurrence,
        isCompleted: r.is_completed,
        completedAt: r.completed_at,
        completedBy: r.completed_by,
        completedByName,
        linkedMemoryId: r.linked_memory_id,
        linkedPlaceId: r.linked_place_id,
        linkedMemory: r.linked_memory_id ? memoryMap.get(r.linked_memory_id) ?? null : null,
        linkedPlace: r.linked_place_id ? placeMap.get(r.linked_place_id) ?? null : null,
        byMe: r.created_by === meId,
        creatorName,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
        updatedBy: r.updated_by,
        lastUpdatedByName,
        lastUpdatedAt,
        activity: sortedActivity,
      };
    });

    return {
      events,
      linkableMemories: (memoriesRes.data ?? []).map((m) => ({
        id: m.id,
        title: m.title,
        date: m.memory_date,
      })),
      linkablePlaces: (placesRes.data ?? []).map((p) => ({
        id: p.id,
        name: p.name,
        locationText: p.location_text,
      })),
      relationshipStartDate,
    };
  },
);
