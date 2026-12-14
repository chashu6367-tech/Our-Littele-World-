"use client";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { motion } from "motion/react";
import { ExternalLink, Lock, Music, Pencil, Plus, Search, Trash2, X } from "lucide-react";
import { Sheet } from "@/components/Sheet";
import { useOpenSongCreate } from "@/components/CreateContext";
import { createClient } from "@/lib/supabase/client";
import { genericMessage } from "@/lib/auth/messages";
import { SongForm } from "./SongForm";
import { SONG_LIMIT, type Song } from "@/types/music";

const list = { hidden: {}, show: { transition: { staggerChildren: 0.07 } } };
const rise = { hidden: { opacity: 0, y: 16 }, show: { opacity: 1, y: 0 } };
const act = "flex min-h-11 items-center gap-2 rounded-full px-4 text-sm transition-colors";
/** Generated artwork tile: no third-party images are ever loaded. Tone is picked from the id so it stays stable. */
const TONES = ["from-blush to-cream text-rose", "from-cream to-blush text-gold", "from-blush to-paper text-rose"];
const tone = (id: string) => TONES[[...id].reduce((a, c) => a + c.charCodeAt(0), 0) % TONES.length];

type Filter = "all" | "shared" | "private";
const FILTERS: { key: Filter; label: string }[] = [{ key: "all", label: "All" }, { key: "shared", label: "Shared" }, { key: "private", label: "Only me" }];
const FILTER_EMPTY: Record<Exclude<Filter, "all">, string> = { shared: "No shared songs yet.", private: "You haven't kept any songs just for yourself yet." };
const FILTER_NAME: Record<Exclude<Filter, "all">, string> = { shared: "Shared", private: "Only me" };
/** Case-insensitive match on title or artist, on the already-loaded rows only. */
const matches = (s: Song, q: string) => !q || s.title.toLocaleLowerCase().includes(q) || (s.artist ?? "").toLocaleLowerCase().includes(q);

function SongCard({ s, partner, onEdit, onDelete }: { s: Song; partner: string; onEdit: (s: Song) => void; onDelete: (s: Song) => void }) {
  const notesId = useId();
  const notesRef = useRef<HTMLParagraphElement>(null);
  const [open, setOpen] = useState(false);
  const [clamped, setClamped] = useState(false);
  // Show the toggle only when the three-line preview really cuts text off (re-measured when the card is resized).
  useEffect(() => {
    const el = notesRef.current;
    if (!el || open) return;
    const check = () => setClamped(el.scrollHeight > el.clientHeight + 1);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [open, s.notes]);
  return (
    <motion.li variants={rise} className="surface flex flex-col p-5">
      <div className="flex items-start gap-4">
        <span aria-hidden className={`relative grid size-16 shrink-0 place-items-center overflow-hidden rounded-2xl bg-gradient-to-br ${tone(s.id)}`}>
          <Music size={26} /><span className="absolute bottom-1 right-1.5 font-display text-xs opacity-60">{s.title.trim().charAt(0).toUpperCase()}</span>
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="break-words font-display text-xl leading-snug">{s.title}</h2>
          {s.artist && <p className="mt-0.5 break-words text-muted">{s.artist}</p>}
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
            {s.visibility === "private" && <span className="inline-flex items-center gap-1 rounded-full bg-ink/70 px-2.5 py-1 text-paper"><Lock size={11} aria-hidden />Only you</span>}
            {!s.byMe && <span className="text-muted">from {partner}</span>}
          </div>
        </div>
      </div>
      {s.notes && (
        <div className="mt-4">
          <p id={notesId} ref={notesRef} className={`whitespace-pre-wrap break-words text-sm text-muted ${open ? "" : "line-clamp-3"}`}>{s.notes}</p>
          {(clamped || open) && (
            <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-controls={notesId}
              className="mt-1 flex min-h-11 items-center text-sm text-rose underline-offset-4 hover:underline">
              {open ? "Show less" : "Read all notes"}<span className="sr-only"> for {s.title}</span>
            </button>
          )}
        </div>
      )}
      {s.link && (
        // Opens in a new tab with no opener and no referrer; the destination host is shown so it's clear where it goes.
        <a href={s.link.url} target="_blank" rel="noopener noreferrer nofollow" referrerPolicy="no-referrer"
          className="mt-4 inline-flex min-h-11 items-center gap-2 self-start rounded-full border border-ink/15 px-5 text-sm transition-colors hover:border-rose hover:text-rose">
          <ExternalLink size={15} aria-hidden />Open on {s.link.host}<span className="sr-only"> (opens in a new tab)</span>
        </a>
      )}
      {s.byMe && (
        <div className="-mx-2 mt-4 flex items-center gap-1 border-t border-ink/10 pt-3">
          <button onClick={() => onEdit(s)} aria-label={`Edit ${s.title}`} className={`${act} text-muted hover:text-ink`}><Pencil size={15} aria-hidden /><span className="sr-only sm:not-sr-only">Edit</span></button>
          <button onClick={() => onDelete(s)} aria-label={`Delete ${s.title}`} className={`${act} text-muted hover:text-rose`}><Trash2 size={15} aria-hidden /><span className="sr-only sm:not-sr-only">Delete</span></button>
        </div>
      )}
    </motion.li>
  );
}

export function MusicView({ songs, worldId, meId, partner }: { songs: Song[]; worldId: string; meId: string; partner: string }) {
  const router = useRouter();
  const openNew = useOpenSongCreate();
  const [editing, setEditing] = useState<Song | null>(null);
  const [deleting, setDeleting] = useState<Song | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const searchId = useId();
  const q = query.trim().toLocaleLowerCase();
  // Everything below works on the rows the server already returned under RLS: no extra requests, and private songs of the
  // partner are never in `songs` in the first place, so no filter or count can reveal them.
  const counts = useMemo<Record<Filter, number>>(() => ({
    all: songs.length, shared: songs.filter((x) => x.visibility === "shared").length, private: songs.filter((x) => x.visibility === "private").length,
  }), [songs]);
  const shown = useMemo(() => songs.filter((x) => (filter === "all" || x.visibility === filter) && matches(x, q)), [songs, filter, q]);
  const searching = q.length > 0;

  async function remove() {
    if (!deleting || busy) return;
    setBusy(true); setError("");
    // Soft delete only; RLS limits this to the creator and the row is never removed from the client.
    const { data, error: err } = await createClient().from("songs").update({ deleted_at: new Date().toISOString() }).eq("id", deleting.id).select("id");
    setBusy(false);
    if (err || !data?.length) { setError(genericMessage(err, "song-delete")); return; }
    setDeleting(null); router.refresh();
  }

  return (
    <motion.div variants={list} initial="hidden" animate="show" className="mx-auto max-w-4xl space-y-10 pt-2">
      <motion.header variants={rise} className="flex items-end justify-between gap-4">
        <div>
          <p className="eyebrow">Music</p>
          <h1 className="mt-3 font-display text-4xl leading-tight sm:text-5xl">The songs that sound like <span className="italic text-rose">us</span>.</h1>
        </div>
        {songs.length > 0 && <motion.button whileTap={{ scale: 0.97 }} onClick={openNew} aria-label="New song" className="flex min-h-12 shrink-0 items-center gap-2 rounded-full bg-ink px-5 text-paper transition-colors hover:bg-rose"><Plus size={18} aria-hidden /><span className="hidden sm:inline">New song</span></motion.button>}
      </motion.header>

      {songs.length === 0 ? (
        <motion.section variants={rise} aria-labelledby="empty" className="surface mx-auto max-w-lg px-8 py-14 text-center">
          <span className="mx-auto grid size-14 place-items-center rounded-full bg-blush text-rose"><Music size={24} aria-hidden /></span>
          <h2 id="empty" className="mt-6 font-display text-3xl">Every love story has a <span className="italic text-rose">soundtrack</span>.</h2>
          <p className="mt-3 text-muted">The song from the first drive, the one you both know the words to. Save a link to it here, shared or just for you.</p>
          <motion.button whileTap={{ scale: 0.97 }} onClick={openNew} className="mt-7 inline-flex min-h-12 items-center gap-2 rounded-full bg-ink px-8 text-paper transition-colors hover:bg-rose"><Plus size={18} aria-hidden />Add your first song</motion.button>
        </motion.section>
      ) : (
        <>
          <motion.div variants={rise} className="space-y-4">
            <div className="relative">
              <label htmlFor={searchId} className="sr-only">Search songs by title or artist</label>
              <Search size={18} aria-hidden className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-muted" />
              <input id={searchId} type="search" value={query} onChange={(e) => setQuery(e.target.value)} autoComplete="off" spellCheck={false}
                placeholder="Search by title or artist"
                className="min-h-12 w-full rounded-full border border-ink/15 bg-field pl-11 pr-12 text-base transition-colors focus:border-rose [&::-webkit-search-cancel-button]:hidden" />
              {query && <button type="button" onClick={() => setQuery("")} aria-label="Clear search" className="absolute right-1 top-1/2 grid size-11 -translate-y-1/2 place-items-center rounded-full text-muted hover:text-ink"><X size={16} aria-hidden /></button>}
            </div>
            <div role="group" aria-label="Filter songs" className="flex flex-wrap gap-2">
              {FILTERS.map((f) => (
                <button key={f.key} type="button" onClick={() => setFilter(f.key)} aria-pressed={filter === f.key}
                  className={`min-h-11 rounded-full px-4 text-sm transition-colors ${filter === f.key ? "bg-blush text-rose" : "text-muted hover:text-ink"}`}>{f.label} <span className="opacity-70">· {counts[f.key]}</span></button>
              ))}
            </div>
            <p role="status" aria-live="polite" className="text-sm text-muted">
              {searching || filter !== "all" ? `Showing ${shown.length} of ${songs.length} ${songs.length === 1 ? "song" : "songs"}.` : ""}
            </p>
          </motion.div>

          {shown.length === 0 ? (
            <motion.section variants={rise} aria-labelledby="no-match" className="surface mx-auto max-w-lg px-8 py-12 text-center">
              <span className="mx-auto grid size-12 place-items-center rounded-full bg-blush text-rose"><Search size={22} aria-hidden /></span>
              <h2 id="no-match" className="mt-5 font-display text-2xl">
                {searching ? <>No songs match &ldquo;{query.trim()}&rdquo;{filter !== "all" ? <> in {FILTER_NAME[filter]}</> : null}.</> : FILTER_EMPTY[filter as Exclude<Filter, "all">]}
              </h2>
              <p className="mt-2 text-muted">{searching ? "Check the spelling, or try part of the title or the artist's name." : "Try another filter to see the rest of your songs."}</p>
              <div className="mt-6 flex flex-wrap justify-center gap-2">
                {searching && <button type="button" onClick={() => setQuery("")} className="min-h-11 rounded-full border border-ink/15 px-5 text-sm transition-colors hover:border-rose hover:text-rose">Clear search</button>}
                {filter !== "all" && <button type="button" onClick={() => setFilter("all")} className="min-h-11 rounded-full border border-ink/15 px-5 text-sm transition-colors hover:border-rose hover:text-rose">Show all songs</button>}
              </div>
            </motion.section>
          ) : (
            <ul className="grid gap-5 sm:grid-cols-2">
              {shown.map((s) => <SongCard key={s.id} s={s} partner={partner} onEdit={(x) => { setError(""); setEditing(x); }} onDelete={(x) => { setError(""); setDeleting(x); }} />)}
            </ul>
          )}

          <motion.p variants={rise} className="text-center text-xs text-muted">
            This page shows up to the {SONG_LIMIT} most recent songs.{songs.length >= SONG_LIMIT ? " You have reached that limit, so older songs may not be shown here." : ""}
          </motion.p>
        </>
      )}

      <Sheet open={!!editing} onClose={() => setEditing(null)} title="Edit song">
        {editing && <SongForm key={editing.id} worldId={worldId} meId={meId} song={editing} onCancel={() => setEditing(null)} onDone={() => { setEditing(null); router.refresh(); }} />}
      </Sheet>
      <Sheet open={!!deleting} onClose={() => !busy && setDeleting(null)} title="Delete this song?">
        <p className="mt-4 text-muted">“{deleting?.title}” will be removed from your world{deleting?.visibility === "shared" ? ", for both of you" : ""}.</p>
        <p role="alert" aria-live="polite" className="mt-3 min-h-5 text-sm text-rose">{deleting ? error : ""}</p>
        <div className="mt-3 flex items-center gap-3">
          <button onClick={remove} disabled={busy} className="min-h-12 rounded-full bg-rose px-8 text-media-ink transition-colors hover:bg-ink hover:text-paper disabled:opacity-60">{busy ? "Deleting…" : "Delete song"}</button>
          <button onClick={() => setDeleting(null)} disabled={busy} className="min-h-12 rounded-full px-5 text-muted hover:text-ink">Keep it</button>
        </div>
      </Sheet>
    </motion.div>
  );
}
