"use client";
import { useState } from "react";
import { motion } from "motion/react";
import { createClient } from "@/lib/supabase/client";
import { genericMessage } from "@/lib/auth/messages";
import { createSurprise, softDeleteSurprise, updateSurprise } from "@/lib/data/surprises";
import type { SurpriseItem } from "@/types/surprises";

const MAX_CONTENT = 20000;
const field = "min-h-12 w-full rounded-2xl border border-ink/15 bg-field px-4 text-base transition-colors focus:border-rose disabled:opacity-60";

/** Formats an ISO timestamp into `YYYY-MM-DDTHH:mm` in Asia/Kolkata for `<input type="datetime-local">`. */
function toLocalDateTimeInput(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(d);
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}`;
}

/** Create, edit, or soft-delete a surprise. Only the creator can edit or soft-delete (enforced by RLS + trigger). */
export function SurpriseForm({
  worldId,
  meId,
  surprise,
  onDone,
  onCancel,
}: {
  worldId: string;
  meId: string;
  surprise?: SurpriseItem;
  onDone: (id: string) => void;
  onCancel: () => void;
}) {
  const editing = !!surprise;
  const initialUnlock = toLocalDateTimeInput(surprise?.unlockAt ?? null);
  const [title, setTitle] = useState(surprise?.title ?? "");
  const [content, setContent] = useState(surprise?.content ?? "");
  const [unlockInput, setUnlockInput] = useState(initialUnlock);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!title.trim()) { setError("Give this surprise a title."); return; }
    if (!content.trim()) { setError("Write a message for your partner."); return; }

    const unlockChanged = unlockInput !== initialUnlock;
    let parsedUnlock: string | null = null;
    if (unlockInput) {
      const d = new Date(`${unlockInput}:00+05:30`);
      if (Number.isNaN(d.getTime())) { setError("Choose a valid unlock date and time."); return; }
      parsedUnlock = d.toISOString();
    }

    setBusy(true);
    setError("");
    const supabase = createClient();
    try {
      if (editing) {
        const values: { title: string; content: string; unlock_at?: string | null } = {
          title: title.trim(),
          content: content.trim(),
        };
        // Preserve the existing unlock_at timestamp unless the creator explicitly changed it.
        if (unlockChanged) values.unlock_at = parsedUnlock;
        await updateSurprise(supabase, surprise.id, values);
        setBusy(false);
        onDone(surprise.id);
      } else {
        const id = await createSurprise(supabase, {
          worldId,
          meId,
          title: title.trim(),
          content: content.trim(),
          unlockAt: parsedUnlock,
        });
        setBusy(false);
        onDone(id);
      }
    } catch (err) {
      setError(genericMessage(err as Error, editing ? "surprise-update" : "surprise-create"));
      setBusy(false);
    }
  }

  async function handleDelete() {
    if (busy || !surprise) return;
    setBusy(true);
    setError("");
    try {
      await softDeleteSurprise(createClient(), surprise.id);
      setBusy(false);
      onDone(surprise.id);
    } catch (err) {
      setError(genericMessage(err as Error, "surprise-delete"));
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="mt-5 space-y-5" noValidate>
      <div className="space-y-1.5">
        <label htmlFor="s-title" className="text-sm text-muted">Title</label>
        <input
          id="s-title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          maxLength={200}
          required
          disabled={busy}
          className={field}
          placeholder="What are you hiding for them?"
        />
      </div>

      <div className="space-y-1.5">
        <label htmlFor="s-content" className="text-sm text-muted">Message</label>
        <textarea
          id="s-content"
          value={content}
          onChange={(e) => setContent(e.target.value)}
          rows={7}
          maxLength={MAX_CONTENT}
          required
          disabled={busy}
          aria-describedby="s-count"
          className={`${field} resize-y py-3 leading-relaxed`}
          placeholder="Write something special…"
        />
        <p id="s-count" className="text-right text-xs text-muted">
          {content.length.toLocaleString("en-US")} / {MAX_CONTENT.toLocaleString("en-US")}
        </p>
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor="s-unlock" className="text-sm text-muted">
            Unlock date &amp; time <span className="opacity-70">(optional)</span>
          </label>
          {unlockInput && (
            <button
              type="button"
              onClick={() => setUnlockInput("")}
              disabled={busy}
              className="text-xs text-rose hover:underline disabled:opacity-60"
            >
              Unlock immediately
            </button>
          )}
        </div>
        <input
          id="s-unlock"
          type="datetime-local"
          value={unlockInput}
          onChange={(e) => setUnlockInput(e.target.value)}
          disabled={busy}
          className={field}
        />
        <p className="text-xs text-muted">
          Leave blank to share right away, or pick a date and time when your partner can open it.
        </p>
      </div>

      <p role="alert" aria-live="polite" className="min-h-5 text-sm text-rose">{error}</p>

      <div className="flex flex-wrap items-center gap-3">
        <motion.button
          whileTap={{ scale: 0.97 }}
          type="submit"
          disabled={busy}
          className="min-h-12 rounded-full bg-ink px-8 text-paper transition-colors hover:bg-rose disabled:opacity-60"
        >
          {busy ? "Saving…" : editing ? "Save changes" : "Save surprise"}
        </motion.button>
        <button
          type="button"
          onClick={onCancel}
          disabled={busy}
          className="min-h-12 rounded-full px-5 text-muted transition-colors hover:text-ink"
        >
          Cancel
        </button>
        {editing && !confirmDelete && (
          <button
            type="button"
            onClick={() => setConfirmDelete(true)}
            disabled={busy}
            className="ml-auto min-h-11 rounded-full px-4 text-sm text-muted transition-colors hover:text-rose"
          >
            Remove
          </button>
        )}
      </div>

      {editing && confirmDelete && (
        <div role="alertdialog" aria-label="Remove this surprise?" className="space-y-3 rounded-2xl bg-cream p-4">
          <p className="text-sm">Remove this surprise? Your partner will no longer see it.</p>
          <div className="flex gap-3">
            <button
              type="button"
              onClick={() => void handleDelete()}
              disabled={busy}
              className="min-h-11 rounded-full bg-ink px-6 text-paper transition-colors hover:bg-rose disabled:opacity-60"
            >
              {busy ? "Removing…" : "Remove"}
            </button>
            <button
              type="button"
              onClick={() => setConfirmDelete(false)}
              disabled={busy}
              className="min-h-11 rounded-full px-5 text-muted transition-colors hover:text-ink"
            >
              Keep it
            </button>
          </div>
        </div>
      )}
    </form>
  );
}
