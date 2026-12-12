import { MAX_FILE_BYTES, SIGNED_URL_SECONDS, mediaInfo } from "@/lib/memories/media";

/**
 * Handwritten-letter photo rules. Limits and formats are REUSED from the Memories image rules (50 MB, jpeg/png/webp/gif/heic/heif);
 * they mirror the database CHECKs and the private "handwritten-letter-media" bucket config (server-side authority).
 * There is deliberately no per-letter photo-count limit.
 */
export const HANDWRITTEN_BUCKET = "handwritten-letter-media";
export const HANDWRITTEN_PAGE_SIZE = 12;
export { SIGNED_URL_SECONDS };
export const HANDWRITTEN_ACCEPT = "image/jpeg,image/png,image/webp,image/gif,image/heic,image/heif";

/** Friendly client-side check (convenience only: the database and Storage enforce the same rules). Images only: Memories' video types are not accepted here. */
export function validateHandwrittenFile(f: File): string | null {
  if (mediaInfo(f.type)?.kind !== "image") return `“${f.name}” isn't a supported photo.`;
  if (f.size < 1) return `“${f.name}” is empty.`;
  if (f.size > MAX_FILE_BYTES) return `“${f.name}” is larger than ${Math.round(MAX_FILE_BYTES / 1_048_576)} MB.`;
  return null;
}
export const handwrittenPath = (worldId: string, letterId: string, mime: string) =>
  `${worldId}/${letterId}/${crypto.randomUUID()}.${mediaInfo(mime).ext}`;
export const handwrittenThumbPath = (worldId: string, letterId: string) =>
  `${worldId}/${letterId}/thumb-${crypto.randomUUID()}.webp`;
