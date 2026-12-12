"use client";
import { useCallback, useRef, useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { motion, useReducedMotion } from "motion/react";
import { ImagePlus, Images, PenLine, Pencil, Plus, RotateCcw, Trash2 } from "lucide-react";
import { Sheet } from "@/components/Sheet";
import { createClient } from "@/lib/supabase/client";
import { genericMessage } from "@/lib/auth/messages";
import { fetchLetterPhotos, restoreHandwrittenLetter, signPhotos, softDeleteHandwrittenLetter } from "@/lib/data/handwritten";
import { HANDWRITTEN_ACCEPT } from "@/lib/handwritten/media";
import { fmtWritten } from "@/lib/format";
import { MediaGallery } from "@/features/memories/MediaGallery"; // reused unchanged: it only needs { id, kind, url, path, fileName } items
import { LettersTabs } from "./LettersTabs";
import { HandwrittenEditForm, HandwrittenUploadForm, pickPhotos, uploadHandwrittenPhotos } from "./HandwrittenUpload";
import type { MemoryMediaItem } from "@/types/memories";
import type { HandwrittenLetterItem, HandwrittenPhoto } from "@/types/handwritten";

/**
 * Reduced motion is respected explicitly (not only through the app-wide MotionConfig): with the user's "reduce motion" setting on there is no entrance
 * slide, no stagger and no tap-scale; everything simply appears. CSS transitions carry motion-reduce:transition-none for the same reason.
 */
const LIST = { hidden: {}, show: { transition: { staggerChildren: 0.07 } } };
const LIST_STILL = { hidden: {}, show: {} };
const RISE = { hidden: { opacity: 0, y: 16 }, show: { opacity: 1, y: 0 } };
const RISE_STILL = { hidden: { opacity: 1, y: 0 }, show: { opacity: 1, y: 0 } };
const TAP = { scale: 0.97 };
const label = (l: { title: string | null }) => l.title ?? "Handwritten letter";

function LetterCard({ l, partner, onOpen }: { l: HandwrittenLetterItem; partner: string; onOpen: () => void }) {
  const reduce = useReducedMotion();
  return (
    <motion.li variants={reduce ? RISE_STILL : RISE}>
      <button type="button" onClick={onOpen} className="surface group flex min-h-11 w-full flex-col overflow-hidden text-left transition-shadow motion-reduce:transition-none hover:shadow-soft">
        <div className="relative aspect-[4/3] w-full bg-cream">
          {l.coverUrl
            // Lazy, so only covers near the screen are fetched (originals are kept; there are no thumbnails in v1).
            ? /* eslint-disable-next-line @next/next/no-img-element */ <img src={l.coverUrl} alt={`First page of “${label(l)}”`} loading="lazy" decoding="async" className="size-full object-cover" />
            : <span className="grid size-full place-items-center text-muted"><PenLine size={28} aria-hidden /><span className="sr-only">Photo unavailable right now</span></span>}
          {l.photoCount > 1 && <span className="absolute right-3 top-3 inline-flex items-center gap-1 rounded-full bg-ink/70 px-2.5 py-1 text-xs text-paper"><Images size={12} aria-hidden />{l.photoCount} photos</span>}
        </div>
        <div className="p-5">
          <p className="flex flex-wrap items-center gap-2 text-xs text-muted">
            <time dateTime={l.createdAt} suppressHydrationWarning>{fmtWritten(l.createdAt)}</time><span aria-hidden>·</span><span>{l.byMe ? "from you" : `from ${partner}`}</span>
          </p>
          <h2 className="mt-2 break-words font-display text-xl leading-snug">{label(l)}</h2>
        </div>
      </button>
    </motion.li>
  );
}

/** Opens one handwritten letter. Its photos are signed on demand, and either partner can edit, add pages, or move it to Trash. */
function LetterPanel({ letter, worldId, meId, partner, onChanged, onEdited, onDeleted, onBusyChange }: {
  letter: HandwrittenLetterItem; worldId: string; meId: string; partner: string;
  onChanged: () => void; onEdited: () => void; onDeleted: () => void; onBusyChange: (busy: boolean) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [actionError, setActionError] = useState("");
  const [photos, setPhotos] = useState<HandwrittenPhoto[]>([]);
  const [items, setItems] = useState<MemoryMediaItem[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [progress, setProgress] = useState("");
  const input = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      const supabase = createClient();
      const fresh = await fetchLetterPhotos(supabase, letter.id);
      setPhotos(fresh); setItems(await signPhotos(supabase, fresh)); setStatus("ready");
    } catch (e) { genericMessage(e as Error, "handwritten-open"); setStatus("error"); }
  }, [letter.id]);
  useEffect(() => { void load(); }, [load]);

  async function add(files: FileList | null) {
    if (busy) return;
    const { files: ok, problem } = pickPhotos(files);
    if (input.current) input.current.value = "";
    if (!ok.length) { setError(problem); return; }
    setBusy(true); setError(problem);
    try {
      const { added, failed } = await uploadHandwrittenPhotos(createClient(), { worldId, meId, letterId: letter.id, files: ok, onProgress: (d, t) => setProgress(`Uploading ${Math.min(d + 1, t)} of ${t}…`) });
      if (added) onChanged();
      if (failed.length) setError(`${failed.length === 1 ? "One photo" : `${failed.length} photos`} couldn't be uploaded: ${failed.join(", ")}.`);
      await load();
    } catch (e) {
      genericMessage(e as Error, "handwritten-add");
      setError("Something went wrong while adding photos. Please try again.");
    } finally { setProgress(""); setBusy(false); }
  }

  async function handleDelete() {
    if (deleting) return;
    setDeleting(true);
    onBusyChange(true);
    setActionError("");
    try {
      await softDeleteHandwrittenLetter(createClient(), letter.id);
      onBusyChange(false);
      onDeleted();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : genericMessage(err as Error, "handwritten-delete"));
      setDeleting(false);
      onBusyChange(false);
    }
  }

  if (editing) {
    return (
      <HandwrittenEditForm
        letter={letter}
        onBusyChange={onBusyChange}
        onCancel={() => setEditing(false)}
        onDone={() => { setEditing(false); onEdited(); }}
      />
    );
  }

  const unopened = photos.length - items.length;
  return (
    <div className="mt-4 space-y-5">
      <p className="text-sm text-muted">{fmtWritten(letter.createdAt)} · {letter.byMe ? "from you" : `from ${partner}`} · shared with both of you</p>
      {letter.description && (
        <p className="whitespace-pre-wrap rounded-2xl border border-ink/10 bg-blush/35 px-4 py-3 text-sm leading-relaxed text-ink/90">{letter.description}</p>
      )}

      {status === "loading" && <p role="status" className="text-muted">Opening the pages…</p>}
      {status === "error" && (
        <div role="alert" className="space-y-3"><p className="text-rose">We couldn't open these photos. Please try again.</p>
          <button onClick={() => { setStatus("loading"); void load(); }} className="min-h-11 rounded-full border border-ink/15 px-6 transition-colors motion-reduce:transition-none hover:border-rose hover:text-rose">Try again</button></div>
      )}
      {status === "ready" && items.length > 0 && <MediaGallery media={items} title={label(letter)} />}
      {status === "ready" && unopened > 0 && <p className="text-sm text-muted">{unopened === 1 ? "One photo" : `${unopened} photos`} couldn't be opened just now. Close this and open the letter again to retry.</p>}

      <div className="flex flex-wrap items-center gap-3 border-t border-ink/10 pt-5">
        {status === "ready" && (
          <>
            <input ref={input} type="file" accept={HANDWRITTEN_ACCEPT} multiple onChange={(e) => void add(e.target.files)} disabled={busy || deleting} className="peer sr-only" id="hw-add" />
            <label htmlFor="hw-add" className="inline-flex min-h-12 cursor-pointer items-center gap-2 rounded-full border border-ink/15 px-6 transition-colors motion-reduce:transition-none hover:border-rose hover:text-rose peer-focus-visible:border-rose peer-disabled:opacity-60"><ImagePlus size={16} aria-hidden />Add photos</label>
          </>
        )}
        <button type="button" onClick={() => { setConfirmDelete(false); setActionError(""); setEditing(true); }} disabled={busy || deleting} className="inline-flex min-h-12 items-center gap-2 rounded-full border border-ink/15 px-5 text-sm transition-colors motion-reduce:transition-none hover:border-rose hover:text-rose disabled:opacity-60">
          <Pencil size={15} aria-hidden />Edit
        </button>
        {!confirmDelete && (
          <button type="button" onClick={() => { setActionError(""); setConfirmDelete(true); }} disabled={busy || deleting} className="inline-flex min-h-12 items-center gap-2 rounded-full border border-ink/15 px-5 text-sm text-muted transition-colors motion-reduce:transition-none hover:border-rose hover:text-rose disabled:opacity-60">
            <Trash2 size={15} aria-hidden />Delete
          </button>
        )}
      </div>

      {confirmDelete && (
        <div role="alertdialog" aria-label="Move letter to Trash" className="space-y-3 rounded-2xl border border-rose/25 bg-blush/50 p-4">
          <p className="text-sm text-ink">Move this handwritten letter to Trash? All {letter.photoCount === 1 ? "1 page" : `${letter.photoCount} pages`} will be kept safe and either of you can restore it anytime.</p>
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" onClick={() => void handleDelete()} disabled={deleting} className="min-h-11 rounded-full bg-rose px-6 text-sm text-paper transition-opacity hover:opacity-90 disabled:opacity-60">
              {deleting ? "Moving to Trash…" : "Move to Trash"}
            </button>
            <button type="button" onClick={() => setConfirmDelete(false)} disabled={deleting} className="min-h-11 rounded-full px-5 text-sm text-muted transition-colors hover:text-ink disabled:opacity-60">
              Cancel
            </button>
          </div>
        </div>
      )}

      <p role="alert" aria-live="polite" className="min-h-5 text-sm text-rose">{actionError || error || progress}</p>
    </div>
  );
}

export function HandwrittenLettersView({ letters, trashed, worldId, meId, partner }: {
  letters: HandwrittenLetterItem[]; trashed: HandwrittenLetterItem[]; worldId: string; meId: string; partner: string;
}) {
  const router = useRouter();
  const reduce = useReducedMotion();
  const rise = reduce ? RISE_STILL : RISE;
  const [view, setView] = useState<"active" | "trash">("active");
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [formBusy, setFormBusy] = useState(false);
  const [panelBusy, setPanelBusy] = useState(false);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [restoreError, setRestoreError] = useState("");
  const dirty = useRef(false);

  const open = letters.find((l) => l.id === openId);
  const closeOpen = useCallback(() => {
    if (panelBusy) return;
    setOpenId(null);
    if (dirty.current) { dirty.current = false; router.refresh(); }
  }, [panelBusy, router]);
  const markDirty = useCallback(() => { dirty.current = true; }, []);

  async function handleRestore(id: string) {
    if (restoringId !== null) return;
    setRestoringId(id);
    setRestoreError("");
    try {
      await restoreHandwrittenLetter(createClient(), id);
      router.refresh();
    } catch (err) {
      setRestoreError(err instanceof Error ? err.message : genericMessage(err as Error, "handwritten-restore"));
    } finally {
      setRestoringId(null);
    }
  }

  const addButton = (cls: string) => (
    <motion.button whileTap={reduce ? undefined : TAP} onClick={() => setAdding(true)} aria-label="Add handwritten letter" className={cls}>
      <Plus size={18} aria-hidden /><span className="hidden sm:inline">Add handwritten letter</span></motion.button>
  );

  return (
    <motion.div variants={reduce ? LIST_STILL : LIST} initial={reduce ? false : "hidden"} animate="show" className="mx-auto max-w-3xl space-y-10 pt-2">
      <motion.header variants={rise} className="flex items-end justify-between gap-4">
        <div>
          <p className="eyebrow">Letters</p>
          <h1 className="mt-3 font-display text-4xl leading-tight sm:text-5xl">In your own <span className="italic text-rose">handwriting</span>.</h1>
        </div>
        {(letters.length > 0 || trashed.length > 0) && addButton("flex min-h-12 shrink-0 items-center gap-2 rounded-full bg-ink px-5 text-paper transition-colors motion-reduce:transition-none hover:bg-rose")}
      </motion.header>
      <motion.div variants={rise} className="flex flex-wrap items-center justify-between gap-3">
        <LettersTabs current="handwritten" />
        <div className="flex items-center gap-2" role="group" aria-label="Handwritten letter view">
          <button
            type="button"
            onClick={() => { setRestoreError(""); setView("active"); }}
            aria-pressed={view === "active"}
            className={`min-h-10 rounded-full px-4 text-sm transition-colors motion-reduce:transition-none ${view === "active" ? "bg-ink text-paper" : "border border-ink/15 text-muted hover:text-ink"}`}
          >
            Letters ({letters.length})
          </button>
          <button
            type="button"
            onClick={() => { setRestoreError(""); setView("trash"); }}
            aria-pressed={view === "trash"}
            className={`inline-flex min-h-10 items-center gap-1.5 rounded-full px-4 text-sm transition-colors motion-reduce:transition-none ${view === "trash" ? "bg-ink text-paper" : "border border-ink/15 text-muted hover:text-ink"}`}
          >
            <Trash2 size={14} aria-hidden />Trash ({trashed.length})
          </button>
        </div>
      </motion.div>

      {view === "active" ? (
        letters.length === 0 ? (
          <motion.section variants={rise} aria-labelledby="hw-empty" className="surface mx-auto max-w-lg px-8 py-14 text-center">
            <span className="mx-auto grid size-14 place-items-center rounded-full bg-blush text-rose"><PenLine size={24} aria-hidden /></span>
            <h2 id="hw-empty" className="mt-6 font-display text-3xl">Pages written by <span className="italic text-rose">hand</span>, kept safe.</h2>
            <p className="mt-3 text-muted">Photograph a handwritten letter, page by page, and keep it here. Both of you can see it.</p>
            {addButton("mt-7 inline-flex min-h-12 items-center gap-2 rounded-full bg-ink px-8 text-paper transition-colors motion-reduce:transition-none hover:bg-rose")}
          </motion.section>
        ) : (
          <ul className="grid gap-4 sm:grid-cols-2">{letters.map((l) => <LetterCard key={l.id} l={l} partner={partner} onOpen={() => setOpenId(l.id)} />)}</ul>
        )
      ) : (
        <div className="space-y-4">
          {restoreError && <p role="alert" aria-live="polite" className="text-sm text-rose">{restoreError}</p>}
          {trashed.length === 0 ? (
            <motion.section variants={rise} aria-labelledby="hw-trash-empty" className="surface mx-auto max-w-lg px-8 py-12 text-center">
              <span className="mx-auto grid size-12 place-items-center rounded-full bg-blush text-rose"><Trash2 size={20} aria-hidden /></span>
              <h2 id="hw-trash-empty" className="mt-5 font-display text-2xl">Trash is empty.</h2>
              <p className="mt-2 text-sm text-muted">Deleted handwritten letters appear here with all their photos preserved, and either of you can restore them anytime.</p>
            </motion.section>
          ) : (
            <ul className="grid gap-4 sm:grid-cols-2">
              {trashed.map((l) => (
                <li key={l.id} className="surface flex flex-col justify-between gap-4 p-5">
                  <div className="space-y-1.5">
                    <p className="font-display text-xl text-ink">{label(l)}</p>
                    <p className="text-xs text-muted">Deleted {fmtWritten(l.deletedAt ?? l.createdAt)} · {l.byMe ? "from you" : `from ${partner}`}</p>
                    <p className="text-xs text-muted">{l.photoCount} {l.photoCount === 1 ? "page" : "pages"} preserved</p>
                    {l.description && <p className="line-clamp-3 pt-1 text-sm text-muted">{l.description}</p>}
                  </div>
                  <div>
                    <button
                      type="button"
                      onClick={() => void handleRestore(l.id)}
                      disabled={restoringId !== null}
                      className="inline-flex min-h-11 items-center gap-2 rounded-full border border-ink/15 px-5 text-sm transition-colors motion-reduce:transition-none hover:border-rose hover:text-rose disabled:opacity-60"
                    >
                      <RotateCcw size={15} aria-hidden />{restoringId === l.id ? "Restoring…" : "Restore"}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <Sheet open={adding} onClose={() => !formBusy && setAdding(false)} title="Add a handwritten letter">
        <HandwrittenUploadForm worldId={worldId} meId={meId} onBusyChange={setFormBusy} onCancel={() => setAdding(false)} onDone={() => { setAdding(false); router.refresh(); }} />
      </Sheet>
      <Sheet open={!!open} onClose={closeOpen} title={open ? label(open) : "Handwritten letter"}>
        {open && (
          <LetterPanel
            key={open.id}
            letter={open}
            worldId={worldId}
            meId={meId}
            partner={partner}
            onBusyChange={setPanelBusy}
            onChanged={markDirty}
            onEdited={() => router.refresh()}
            onDeleted={() => { setOpenId(null); dirty.current = false; router.refresh(); }}
          />
        )}
      </Sheet>
    </motion.div>
  );
}
