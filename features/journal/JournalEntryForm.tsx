"use client";
import { useEffect, useState } from "react";
import { motion } from "motion/react";
import { Lock, Users } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { genericMessage } from "@/lib/auth/messages";
import type { Visibility } from "@/types/world";
import type { JournalDetail } from "@/types/journal";

// Private first, and the default for a new entry: sharing is an explicit choice.
const VIS: { value: Visibility; icon: typeof Lock; label: string; hint: string }[] = [
  { value: "private", icon: Lock, label: "Only me", hint: "Only you can read this. Your partner won't see it, or know it exists." },
  { value: "shared", icon: Users, label: "Shared", hint: "Both of you can read this." },
];
const MAX_BODY = 20000;
const MAX_TITLE = 200;
const field = "min-h-12 w-full rounded-2xl border border-ink/15 bg-white px-4 text-base transition-colors focus:border-rose disabled:opacity-60";
const ring = "has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-rose";
/** Today in the writer's own time zone (a calendar day, YYYY-MM-DD). Browser-only: it must never run while rendering on the server. */
const todayLocal = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

/** Create or edit a journal entry. world_id / created_by come from the server-derived session; the database rejects anything that doesn't match auth.uid() (RLS). */
export function JournalEntryForm({ worldId, meId, entry, onDone, onCancel }: { worldId: string; meId: string; entry?: JournalDetail; onDone: (id: string) => void; onCancel: () => void }) {
  const editing = !!entry;
  const [title, setTitle] = useState(entry?.title ?? "");
  const [body, setBody] = useState(entry?.body ?? "");
  // An existing entry keeps its own date. A new one defaults to the writer's local calendar day, which the server cannot know (its time zone
  // differs), so the first render is identical on server and browser (empty) and the browser fills the day in right after mounting.
  const [date, setDate] = useState(entry?.entryDate ?? "");
  useEffect(() => { if (!editing) setDate((d) => d || todayLocal()); }, [editing]);
  const [visibility, setVisibility] = useState<Visibility>(entry?.visibility ?? "private");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!body.trim()) { setError("Write a few words first."); return; }
    if (!date) { setError("Choose the date."); return; }
    setBusy(true); setError("");
    const supabase = createClient();
    const values = { title: title.trim() || null, body, entry_date: date, visibility };
    if (editing) {
      const { data, error: err } = await supabase.from("journal_entries").update(values).eq("id", entry.id).select("id");
      if (err || !data?.length) { setError(genericMessage(err, "journal-update")); setBusy(false); return; }
      onDone(entry.id);
    } else {
      const { data, error: err } = await supabase.from("journal_entries").insert({ world_id: worldId, created_by: meId, ...values }).select("id").single();
      if (err || !data) { setError(genericMessage(err, "journal-create")); setBusy(false); return; }
      onDone(data.id);
    }
  }

  return (
    <form onSubmit={submit} className="mt-5 space-y-5" noValidate>
      <div className="space-y-1.5"><label htmlFor="j-title" className="text-sm text-muted">Title <span className="opacity-70">(optional)</span></label>
        <input id="j-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={MAX_TITLE} disabled={busy} className={field} placeholder="A few words for today" /></div>
      <div className="space-y-1.5"><label htmlFor="j-date" className="text-sm text-muted">Date</label>
        <input id="j-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} required disabled={busy} className={field} /></div>
      <div className="space-y-1.5"><label htmlFor="j-body" className="text-sm text-muted">Your entry</label>
        <textarea id="j-body" value={body} onChange={(e) => setBody(e.target.value)} rows={10} maxLength={MAX_BODY} required disabled={busy} aria-describedby="j-count"
          className={`${field} resize-y py-3 leading-relaxed`} placeholder="What's on your mind?" />
        <p id="j-count" className="text-right text-xs text-muted">{body.length.toLocaleString("en-US")} / {MAX_BODY.toLocaleString("en-US")}</p></div>

      <fieldset className="space-y-2" disabled={busy}>
        <legend className="mb-1 text-sm text-muted">Who can read this?</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {VIS.map((v) => (
            <label key={v.value} className={`flex min-h-16 cursor-pointer items-start gap-3 rounded-2xl border p-3.5 transition-colors ${ring} ${visibility === v.value ? "border-rose bg-blush/60" : "border-ink/15 bg-white"}`}>
              <input type="radio" name="visibility" value={v.value} checked={visibility === v.value} onChange={() => setVisibility(v.value)} className="sr-only" />
              <v.icon size={18} aria-hidden className="mt-0.5 shrink-0 text-rose" />
              <span><span className="block font-medium">{v.label}</span><span className="block text-sm text-muted">{v.hint}</span></span>
            </label>
          ))}
        </div>
      </fieldset>

      <p role="alert" aria-live="polite" className="min-h-5 text-sm text-rose">{error}</p>
      <div className="flex items-center gap-3">
        <motion.button whileTap={{ scale: 0.97 }} type="submit" disabled={busy} className="min-h-12 rounded-full bg-ink px-8 text-paper transition-colors hover:bg-rose disabled:opacity-60">
          {busy ? "Saving…" : editing ? "Save changes" : "Keep this entry"}</motion.button>
        <button type="button" onClick={onCancel} disabled={busy} className="min-h-12 rounded-full px-5 text-muted transition-colors hover:text-ink">Cancel</button>
      </div>
    </form>
  );
}
