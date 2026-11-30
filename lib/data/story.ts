import { createClient } from "@/lib/supabase/server";
import type { StoryData, StoryEntry, UpcomingMilestone } from "@/types/story";
import type { Visibility } from "@/types/world";

const CAP = 200;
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
    ...(ms.data ?? []).map((r): StoryEntry => ({ key: `m-${r.id}`, kind: "milestone", id: r.id, title: r.title, date: r.milestone_date, description: r.description, visibility: r.visibility, byMe: by(r), href: null })),
    ...(mem.data ?? []).map((r): StoryEntry => ({ key: `e-${r.id}`, kind: "memory", id: r.id, title: r.title, date: r.memory_date, description: null, visibility: r.visibility, byMe: by(r), href: `/world/memories/${r.id}` })),
    // completed_at is a moment in time; like the Dreams page, its calendar date is shown in UTC.
    ...(dr.data ?? []).map((r): StoryEntry => ({ key: `d-${r.id}`, kind: "dream", id: r.id, title: r.title, date: r.completed_at.slice(0, 10), description: null, visibility: r.visibility, byMe: by(r), href: "/world/dreams" })),
    ...(pl.data ?? []).map((r): StoryEntry => ({ key: `p-${r.id}`, kind: "place", id: r.id, title: r.name, date: r.visit_date, description: null, visibility: r.visibility, byMe: by(r), href: `/world/places/${r.id}` })),
  ];
  return { entries, truncated: [ms, mem, dr, pl].some((q) => (q.data?.length ?? 0) >= CAP) };
}

/**
 * Shared milestones from today onward, soonest first, for the Us page. Own and partner rows come through RLS; the explicit
 * visibility filter keeps this shared page to shared milestones only (own private ones stay on Home and Our Story).
 * "Today" follows Home's convention (server UTC date).
 */
export async function getUpcomingMilestones(meId: string, limit = 5): Promise<UpcomingMilestone[]> {
  const today = new Date().toISOString().slice(0, 10);
  const { data, error } = await (await createClient()).from("milestones").select("id, title, description, milestone_date, created_by")
    .eq("visibility", "shared").gte("milestone_date", today)
    .order("milestone_date", { ascending: true }).order("created_at", { ascending: true }).limit(limit)
    .returns<{ id: string; title: string; description: string | null; milestone_date: string; created_by: string }[]>();
  if (error) throw new Error("Upcoming milestones could not be loaded"); // -> friendly retryable error page
  return (data ?? []).map((r) => ({ id: r.id, title: r.title, description: r.description, date: r.milestone_date, byMe: r.created_by === meId }));
}
