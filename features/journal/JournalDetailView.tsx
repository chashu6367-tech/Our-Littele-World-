"use client";
import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { motion } from "motion/react";
import { ArrowLeft, Lock, Pencil, Trash2, Users } from "lucide-react";
import { Sheet } from "@/components/Sheet";
import { createClient } from "@/lib/supabase/client";
import { genericMessage } from "@/lib/auth/messages";
import { fmtDate } from "@/lib/format";
import { JournalEntryForm } from "./JournalEntryForm";
import type { JournalDetail } from "@/types/journal";

const rise = { hidden: { opacity: 0, y: 8 }, show: { opacity: 1, y: 0, transition: { duration: 0.16, ease: "easeOut" as const } } };

export function JournalDetailView({ entry, worldId, meId }: { entry: JournalDetail; worldId: string; meId: string }) {
  const router = useRouter();
  const [sheet, setSheet] = useState<null | "edit" | "delete">(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function remove() {
    if (busy) return;
    setBusy(true); setError("");
    // Soft delete only. RLS limits this to the creator; the row is never removed from the client.
    const { data, error: err } = await createClient().from("journal_entries").update({ deleted_at: new Date().toISOString() }).eq("id", entry.id).select("id");
    if (err || !data?.length) { setError(genericMessage(err, "journal-delete")); setBusy(false); return; }
    router.replace("/world/journal"); router.refresh();
  }

  return (
    <motion.article initial="hidden" animate="show" transition={{ staggerChildren: 0.03 }} className="mx-auto max-w-2xl space-y-8 pt-2">
      <motion.div variants={rise}><Link href="/world/journal" className="inline-flex min-h-11 items-center gap-2 text-sm text-muted transition-colors hover:text-ink"><ArrowLeft size={16} aria-hidden />All entries</Link></motion.div>
      <motion.header variants={rise}>
        <p className="text-sm text-muted"><time dateTime={entry.entryDate}>{fmtDate(entry.entryDate)}</time></p>
        {entry.title ? <h1 className="mt-3 break-words font-display text-4xl leading-tight sm:text-5xl">{entry.title}</h1> : <h1 className="mt-3 font-display text-4xl italic leading-tight text-muted sm:text-5xl">Untitled entry</h1>}
        <p className="mt-4 flex items-center gap-2 text-sm text-muted">
          {entry.visibility === "private" ? <span className="flex items-center gap-1.5 text-gold"><Lock size={13} aria-hidden />Only you</span> : <span className="flex items-center gap-1.5"><Users size={13} aria-hidden />Shared</span>}
          <span aria-hidden>·</span>Written by {entry.creatorName}
        </p>
      </motion.header>
      <motion.div variants={rise} className="surface px-6 py-8 sm:px-10 sm:py-10">
        <p className="whitespace-pre-wrap break-words text-lg leading-loose">{entry.body}</p>
      </motion.div>
      {entry.byMe && (
        <motion.div variants={rise} className="flex gap-3 border-t border-ink/10 pt-6">
          <button onClick={() => setSheet("edit")} className="flex min-h-12 items-center gap-2 rounded-full border border-ink/15 px-6 transition-colors hover:border-rose hover:text-rose"><Pencil size={16} aria-hidden />Edit</button>
          <button onClick={() => { setError(""); setSheet("delete"); }} className="flex min-h-12 items-center gap-2 rounded-full px-5 text-muted transition-colors hover:text-rose"><Trash2 size={16} aria-hidden />Delete</button>
        </motion.div>
      )}

      <Sheet open={sheet === "edit"} onClose={() => setSheet(null)} title="Edit entry">
        <JournalEntryForm worldId={worldId} meId={meId} entry={entry} onCancel={() => setSheet(null)} onDone={() => { setSheet(null); router.refresh(); }} />
      </Sheet>
      <Sheet open={sheet === "delete"} onClose={() => !busy && setSheet(null)} title="Delete this entry?">
        <p className="mt-4 text-muted">{entry.title ? <>“{entry.title}”</> : <>This entry</>} will be removed from your world{entry.visibility === "shared" ? ", for both of you" : ""}.</p>
        <p role="alert" aria-live="polite" className="mt-3 min-h-5 text-sm text-rose">{error}</p>
        <div className="mt-3 flex items-center gap-3">
          <button onClick={remove} disabled={busy} className="min-h-12 rounded-full bg-rose px-8 text-media-ink transition-colors hover:bg-ink hover:text-paper disabled:opacity-60">{busy ? "Deleting…" : "Delete entry"}</button>
          <button onClick={() => setSheet(null)} disabled={busy} className="min-h-12 rounded-full px-5 text-muted hover:text-ink">Keep it</button>
        </div>
      </Sheet>
    </motion.article>
  );
}
