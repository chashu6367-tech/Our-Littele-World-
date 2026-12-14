"use client";
import { useRef, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { ImagePlus, X } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { genericMessage } from "@/lib/auth/messages";
import { HANDWRITTEN_ACCEPT, HANDWRITTEN_BUCKET, handwrittenPath, handwrittenThumbPath, validateHandwrittenFile } from "@/lib/handwritten/media";
import { createWebpThumbnail } from "@/lib/media/thumbnail";
import { updateHandwrittenLetter } from "@/lib/data/handwritten";
import type { HandwrittenLetterItem } from "@/types/handwritten";

const MAX_DESCRIPTION = 20_000;

type Supabase = ReturnType<typeof createClient>;
const field = "min-h-12 w-full rounded-2xl border border-ink/15 bg-field px-4 text-base transition-colors motion-reduce:transition-none focus:border-rose disabled:opacity-60";

/** Validates a picked list: valid photos are kept, the first problem (if any) is reported. No photo-count limit. */
export function pickPhotos(list: FileList | null): { files: File[]; problem: string } {
  const files: File[] = []; let problem = "";
  for (const f of Array.from(list ?? [])) { const bad = validateHandwrittenFile(f); if (bad) problem = bad; else files.push(f); }
  return { files, problem };
}

/**
 * Uploads one photo at a time: Storage first, then its database row. world_id / uploaded_by come from the server-derived session context and the
 * database rejects anything that doesn't match auth.uid() and the caller's world (RLS + Storage policies).
 * If the row can't be recorded after the file uploaded, the file is left in Storage (the app has no hard delete by design): it is not listed
 * anywhere and becomes unreadable for everyone about a minute later. The photo is reported as failed so it can be added again.
 */
export async function uploadHandwrittenPhotos(supabase: Supabase, o: { worldId: string; meId: string; letterId: string; files: File[]; onProgress?: (done: number, total: number) => void }) {
  const failed: string[] = []; let added = 0;
  try {
    for (const [i, f] of o.files.entries()) {
      o.onProgress?.(i, o.files.length);
      // Every file is isolated: any failure (an error result OR an unexpected rejection, e.g. a network drop) marks just that file as failed and the loop moves on.
      try {
        const path = handwrittenPath(o.worldId, o.letterId, f.type);
        const up = await supabase.storage.from(HANDWRITTEN_BUCKET).upload(path, f, { contentType: f.type, upsert: false });
        if (up.error) { genericMessage(up.error, "handwritten-upload"); failed.push(f.name); continue; }
        let thumbPath: string | null = null;
        const thumbBlob = await createWebpThumbnail(f);
        if (thumbBlob) {
          const candidate = handwrittenThumbPath(o.worldId, o.letterId);
          const thumbUp = await supabase.storage.from(HANDWRITTEN_BUCKET).upload(candidate, thumbBlob, { contentType: "image/webp", upsert: false });
          if (!thumbUp.error) thumbPath = candidate;
        }
        const { error } = await supabase.from("handwritten_letter_photos").insert({
          handwritten_letter_id: o.letterId, world_id: o.worldId, storage_path: path, thumb_path: thumbPath,
          file_name: f.name.slice(0, 200) || "photo", file_size: f.size, mime_type: f.type, uploaded_by: o.meId,
        });
        if (error) { genericMessage(error, "handwritten-record"); failed.push(f.name); continue; }
        added++;
      } catch (e) { genericMessage(e as Error, "handwritten-upload"); failed.push(f.name); }
    }
  } finally { o.onProgress?.(o.files.length, o.files.length); }
  return { added, failed }; // never rejects because of a single file
}

/** Create a new handwritten letter (optional title + one or more photos). Always shared with your partner. */
export function HandwrittenUploadForm({ worldId, meId, onDone, onCancel, onBusyChange }: {
  worldId: string; meId: string; onDone: () => void; onCancel: () => void; onBusyChange: (busy: boolean) => void;
}) {
  const reduce = useReducedMotion(); // explicit: no tap-scale when the user prefers reduced motion
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusyState] = useState(false);
  const [error, setError] = useState("");
  const [progress, setProgress] = useState("");
  const [failedNames, setFailedNames] = useState<string[] | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const setBusy = (b: boolean) => { setBusyState(b); onBusyChange(b); };

  function pick(list: FileList | null) {
    const { files: ok, problem } = pickPhotos(list);
    setFiles((f) => [...f, ...ok]); setError(problem);
    if (input.current) input.current.value = "";
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy || !files.length) return;
    const trimmedDescription = description.trim();
    if (trimmedDescription.length > MAX_DESCRIPTION) {
      setError("Description must be 20,000 characters or fewer.");
      return;
    }
    setBusy(true); setError("");
    let completed = false;
    try {
      const supabase = createClient();
      const { data, error: err } = await supabase.from("handwritten_letters").insert({ world_id: worldId, created_by: meId, title: title.trim() || null, description: trimmedDescription || null }).select("id").single();
      if (err || !data) { setError(genericMessage(err, "handwritten-create")); return; }
      const { added, failed } = await uploadHandwrittenPhotos(supabase, { worldId, meId, letterId: data.id, files, onProgress: (d, t) => setProgress(`Uploading ${Math.min(d + 1, t)} of ${t}…`) });
      if (added === 0) {
        // Nothing made it: soft-delete the empty letter (it would not be shown anyway) so a retry starts clean. Best effort: a failure here must not hide the real message.
        try { await supabase.from("handwritten_letters").update({ deleted_at: new Date().toISOString() }).eq("id", data.id); } catch (e2) { genericMessage(e2 as Error, "handwritten-cleanup"); }
        setError("None of the photos could be uploaded. Please check your connection and try again."); return;
      }
      if (failed.length) { setFailedNames(failed); return; }
      setProgress(""); setBusy(false); completed = true;
      onDone();
    } catch (e2) {
      genericMessage(e2 as Error, "handwritten-create");
      setError("Something went wrong. Please check your connection and try again.");
    } finally { if (!completed) { setProgress(""); setBusy(false); } } // always: the form can never stay stuck on "Uploading…"
  }

  if (failedNames) return (
    <div className="mt-6 space-y-4" role="alert">
      <p className="font-display text-xl">Your handwritten letter is saved.</p>
      <p className="text-muted">{failedNames.length === 1 ? "One photo" : `${failedNames.length} photos`} couldn't be uploaded: {failedNames.join(", ")}. You can add {failedNames.length === 1 ? "it" : "them"} again from the letter.</p>
      <button onClick={onDone} className="min-h-12 rounded-full bg-ink px-8 text-paper transition-colors motion-reduce:transition-none hover:bg-rose">Done</button>
    </div>
  );

  return (
    <form onSubmit={submit} className="mt-5 space-y-5">
      <div className="space-y-1.5"><label htmlFor="hw-title" className="text-sm text-muted">Title <span className="opacity-70">(optional)</span></label>
        <input id="hw-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} disabled={busy} className={field} placeholder="e.g. The letter from our first trip" /></div>
      <div className="space-y-1.5">
        <label htmlFor="hw-description" className="text-sm text-muted">Description <span className="opacity-70">(optional)</span></label>
        <textarea id="hw-description" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={MAX_DESCRIPTION} rows={4} disabled={busy} className={`${field} py-3 resize-y`} placeholder="Add a note about when this was written or what it means…" />
        <p className="text-right text-xs text-muted">{description.length.toLocaleString()} / 20,000</p>
      </div>
      <div className="space-y-2">
        <p className="text-sm text-muted">Photos of the pages <span className="opacity-70">(up to 50 MB each)</span></p>
        {files.length > 0 && (
          <ul className="space-y-2">
            {files.map((f, i) => (
              <li key={`${f.name}-${i}`} className="flex min-h-11 items-center justify-between gap-3 rounded-2xl bg-cream px-4 text-sm">
                <span className="break-all">{f.name}</span>
                <button type="button" onClick={() => setFiles((l) => l.filter((_, j) => j !== i))} disabled={busy} aria-label={`Remove ${f.name}`} className="grid size-11 shrink-0 place-items-center rounded-full hover:bg-surface"><X size={16} aria-hidden /></button>
              </li>
            ))}
          </ul>
        )}
        <input ref={input} type="file" accept={HANDWRITTEN_ACCEPT} multiple onChange={(e) => pick(e.target.files)} disabled={busy} className="peer sr-only" id="hw-files" />
        <label htmlFor="hw-files" className="flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-2xl border border-dashed border-gold/50 text-sm text-muted transition-colors motion-reduce:transition-none hover:border-rose hover:text-rose peer-focus-visible:border-rose peer-disabled:opacity-60">
          <ImagePlus size={18} aria-hidden />{files.length ? "Add more pages" : "Choose photos"}</label>
        <p className="text-xs text-muted">Both of you will be able to see these photos.</p>
      </div>
      <p role="alert" aria-live="polite" className="min-h-5 text-sm text-rose">{error || progress}</p>
      <div className="flex items-center gap-3">
        <motion.button whileTap={reduce ? undefined : { scale: 0.97 }} type="submit" disabled={busy || !files.length} className="min-h-12 rounded-full bg-ink px-8 text-paper transition-colors motion-reduce:transition-none hover:bg-rose disabled:opacity-60">
          {busy ? "Uploading…" : files.length > 1 ? `Keep these ${files.length} pages` : "Keep this page"}</motion.button>
        <button type="button" onClick={onCancel} disabled={busy} className="min-h-12 rounded-full px-5 text-muted transition-colors motion-reduce:transition-none hover:text-ink">Cancel</button>
      </div>
    </form>
  );
}

/** Edit an existing handwritten letter's title and description. Both partners can edit any shared letter. */
export function HandwrittenEditForm({ letter, onDone, onCancel, onBusyChange }: {
  letter: HandwrittenLetterItem; onDone: () => void; onCancel: () => void; onBusyChange: (busy: boolean) => void;
}) {
  const reduce = useReducedMotion();
  const [title, setTitle] = useState(letter.title ?? "");
  const [description, setDescription] = useState(letter.description ?? "");
  const [busy, setBusyState] = useState(false);
  const [error, setError] = useState("");
  const setBusy = (b: boolean) => { setBusyState(b); onBusyChange(b); };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const trimmedTitle = title.trim();
    const trimmedDescription = description.trim();
    if (trimmedTitle.length > 200) { setError("Title must be 200 characters or fewer."); return; }
    if (trimmedDescription.length > MAX_DESCRIPTION) { setError("Description must be 20,000 characters or fewer."); return; }
    setError("");
    setBusy(true);
    try {
      await updateHandwrittenLetter(createClient(), letter.id, {
        title: trimmedTitle || null,
        description: trimmedDescription || null,
      });
      setBusy(false);
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : genericMessage(err as Error, "handwritten-update"));
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="mt-4 space-y-5">
      <div className="space-y-1.5">
        <label htmlFor="hw-edit-title" className="text-sm text-muted">Title <span className="opacity-70">(optional)</span></label>
        <input id="hw-edit-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} disabled={busy} className={field} placeholder="e.g. The letter from our first trip" />
      </div>
      <div className="space-y-1.5">
        <label htmlFor="hw-edit-description" className="text-sm text-muted">Description <span className="opacity-70">(optional)</span></label>
        <textarea id="hw-edit-description" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={MAX_DESCRIPTION} rows={5} disabled={busy} className={`${field} py-3 resize-y`} placeholder="Add a note about when this was written or what it means…" />
        <p className="text-right text-xs text-muted">{description.length.toLocaleString()} / 20,000</p>
      </div>
      <p role="alert" aria-live="polite" className="min-h-5 text-sm text-rose">{error}</p>
      <div className="flex items-center gap-3">
        <motion.button whileTap={reduce ? undefined : { scale: 0.97 }} type="submit" disabled={busy} className="min-h-12 rounded-full bg-ink px-8 text-paper transition-colors motion-reduce:transition-none hover:bg-rose disabled:opacity-60">
          {busy ? "Saving…" : "Save changes"}</motion.button>
        <button type="button" onClick={onCancel} disabled={busy} className="min-h-12 rounded-full px-5 text-muted transition-colors motion-reduce:transition-none hover:text-ink disabled:opacity-60">Cancel</button>
      </div>
    </form>
  );
}
