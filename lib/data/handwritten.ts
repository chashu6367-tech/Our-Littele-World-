import type { SupabaseClient } from "@supabase/supabase-js";
import { HANDWRITTEN_BUCKET, SIGNED_URL_SECONDS } from "@/lib/handwritten/media";
import type { MemoryMediaItem } from "@/types/memories";
import type { HandwrittenLetterItem, HandwrittenPhoto } from "@/types/handwritten";

type PhotoRow = { id: string; storage_path: string; thumb_path: string | null; file_name: string };
type LetterRow = {
  id: string;
  title: string | null;
  description: string | null;
  created_by: string;
  created_at: string;
  deleted_at: string | null;
  handwritten_letter_photos: PhotoRow[];
};
type TrashedRow = {
  id: string;
  title: string | null;
  description: string | null;
  created_by: string;
  created_at: string;
  deleted_at: string;
  handwritten_letter_photos: { id: string }[];
};
const toPhoto = (p: PhotoRow): HandwrittenPhoto => ({ id: p.id, path: p.storage_path, thumbPath: p.thumb_path, fileName: p.file_name });

/**
 * Loads live handwritten letters (newest first, up to 100) with their cover URLs.
 * Only the first live photo per letter is signed here; the full photo list is fetched and signed when a letter is opened.
 */
export async function getHandwrittenLetters(supabase: SupabaseClient, meId: string): Promise<HandwrittenLetterItem[]> {
  const { data, error } = await supabase.from("handwritten_letters")
    .select("id, title, description, created_by, created_at, deleted_at, handwritten_letter_photos!inner(id, storage_path, thumb_path, file_name)")
    .is("deleted_at", null).is("handwritten_letter_photos.deleted_at", null)
    .order("created_at", { ascending: false }).order("id", { ascending: false })
    .order("created_at", { referencedTable: "handwritten_letter_photos", ascending: true })
    .order("id", { referencedTable: "handwritten_letter_photos", ascending: true })
    .limit(100).returns<LetterRow[]>();
  if (error) throw new Error("Handwritten letters could not be loaded"); // -> friendly retryable error page
  const rows = data ?? [];
  const coverPath = (r: LetterRow) => r.handwritten_letter_photos[0]?.thumb_path ?? r.handwritten_letter_photos[0]?.storage_path ?? "";
  const covers = await signPaths(supabase, rows.map(coverPath).filter((p) => !!p));
  return rows.map((r) => ({
    id: r.id, title: r.title, description: r.description, createdAt: r.created_at, deletedAt: r.deleted_at, byMe: r.created_by === meId,
    photoCount: r.handwritten_letter_photos.length,
    coverUrl: covers.get(coverPath(r)) ?? null,
  }));
}

/** Loads soft-deleted handwritten letters (Trash) without signing Storage paths (Storage SELECT requires live letters). */
export async function getTrashedHandwrittenLetters(supabase: SupabaseClient, meId: string): Promise<HandwrittenLetterItem[]> {
  const { data, error } = await supabase.from("handwritten_letters")
    .select("id, title, description, created_by, created_at, deleted_at, handwritten_letter_photos!inner(id)")
    .not("deleted_at", "is", null).is("handwritten_letter_photos.deleted_at", null)
    .order("deleted_at", { ascending: false }).order("id", { ascending: false })
    .limit(100).returns<TrashedRow[]>();
  if (error) throw new Error("Trashed handwritten letters could not be loaded");
  return (data ?? []).map((r) => ({
    id: r.id, title: r.title, description: r.description, createdAt: r.created_at, deletedAt: r.deleted_at, byMe: r.created_by === meId,
    photoCount: r.handwritten_letter_photos.length,
    coverUrl: null,
  }));
}

export async function updateHandwrittenLetter(
  supabase: SupabaseClient,
  id: string,
  values: { title: string | null; description: string | null },
): Promise<void> {
  const { data, error } = await supabase.from("handwritten_letters").update(values).eq("id", id).select("id");
  if (error || !data?.length) throw error ?? new Error("Handwritten letter could not be updated");
}

export async function softDeleteHandwrittenLetter(supabase: SupabaseClient, id: string): Promise<void> {
  const { data, error } = await supabase
    .from("handwritten_letters")
    .update({ deleted_at: new Date().toISOString() })
    .eq("id", id)
    .is("deleted_at", null)
    .select("id");
  if (error || !data?.length) throw error ?? new Error("Handwritten letter could not be moved to Trash");
}

export async function restoreHandwrittenLetter(supabase: SupabaseClient, id: string): Promise<void> {
  const { data, error } = await supabase
    .from("handwritten_letters")
    .update({ deleted_at: null })
    .eq("id", id)
    .not("deleted_at", "is", null)
    .select("id");
  if (error || !data?.length) throw error ?? new Error("Handwritten letter could not be restored");
}

async function signPaths(supabase: SupabaseClient, paths: string[]) {
  const urls = new Map<string, string>();
  if (!paths.length) return urls;
  const { data } = await supabase.storage.from(HANDWRITTEN_BUCKET).createSignedUrls(paths, SIGNED_URL_SECONDS);
  data?.forEach((d) => { if (d.path && d.signedUrl) urls.set(d.path, d.signedUrl); });
  return urls;
}

/** Fresh list of one letter's live photos (a partner may have added pages since the list was loaded). */
export async function fetchLetterPhotos(supabase: SupabaseClient, letterId: string): Promise<HandwrittenPhoto[]> {
  const { data, error } = await supabase.from("handwritten_letter_photos").select("id, storage_path, thumb_path, file_name")
    .eq("handwritten_letter_id", letterId).is("deleted_at", null)
    .order("created_at", { ascending: true }).order("id", { ascending: true }).returns<PhotoRow[]>();
  if (error) throw new Error("Photos could not be loaded");
  return (data ?? []).map(toPhoto);
}

/** Signs on demand (when a letter is opened). Shaped like Memories' media items so the existing MediaGallery can display them unchanged. */
export async function signPhotos(supabase: SupabaseClient, photos: HandwrittenPhoto[]): Promise<MemoryMediaItem[]> {
  const paths = photos.flatMap((p) => (p.thumbPath ? [p.path, p.thumbPath] : [p.path]));
  const urls = await signPaths(supabase, paths);
  return photos.flatMap((p) => {
    const url = urls.get(p.path);
    if (!url) return [];
    const thumbUrl = (p.thumbPath && urls.get(p.thumbPath)) || url;
    return [{ id: p.id, kind: "image" as const, url, thumbUrl, path: p.path, thumbPath: p.thumbPath, fileName: p.fileName }];
  });
}
