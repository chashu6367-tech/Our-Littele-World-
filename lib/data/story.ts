import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { MEDIA_BUCKET, SIGNED_URL_SECONDS } from "@/lib/memories/media";
import { PLACE_BUCKET } from "@/lib/places/media";
import { findAdjacentMilestones, isoToIstYmd } from "@/lib/story/timeline";
import { buildUpcomingList, type AnniversaryCandidate } from "@/lib/story/upcoming";
import type {
  AdjacentMilestone,
  MilestoneDetail,
  SameDayMoment,
  StoryData,
  StoryEntry,
  UpcomingMilestone,
} from "@/types/story";
import type { Visibility } from "@/types/world";

const CAP = 200;
const SIGN_CHUNK = 100;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Base = { id: string; title: string; visibility: Visibility; created_by: string };
type MediaThumbRow = { memory_id: string; storage_path: string; thumb_path: string | null; media_type: "image" | "video" };

/** Batch-signs private Storage paths in chunks (RLS still gates every object read). */
async function signBatch(supabase: SupabaseClient, bucket: string, rawPaths: string[]): Promise<Map<string, string>> {
  const urls = new Map<string, string>();
  const paths = [...new Set(rawPaths.filter(Boolean))];
  if (!paths.length) return urls;
  const chunks: string[][] = [];
  for (let i = 0; i < paths.length; i += SIGN_CHUNK) {
    chunks.push(paths.slice(i, i + SIGN_CHUNK));
  }
  const results = await Promise.all(
    chunks.map((chunk) => supabase.storage.from(bucket).createSignedUrls(chunk, SIGNED_URL_SECONDS)),
  );
  for (const res of results) {
    res.data?.forEach((d) => {
      if (d.path && d.signedUrl) urls.set(d.path, d.signedUrl);
    });
  }
  return urls;
}

/**
 * Our Story is assembled at read time from dated rows the caller's RLS already exposes (own rows + the partner's shared ones).
 * Nothing is copied into timeline_events, so a private or soft-deleted source can never linger on the timeline.
 * Soft-deleted rows are excluded explicitly because creators can still read their own (milestones have no soft delete yet).
 */
export async function getStory(
  meId: string,
  partnerName = "Your partner",
  myName = "You",
): Promise<StoryData> {
  const supabase = await createClient();
  const [ms, mem, dr, pl] = await Promise.all([
    supabase.from("milestones").select("id, title, description, milestone_date, visibility, created_by")
      .order("milestone_date", { ascending: false }).limit(CAP).returns<(Base & { description: string | null; milestone_date: string })[]>(),
    supabase.from("memories").select("id, title, description, memory_date, location, visibility, created_by").is("deleted_at", null).not("memory_date", "is", null)
      .order("memory_date", { ascending: false }).limit(CAP).returns<(Base & { description: string | null; memory_date: string; location: string | null })[]>(),
    supabase.from("dreams").select("id, title, description, completed_at, visibility, created_by").eq("status", "achieved").is("deleted_at", null).not("completed_at", "is", null)
      .order("completed_at", { ascending: false }).limit(CAP).returns<(Base & { description: string | null; completed_at: string })[]>(),
    supabase.from("places").select("id, name, description, location_text, visit_date, visibility, created_by, cover_path, cover_thumb_path").eq("is_visited", true).is("deleted_at", null).not("visit_date", "is", null)
      .order("visit_date", { ascending: false }).limit(CAP).returns<{ id: string; name: string; description: string | null; location_text: string | null; visit_date: string; visibility: Visibility; created_by: string; cover_path: string | null; cover_thumb_path: string | null }[]>(),
  ]);
  if (ms.error || mem.error || dr.error || pl.error) throw new Error("Our Story could not be loaded"); // -> friendly retryable error page

  const memRows = mem.data ?? [];
  const placeRows = pl.data ?? [];
  const firstMemThumb = new Map<string, string>();
  const mediaCounts = new Map<string, number>();

  if (memRows.length > 0) {
    const { data: media } = await supabase
      .from("memory_media")
      .select("memory_id, storage_path, thumb_path, media_type")
      .in("memory_id", memRows.map((r) => r.id))
      .is("deleted_at", null)
      .order("created_at", { ascending: true })
      .returns<MediaThumbRow[]>();
    for (const m of media ?? []) {
      mediaCounts.set(m.memory_id, (mediaCounts.get(m.memory_id) ?? 0) + 1);
      if (m.media_type === "image" && !firstMemThumb.has(m.memory_id)) {
        firstMemThumb.set(m.memory_id, m.thumb_path ?? m.storage_path);
      }
    }
  }

  const placeThumbPaths = placeRows
    .map((p) => p.cover_thumb_path ?? p.cover_path)
    .filter((p): p is string => !!p);

  const [memUrls, placeUrls] = await Promise.all([
    signBatch(supabase, MEDIA_BUCKET, [...firstMemThumb.values()]),
    signBatch(supabase, PLACE_BUCKET, placeThumbPaths),
  ]);

  const by = (r: { created_by: string }) => r.created_by === meId;
  const creator = (r: { created_by: string }) => (by(r) ? myName : partnerName);
  const entries: StoryEntry[] = [
    ...(ms.data ?? []).map((r): StoryEntry => ({
      key: `m-${r.id}`,
      kind: "milestone",
      id: r.id,
      title: r.title,
      date: r.milestone_date,
      description: r.description,
      visibility: r.visibility,
      byMe: by(r),
      href: `/world/story/${r.id}`,
      creatorName: creator(r),
    })),
    ...memRows.map((r): StoryEntry => {
      const thumbPath = firstMemThumb.get(r.id);
      return {
        key: `e-${r.id}`,
        kind: "memory",
        id: r.id,
        title: r.title,
        date: r.memory_date,
        description: r.description,
        visibility: r.visibility,
        byMe: by(r),
        href: `/world/memories/${r.id}`,
        location: r.location,
        coverUrl: (thumbPath && memUrls.get(thumbPath)) || null,
        mediaCount: mediaCounts.get(r.id) ?? 0,
        creatorName: creator(r),
      };
    }),
    // completed_at is a moment in time: map consistently to Asia/Kolkata YYYY-MM-DD.
    ...(dr.data ?? []).map((r): StoryEntry => ({
      key: `d-${r.id}`,
      kind: "dream",
      id: r.id,
      title: r.title,
      date: isoToIstYmd(r.completed_at),
      description: r.description,
      visibility: r.visibility,
      byMe: by(r),
      href: "/world/dreams",
      creatorName: creator(r),
    })),
    ...placeRows.map((r): StoryEntry => {
      const thumbPath = r.cover_thumb_path ?? r.cover_path;
      return {
        key: `p-${r.id}`,
        kind: "place",
        id: r.id,
        title: r.name,
        date: r.visit_date,
        description: r.description,
        visibility: r.visibility,
        byMe: by(r),
        href: `/world/places/${r.id}`,
        location: r.location_text,
        coverUrl: (thumbPath && placeUrls.get(thumbPath)) || null,
        creatorName: creator(r),
      };
    }),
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
 * Fetches one milestone by ID under caller RLS (own rows + partner's shared rows),
 * along with chronological sibling chapters and any same-day memories or visited places visible to the caller.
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

  const [siblingsRes, sameDayMemRes, sameDayPlaceRes] = await Promise.all([
    supabase
      .from("milestones")
      .select("id, title, milestone_date")
      .order("milestone_date", { ascending: true })
      .limit(CAP)
      .returns<{ id: string; title: string; milestone_date: string }[]>(),
    supabase
      .from("memories")
      .select("id, title, location")
      .eq("memory_date", data.milestone_date)
      .is("deleted_at", null)
      .order("created_at", { ascending: true })
      .limit(12)
      .returns<{ id: string; title: string; location: string | null }[]>(),
    supabase
      .from("places")
      .select("id, name, location_text, cover_path, cover_thumb_path")
      .eq("is_visited", true)
      .eq("visit_date", data.milestone_date)
      .is("deleted_at", null)
      .order("created_at", { ascending: true })
      .limit(12)
      .returns<{ id: string; name: string; location_text: string | null; cover_path: string | null; cover_thumb_path: string | null }[]>(),
  ]);

  const siblingList: AdjacentMilestone[] = (siblingsRes.data ?? []).map((s) => ({
    id: s.id,
    title: s.title,
    date: s.milestone_date,
  }));
  const { previous, next } = findAdjacentMilestones(siblingList, data.id);

  const memItems = sameDayMemRes.data ?? [];
  const placeItems = sameDayPlaceRes.data ?? [];
  const memThumbs = new Map<string, string>();

  if (memItems.length > 0) {
    const { data: media } = await supabase
      .from("memory_media")
      .select("memory_id, storage_path, thumb_path, media_type")
      .in("memory_id", memItems.map((m) => m.id))
      .is("deleted_at", null)
      .order("created_at", { ascending: true })
      .returns<MediaThumbRow[]>();
    for (const m of media ?? []) {
      if (m.media_type === "image" && !memThumbs.has(m.memory_id)) {
        memThumbs.set(m.memory_id, m.thumb_path ?? m.storage_path);
      }
    }
  }

  const [memUrls, placeUrls] = await Promise.all([
    signBatch(supabase, MEDIA_BUCKET, [...memThumbs.values()]),
    signBatch(
      supabase,
      PLACE_BUCKET,
      placeItems.map((p) => p.cover_thumb_path ?? p.cover_path).filter((p): p is string => !!p),
    ),
  ]);

  const sameDay: SameDayMoment[] = [
    ...memItems.map((m): SameDayMoment => {
      const p = memThumbs.get(m.id);
      return {
        key: `e-${m.id}`,
        kind: "memory",
        title: m.title,
        href: `/world/memories/${m.id}`,
        coverUrl: (p && memUrls.get(p)) || null,
        location: m.location,
      };
    }),
    ...placeItems.map((p): SameDayMoment => {
      const path = p.cover_thumb_path ?? p.cover_path;
      return {
        key: `p-${p.id}`,
        kind: "place",
        title: p.name,
        href: `/world/places/${p.id}`,
        coverUrl: (path && placeUrls.get(path)) || null,
        location: p.location_text,
      };
    }),
  ];

  return {
    id: data.id,
    title: data.title,
    description: data.description,
    date: data.milestone_date,
    visibility: data.visibility,
    byMe: data.created_by === meId,
    creatorName: data.created_by === meId ? myName : partnerName,
    sameDay,
    previous,
    next,
  };
}
