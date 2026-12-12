import { createClient } from "@/lib/supabase/server";
import { MEDIA_BUCKET, SIGNED_URL_SECONDS } from "@/lib/memories/media";
import { fetchSurprises } from "@/lib/data/surprises";
import type { MemoryMediaItem } from "@/types/memories";

/** Chandana's birthday calendar date (YYYY-MM-DD) and exact midnight Asia/Kolkata reveal instant. */
export const BIRTHDAY_DATE = "2026-12-19";
export const BIRTHDAY_REVEAL_AT = "2026-12-18T18:30:00.000Z"; // 2026-12-19 00:00:00 Asia/Kolkata
const BIRTHDAY_END_UTC = "2026-12-19T18:29:59.999Z"; // 2026-12-19 23:59:59.999 Asia/Kolkata
const BIRTHDAY_REVEAL_MS = Date.parse(BIRTHDAY_REVEAL_AT);

type MilestoneRow = { id: string; title: string; description: string | null; milestone_date: string; created_by: string };
type MemoryRow = { id: string; title: string; description: string | null; memory_date: string; location: string | null; created_by: string };
type MediaRow = { id: string; memory_id: string; storage_path: string; media_type: "image" | "video"; file_name: string };
type LetterRow = { id: string; title: string; body: string; created_by: string; created_at: string };

export interface BirthdayMilestone {
  kind: "milestone";
  id: string;
  title: string;
  description: string | null;
  date: string;
  byMe: boolean;
}

export interface BirthdayMemory {
  kind: "memory";
  id: string;
  title: string;
  description: string | null;
  date: string;
  location: string | null;
  byMe: boolean;
  media: MemoryMediaItem[];
}

export type BirthdayJourneyEntry = BirthdayMilestone | BirthdayMemory;

export interface BirthdayLetter {
  id: string;
  title: string;
  body: string;
  byMe: boolean;
  writtenAt: string;
}

export interface BirthdaySurpriseItem {
  id: string;
  title: string;
  /** Null for unopened recipient surprises until explicitly opened on the client. */
  content: string | null;
  byMe: boolean;
  unlockAt: string | null;
  openedAt: string | null;
  createdAt: string;
}

export interface BirthdayGateState {
  unlocked: false;
  birthdayDate: string;
  revealAt: string;
}

export interface BirthdayExperienceData {
  unlocked: true;
  birthdayDate: string;
  revealAt: string;
  journey: BirthdayJourneyEntry[];
  surprises: BirthdaySurpriseItem[];
  letters: BirthdayLetter[];
  hasBirthdayChapter: boolean;
}

export type BirthdayExperienceResult = BirthdayGateState | BirthdayExperienceData;

/** Server-side reveal check against UTC epoch milliseconds (never trusts the browser clock). */
export function isBirthdayUnlocked(): boolean {
  return Date.now() >= BIRTHDAY_REVEAL_MS;
}

/** Lightweight gate state for Home / pre-reveal views without querying any birthday content. */
export function getBirthdayGateState(): { unlocked: boolean; birthdayDate: string; revealAt: string } {
  return { unlocked: isBirthdayUnlocked(), birthdayDate: BIRTHDAY_DATE, revealAt: BIRTHDAY_REVEAL_AT };
}

/**
 * Loads the complete Birthday Experience on the server using the authenticated user's session (RLS enforced).
 *
 * - Before 2026-12-19 00:00 Asia/Kolkata (`BIRTHDAY_REVEAL_AT`), returns `{ unlocked: false }` immediately
 *   without querying or exposing any birthday data.
 * - Date-bounded collection (`<= 2026-12-19`): includes shared milestones and memories dated on or before
 *   December 19, 2026 so new memories added afterward do not alter the birthday collection.
 *   Limitation: without a dedicated snapshot table, retroactive edits, deletions, or backdated entries on
 *   `<= 2026-12-19` would still be reflected in this query.
 * - Surprises reuse `fetchSurprises()` (never calls `openSurprise()` during fetch/preview).
 */
export async function getBirthdayExperience(meId: string): Promise<BirthdayExperienceResult> {
  if (!isBirthdayUnlocked()) {
    return { unlocked: false, birthdayDate: BIRTHDAY_DATE, revealAt: BIRTHDAY_REVEAL_AT };
  }

  const supabase = await createClient();
  const [msRes, memRes, surprises, letterRes, bMsRes, bMemRes] = await Promise.all([
    supabase
      .from("milestones")
      .select("id, title, description, milestone_date, created_by")
      .eq("visibility", "shared")
      .lte("milestone_date", BIRTHDAY_DATE)
      .order("milestone_date", { ascending: true })
      .order("created_at", { ascending: true })
      .limit(200)
      .returns<MilestoneRow[]>(),
    supabase
      .from("memories")
      .select("id, title, description, memory_date, location, created_by")
      .eq("visibility", "shared")
      .is("deleted_at", null)
      .not("memory_date", "is", null)
      .lte("memory_date", BIRTHDAY_DATE)
      .order("memory_date", { ascending: true })
      .order("created_at", { ascending: true })
      .limit(100)
      .returns<MemoryRow[]>(),
    fetchSurprises(supabase, meId),
    supabase
      .from("letters")
      .select("id, title, body, created_by, created_at")
      .eq("visibility", "shared")
      .is("deleted_at", null)
      .lte("created_at", BIRTHDAY_END_UTC)
      .order("created_at", { ascending: false })
      .limit(20)
      .returns<LetterRow[]>(),
    supabase
      .from("milestones")
      .select("id")
      .eq("visibility", "shared")
      .eq("milestone_date", BIRTHDAY_DATE)
      .limit(1)
      .returns<{ id: string }[]>(),
    supabase
      .from("memories")
      .select("id")
      .eq("visibility", "shared")
      .is("deleted_at", null)
      .eq("memory_date", BIRTHDAY_DATE)
      .limit(1)
      .returns<{ id: string }[]>(),
  ]);

  if (msRes.error || memRes.error || letterRes.error || bMsRes.error || bMemRes.error) {
    throw new Error("Birthday experience could not be loaded");
  }

  const milestones = msRes.data ?? [];
  const memories = memRes.data ?? [];

  // Load and sign associated media for the included shared memories using the existing memory-media bucket.
  const mediaByMemory = new Map<string, MemoryMediaItem[]>();
  if (memories.length > 0) {
    const { data: mediaRows, error: mediaErr } = await supabase
      .from("memory_media")
      .select("id, memory_id, storage_path, media_type, file_name")
      .in("memory_id", memories.map((m) => m.id))
      .is("deleted_at", null)
      .order("created_at", { ascending: true })
      .returns<MediaRow[]>();

    if (mediaErr) throw new Error("Birthday experience media could not be loaded");

    const rows = mediaRows ?? [];
    if (rows.length > 0) {
      const urls = new Map<string, string>();
      const { data: signed } = await supabase.storage
        .from(MEDIA_BUCKET)
        .createSignedUrls(rows.map((r) => r.storage_path), SIGNED_URL_SECONDS);
      signed?.forEach((s) => {
        if (s.path && s.signedUrl) urls.set(s.path, s.signedUrl);
      });

      for (const r of rows) {
        const url = urls.get(r.storage_path);
        if (!url) continue;
        const list = mediaByMemory.get(r.memory_id) ?? [];
        list.push({ id: r.id, kind: r.media_type, url, path: r.storage_path, fileName: r.file_name });
        mediaByMemory.set(r.memory_id, list);
      }
    }
  }

  const journey: BirthdayJourneyEntry[] = [
    ...milestones.map((m): BirthdayMilestone => ({
      kind: "milestone",
      id: m.id,
      title: m.title,
      description: m.description,
      date: m.milestone_date,
      byMe: m.created_by === meId,
    })),
    ...memories.map((m): BirthdayMemory => ({
      kind: "memory",
      id: m.id,
      title: m.title,
      description: m.description,
      date: m.memory_date,
      location: m.location,
      byMe: m.created_by === meId,
      media: mediaByMemory.get(m.id) ?? [],
    })),
  ].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.title.localeCompare(b.title)));

  const letters: BirthdayLetter[] = (letterRes.data ?? []).map((l) => ({
    id: l.id,
    title: l.title,
    body: l.body,
    byMe: l.created_by === meId,
    writtenAt: l.created_at,
  }));

  const hasBirthdayChapter = (bMsRes.data?.length ?? 0) > 0 || (bMemRes.data?.length ?? 0) > 0;

  const rawSurprises = surprises;
  const sanitizedSurprises: BirthdaySurpriseItem[] = rawSurprises.map((s) => ({
    id: s.id,
    title: s.title,
    // Never serialize unopened recipient surprise content into RSC / client props.
    content: s.byMe || s.openedAt ? s.content : null,
    byMe: s.byMe,
    unlockAt: s.unlockAt,
    openedAt: s.openedAt,
    createdAt: s.createdAt,
  }));

  return {
    unlocked: true,
    birthdayDate: BIRTHDAY_DATE,
    revealAt: BIRTHDAY_REVEAL_AT,
    journey,
    surprises: sanitizedSurprises,
    letters,
    hasBirthdayChapter,
  };
}
