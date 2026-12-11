import type { SupabaseClient } from "@supabase/supabase-js";
import { HANDWRITTEN_BUCKET, SIGNED_URL_SECONDS } from "@/lib/handwritten/media";
import type { MemoryMediaItem } from "@/types/memories";
import type { HandwrittenLetterItem, HandwrittenPhoto } from "@/types/handwritten";

type PhotoRow = { id: string; storage_path: string; file_name: string };
type LetterRow = { id: string; title: string | null; created_by: string; created_at: string; handwritten_letter_photos: PhotoRow[] };
const toPhoto = (p: PhotoRow): HandwrittenPhoto => ({ id: p.id, path: p.storage_path, fileName: p.file_name });

/**
 * Loads live handwritten letters (newest first, up to 100) with their cover URLs.
 * Only the first live photo per letter is signed here; the full photo list is fetched and signed when a letter is opened.
 */
export async function getHandwrittenLetters(supabase: SupabaseClient, meId: string): Promise<HandwrittenLetterItem[]> {
  const { data, error } = await supabase.from("handwritten_letters")
    .select("id, title, created_by, created_at, handwritten_letter_photos!inner(id, storage_path, file_name)")
    .is("deleted_at", null).is("handwritten_letter_photos.deleted_at", null)
    .order("created_at", { ascending: false }).order("id", { ascending: false })
    .order("created_at", { referencedTable: "handwritten_letter_photos", ascending: true })
    .order("id", { referencedTable: "handwritten_letter_photos", ascending: true })
    .limit(100).returns<LetterRow[]>();
  if (error) throw new Error("Handwritten letters could not be loaded"); // -> friendly retryable error page
  const rows = data ?? [];
  const covers = await signPaths(supabase, rows.map((r) => r.handwritten_letter_photos[0]?.storage_path).filter((p): p is string => !!p));
  return rows.map((r) => ({
    id: r.id, title: r.title, createdAt: r.created_at, byMe: r.created_by === meId,
    photoCount: r.handwritten_letter_photos.length,
    coverUrl: covers.get(r.handwritten_letter_photos[0]?.storage_path ?? "") ?? null,
  }));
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
  const { data, error } = await supabase.from("handwritten_letter_photos").select("id, storage_path, file_name")
    .eq("handwritten_letter_id", letterId).is("deleted_at", null)
    .order("created_at", { ascending: true }).order("id", { ascending: true }).returns<PhotoRow[]>();
  if (error) throw new Error("Photos could not be loaded");
  return (data ?? []).map(toPhoto);
}

/** Signs on demand (when a letter is opened). Shaped like Memories' media items so the existing MediaGallery can display them unchanged. */
export async function signPhotos(supabase: SupabaseClient, photos: HandwrittenPhoto[]): Promise<MemoryMediaItem[]> {
  const urls = await signPaths(supabase, photos.map((p) => p.path));
  return photos.flatMap((p) => { const url = urls.get(p.path); return url ? [{ id: p.id, kind: "image" as const, url, path: p.path, fileName: p.fileName }] : []; });
}
