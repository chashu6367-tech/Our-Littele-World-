"use client";
import { useState } from "react";
import { LogOut } from "lucide-react";
import { createClient } from "@/lib/supabase/client";

export function SignOutButton({ className = "" }: { className?: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function signOut() {
    if (busy) return;
    setBusy(true); setError("");
    try {
      await fetch("/api/app-lock/lock", { method: "POST" }).catch(() => {});
      // On failure supabase-js keeps the local session and returns the error: we must not pretend the user is signed out.
      const { error: err } = await createClient().auth.signOut();
      if (err) throw err;
    } catch {
      setError("We couldn't sign you out. Check your connection and try again.");
      setBusy(false);
      return;
    }
    window.location.replace("/login"); // full navigation: drops the in-memory router cache so Back cannot show signed-in pages
  }
  return (
    <div>
      <button onClick={signOut} disabled={busy} className={`inline-flex min-h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-full px-3 text-sm text-muted transition-colors hover:text-ink disabled:opacity-60 ${className}`}>
        <LogOut size={18} aria-hidden className="shrink-0" /><span>{busy ? "Signing out…" : "Sign out"}</span>
      </button>
      <p role="alert" aria-live="polite" className={error ? "mt-1 max-w-xs px-4 text-sm text-rose" : "sr-only"}>{error}</p>
    </div>
  );
}
