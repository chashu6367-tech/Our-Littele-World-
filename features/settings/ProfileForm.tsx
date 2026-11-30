"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { motion } from "motion/react";
import { Loader2 } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { saveMessage } from "@/lib/auth/messages";
import { checkDisplayName, MAX_DISPLAY_NAME } from "@/lib/world/validate";

const field = "min-h-12 w-full rounded-2xl border border-ink/15 bg-white px-4 text-base transition-colors focus:border-rose disabled:opacity-60";

/** Your own display name. meId comes from the server session and RLS (profiles_update: id = auth.uid()) rejects any other row. */
export function ProfileForm({ meId, displayName }: { meId: string; displayName: string | null }) {
  const router = useRouter();
  const [saved, setSaved] = useState(displayName ?? "");
  const [name, setName] = useState(displayName ?? "");
  const [fieldError, setFieldError] = useState("");
  const [formError, setFormError] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);

  if (displayName === null) return (
    <p role="status" className="mt-5 text-muted">We couldn't find your profile yet, so your name can't be changed here. Please try again later.</p>
  );

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setStatus(""); setFormError("");
    const r = checkDisplayName(name);
    if (!r.ok) { setFieldError(r.reason); return; }
    setFieldError("");
    if (r.value === saved) { setName(saved); setStatus("Everything is already saved."); return; }
    setBusy(true);
    const { data, error } = await createClient().from("profiles").update({ display_name: r.value }).eq("id", meId).select("id");
    setBusy(false);
    if (error) { setFormError(saveMessage(error, "profile-update")); return; }
    if (!data?.length) { setFormError("We couldn't find your profile to update. Please refresh the page and try again."); return; }
    setSaved(r.value); setName(r.value); setStatus("Saved.");
    router.refresh(); // the shell, Home and Us read the name again
  }

  return (
    <form onSubmit={submit} className="mt-5 space-y-5" noValidate>
      <div className="space-y-1.5">
        <label htmlFor="me-name" className="text-sm text-muted">Your name</label>
        <input id="me-name" value={name} autoComplete="nickname" onChange={(e) => { setName(e.target.value); setStatus(""); }} maxLength={MAX_DISPLAY_NAME * 2} required disabled={busy}
          aria-invalid={!!fieldError} aria-describedby={fieldError ? "me-name-err" : undefined} className={field} />
        {fieldError && <p id="me-name-err" role="alert" className="text-sm text-rose">{fieldError}</p>}
      </div>
      <p role="alert" aria-live="polite" className={formError ? "text-sm text-rose" : "sr-only"}>{formError}</p>
      <p role="status" className={status ? "text-sm text-muted" : "sr-only"}>{status}</p>
      <motion.button whileTap={{ scale: 0.97 }} type="submit" disabled={busy} className="flex min-h-12 items-center gap-2 rounded-full bg-ink px-8 text-paper transition-colors hover:bg-rose disabled:opacity-60">
        {busy ? <><Loader2 size={18} className="animate-spin motion-reduce:animate-none" aria-hidden />Saving…</> : "Save name"}</motion.button>
    </form>
  );
}
