"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { motion } from "motion/react";
import { Loader2 } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { saveMessage } from "@/lib/auth/messages";
import { checkRelationshipDate, checkWorldName, MAX_WORLD_NAME } from "@/lib/world/validate";

const field = "min-h-12 w-full rounded-2xl border border-ink/15 bg-white px-4 text-base transition-colors focus:border-rose disabled:opacity-60";
type Errors = { name?: string; date?: string; form?: string };

/**
 * Shared-world fields: either partner may edit them (couple_worlds_update is symmetric). Used by Settings (name + date)
 * and by Us (date only), so both places share one validation and save path. Only changed fields are sent, so saving the date
 * can never overwrite a name the partner changed in the meantime. Membership and partner ids are never touched.
 */
export function WorldForm({ worldId, name: savedName, date: savedDate, only, idPrefix = "w", onSaved, onCancel }: {
  worldId: string; name: string; date: string | null; only?: "date"; idPrefix?: string; onSaved?: () => void; onCancel?: () => void;
}) {
  const router = useRouter();
  const [base, setBase] = useState({ name: savedName, date: savedDate ?? "" });
  const [name, setName] = useState(savedName);
  const [date, setDate] = useState(savedDate ?? "");
  const [errors, setErrors] = useState<Errors>({});
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setStatus("");
    const errs: Errors = {};
    const patch: { name?: string; relationship_start_date?: string | null } = {};
    let nextName = base.name, nextDate = base.date;
    if (!only) {
      const r = checkWorldName(name);
      if (!r.ok) errs.name = r.reason;
      else if (r.value !== base.name) { patch.name = r.value; nextName = r.value; }
    }
    const d = checkRelationshipDate(date);
    if (!d.ok) errs.date = d.reason;
    else if ((d.value ?? "") !== base.date) { patch.relationship_start_date = d.value; nextDate = d.value ?? ""; }
    setErrors(errs);
    if (errs.name || errs.date) return;
    if (!Object.keys(patch).length) { setStatus("Everything is already saved."); return; }
    setBusy(true);
    const { data, error } = await createClient().from("couple_worlds").update(patch).eq("id", worldId).select("id");
    setBusy(false);
    if (error) { setErrors({ form: saveMessage(error, "world-update") }); return; }
    if (!data?.length) { setErrors({ form: "We couldn't find your world to update. Please refresh the page and try again." }); return; }
    setBase({ name: nextName, date: nextDate }); setName(nextName); setDate(nextDate);
    setStatus("Saved. It's updated for both of you.");
    router.refresh(); // layout + pages re-read the world, so names and dates stay in sync everywhere
    onSaved?.();
  }

  return (
    <form onSubmit={submit} className="mt-5 space-y-5" noValidate>
      {!only && (
        <div className="space-y-1.5">
          <label htmlFor={`${idPrefix}-name`} className="text-sm text-muted">World name</label>
          <input id={`${idPrefix}-name`} value={name} onChange={(e) => { setName(e.target.value); setStatus(""); }} maxLength={MAX_WORLD_NAME * 2} required disabled={busy}
            aria-invalid={!!errors.name} aria-describedby={errors.name ? `${idPrefix}-name-err` : undefined} className={field} />
          {errors.name && <p id={`${idPrefix}-name-err`} role="alert" className="text-sm text-rose">{errors.name}</p>}
        </div>
      )}
      <div className="space-y-1.5">
        <label htmlFor={`${idPrefix}-date`} className="text-sm text-muted">Relationship start date <span className="opacity-70">(optional)</span></label>
        <div className="flex items-center gap-2">
          <input id={`${idPrefix}-date`} type="date" value={date} min="0001-01-01" max="9999-12-31" onChange={(e) => { setDate(e.target.value); setStatus(""); }} disabled={busy}
            aria-invalid={!!errors.date} aria-describedby={`${idPrefix}-date-hint${errors.date ? ` ${idPrefix}-date-err` : ""}`} className={field} />
          {date && <button type="button" onClick={() => { setDate(""); setStatus(""); }} disabled={busy} className="min-h-12 shrink-0 rounded-full px-4 text-sm text-muted transition-colors hover:text-rose">Clear</button>}
        </div>
        <p id={`${idPrefix}-date-hint`} className="text-sm text-muted">Past, present or a day still to come: either of you can set or change it.</p>
        {errors.date && <p id={`${idPrefix}-date-err`} role="alert" className="text-sm text-rose">{errors.date}</p>}
      </div>
      <p role="alert" aria-live="polite" className={errors.form ? "text-sm text-rose" : "sr-only"}>{errors.form ?? ""}</p>
      <p role="status" className={status ? "text-sm text-muted" : "sr-only"}>{status}</p>
      <div className="flex items-center gap-3">
        <motion.button whileTap={{ scale: 0.97 }} type="submit" disabled={busy} className="flex min-h-12 items-center gap-2 rounded-full bg-ink px-8 text-paper transition-colors hover:bg-rose disabled:opacity-60">
          {busy ? <><Loader2 size={18} className="animate-spin motion-reduce:animate-none" aria-hidden />Saving…</> : "Save"}</motion.button>
        {onCancel && <button type="button" onClick={onCancel} disabled={busy} className="min-h-12 rounded-full px-5 text-muted transition-colors hover:text-ink">Cancel</button>}
      </div>
    </form>
  );
}
