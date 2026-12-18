import { createClient } from "@/lib/supabase/server";
import { buildUpcomingList, type AnniversaryCandidate } from "@/lib/story/upcoming";
import type { MilestoneDetail, StoryData, StoryEntry, UpcomingMilestone } from "@/types/story";
import type { Visibility } from "@/types/world";

const CAP = 200;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Base = { id: string; title: string; visibility: Visibility; created_by: string };

/**
 * Our Story is assembled at read time from dated rows the caller's RLS already exposes (own rows + the partner's shared ones).
 * Nothing is copied into timeline_events, so a private or soft-deleted source can never linger on the timeline.
 * Soft-deleted rows are excluded explicitly because creators can still read their own (milestones have no soft delete yet).
 */
export async function getStory(meId: string): Promise<StoryData> {
  const supabase = await createClient();
  const [ms, mem, dr, pl] = await Promise.all([
    supabase.from("milestones").select("id, title, description, milestone_date, visibility, created_by")
      .order("milestone_date", { ascending: false }).limit(CAP).returns<(Base & { description: string | null; milestone_date: string })[]>(),
    supabase.from("memories").select("id, title, memory_date, visibility, created_by").is("deleted_at", null).not("memory_date", "is", null)
      .order("memory_date", { ascending: false }).limit(CAP).returns<(Base & { memory_date: string })[]>(),
    supabase.from("dreams").select("id, title, completed_at, visibility, created_by").eq("status", "achieved").is("deleted_at", null).not("completed_at", "is", null)
      .order("completed_at", { ascending: false }).limit(CAP).returns<(Base & { completed_at: string })[]>(),
    supabase.from("places").select("id, name, visit_date, visibility, created_by").eq("is_visited", true).is("deleted_at", null).not("visit_date", "is", null)
      .order("visit_date", { ascending: false }).limit(CAP).returns<{ id: string; name: string; visit_date: string; visibility: Visibility; created_by: string }[]>(),
  ]);
  if (ms.error || mem.error || dr.error || pl.error) throw new Error("Our Story could not be loaded"); // -> friendly retryable error page
  const by = (r: { created_by: string }) => r.created_by === meId;
  const entries: StoryEntry[] = [
    ...(ms.data ?? []).map((r): StoryEntry => ({ key: `m-${r.id}`, kind: "milestone", id: r.id, title: r.title, date: r.milestone_date, description: r.description, visibility: r.visibility, byMe: by(r), href: `/world/story/${r.id}` })),
    ...(mem.data ?? []).map((r): StoryEntry => ({ key: `e-${r.id}`, kind: "memory", id: r.id, title: r.title, date: r.memory_date, description: null, visibility: r.visibility, byMe: by(r), href: `/world/memories/${r.id}` })),
    // completed_at is a moment in time; like the Dreams page, its calendar date is shown in UTC.
    ...(dr.data ?? []).map((r): StoryEntry => ({ key: `d-${r.id}`, kind: "dream", id: r.id, title: r.title, date: r.completed_at.slice(0, 10), description: null, visibility: r.visibility, byMe: by(r), href: "/world/dreams" })),
    ...(pl.data ?? []).map((r): StoryEntry => ({ key: `p-${r.id}`, kind: "place", id: r.id, title: r.name, date: r.visit_date, description: null, visibility: r.visibility, byMe: by(r), href: `/world/places/${r.id}` })),
  ];
  return { entries, truncated: [ms, mem, dr, pl].some((q) => (q.data?.length ?? 0) >= CAP) };
}

/**
 * Shared milestones ahead plus upcoming 1+ year anniversaries (next 30 days) across shared milestones, memories,
 * digital letters, handwritten letters, completed dreams, visited places, and our relationship start date.
 * Explicit `visibility = 'shared'` and `deleted_at IS NULL` filters ensure private or trashed items never leak onto /world/us.
 */
export async function getUpcomingMilestones(
  meId: string,
  limit = 10,
  relationshipStartDate: string | null = null,
): Promise<UpcomingMilestone[]> {
  const today = new Date().toISOString().slice(0, 10);
  const supabase = await createClient();

  const [futureMs, pastMs, mem, letRes, hwRes, drRes, plRes] = await Promise.all([
    supabase.from("milestones").select("id, title, description, milestone_date, created_by")
      .eq("visibility", "shared").gte("milestone_date", today)
      .order("milestone_date", { ascending: true }).order("created_at", { ascending: true }).limit(limit)
      .returns<{ id: string; title: string; description: string | null; milestone_date: string; created_by: string }[]>(),
    supabase.from("milestones").select("id, title, description, milestone_date, created_by")
      .eq("visibility", "shared").lt("milestone_date", today).limit(CAP)
      .returns<{ id: string; title: string; description: string | null; milestone_date: string; created_by: string }[]>(),
    supabase.from("memories").select("id, title, description, memory_date, created_by")
      .eq("visibility", "shared").is("deleted_at", null).not("memory_date", "is", null).limit(CAP)
      .returns<{ id: string; title: string; description: string | null; memory_date: string; created_by: string }[]>(),
    supabase.from("letters").select("id, title, created_at, created_by")
      .eq("visibility", "shared").is("deleted_at", null).limit(CAP)
      .returns<{ id: string; title: string; created_at: string; created_by: string }[]>(),
    supabase.from("handwritten_letters").select("id, title, description, created_at, created_by, handwritten_letter_photos!inner(id)")
      .is("deleted_at", null).is("handwritten_letter_photos.deleted_at", null).limit(CAP)
      .returns<{ id: string; title: string | null; description: string | null; created_at: string; created_by: string }[]>(),
    supabase.from("dreams").select("id, title, completed_at, created_by")
      .eq("visibility", "shared").eq("status", "achieved").is("deleted_at", null).not("completed_at", "is", null).limit(CAP)
      .returns<{ id: string; title: string; completed_at: string; created_by: string }[]>(),
    supabase.from("places").select("id, name, description, visit_date, created_by")
      .eq("visibility", "shared").eq("is_visited", true).is("deleted_at", null).not("visit_date", "is", null).limit(CAP)
      .returns<{ id: string; name: string; description: string | null; visit_date: string; created_by: string }[]>(),
  ]);

  if (futureMs.error || pastMs.error || mem.error || letRes.error || hwRes.error || drRes.error || plRes.error) {
    throw new Error("Upcoming milestones could not be loaded"); // -> friendly retryable error page
  }

  const byMe = (r: { created_by: string }) => r.created_by === meId;
  const candidates: AnniversaryCandidate[] = [
    ...(relationshipStartDate
      ? [{
          id: "relationship-start",
          kind: "anniversary" as const,
          title: "Together anniversary",
          description: null,
          originDate: relationshipStartDate,
          byMe: true,
          href: null,
        }]
      : []),
    ...(pastMs.data ?? []).map((r): AnniversaryCandidate => ({
      id: r.id,
      kind: "milestone",
      title: r.title,
      description: r.description,
      originDate: r.milestone_date,
      byMe: byMe(r),
      href: `/world/story/${r.id}`,
    })),
    ...(mem.data ?? []).map((r): AnniversaryCandidate => ({
      id: r.id,
      kind: "memory",
      title: r.title,
      description: r.description,
      originDate: r.memory_date,
      byMe: byMe(r),
      href: `/world/memories/${r.id}`,
    })),
    ...(letRes.data ?? []).map((r): AnniversaryCandidate => ({
      id: r.id,
      kind: "letter",
      title: r.title,
      description: null,
      originDate: r.created_at.slice(0, 10),
      byMe: byMe(r),
      href: `/world/letters/${r.id}`,
    })),
    ...(hwRes.data ?? []).map((r): AnniversaryCandidate => ({
      id: r.id,
      kind: "handwritten",
      title: r.title?.trim() || "Handwritten letter",
      description: r.description,
      originDate: r.created_at.slice(0, 10),
      byMe: byMe(r),
      href: "/world/letters/handwritten",
    })),
    ...(drRes.data ?? []).map((r): AnniversaryCandidate => ({
      id: r.id,
      kind: "dream",
      title: r.title,
      description: null,
      originDate: r.completed_at.slice(0, 10),
      byMe: byMe(r),
      href: "/world/dreams",
    })),
    ...(plRes.data ?? []).map((r): AnniversaryCandidate => ({
      id: r.id,
      kind: "place",
      title: r.name,
      description: r.description,
      originDate: r.visit_date,
      byMe: byMe(r),
      href: `/world/places/${r.id}`,
    })),
  ];

  const future = (futureMs.data ?? []).map((r) => ({
    id: r.id,
    title: r.title,
    description: r.description,
    date: r.milestone_date,
    byMe: byMe(r),
  }));

  return buildUpcomingList(future, candidates, today, limit);
}

/**
 * Fetches one milestone by ID under caller RLS (own rows + partner's shared rows).
 * Returns null for missing, private-to-partner, or malformed IDs so the page returns notFound().
 */
export async function getMilestone(
  id: string,
  meId: string,
  partnerName: string,
  myName: string,
): Promise<MilestoneDetail | null> {
  if (!UUID.test(id)) return null;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("milestones")
    .select("id, title, description, milestone_date, visibility, created_by")
    .eq("id", id)
    .maybeSingle<Base & { description: string | null; milestone_date: string }>();
  if (error) throw new Error("Milestone could not be loaded");
  if (!data) return null;
  return {
    id: data.id,
    title: data.title,
    description: data.description,
    date: data.milestone_date,
    visibility: data.visibility,
    byMe: data.created_by === meId,
    creatorName: data.created_by === meId ? myName : partnerName,
  };
}
