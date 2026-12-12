"use client";
import { useEffect, useState } from "react";
import { Loader2, Lock } from "lucide-react";
import { SignOutButton } from "@/components/SignOutButton";

export function AppLockGate({
  secretKind,
  initialLockedUntil,
  loadError = false,
}: {
  secretKind: "pin" | "password";
  initialLockedUntil: string | null;
  loadError?: boolean;
}) {
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(loadError ? "We couldn't verify your lock status right now. Please try again." : "");
  const [lockedUntil, setLockedUntil] = useState<string | null>(initialLockedUntil);
  const [remainingSec, setRemainingSec] = useState(0);

  useEffect(() => {
    const update = () => {
      if (!lockedUntil) { setRemainingSec(0); return; }
      const diff = Math.max(0, Math.ceil((new Date(lockedUntil).getTime() - Date.now()) / 1000));
      setRemainingSec(diff);
      if (diff === 0) setLockedUntil(null);
    };
    update();
    if (!lockedUntil) return;
    const id = window.setInterval(update, 1000);
    return () => window.clearInterval(id);
  }, [lockedUntil]);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy || !secret || remainingSec > 0) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/app-lock/unlock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ secret }),
      });
      const data = (await res.json().catch(() => null)) as { error?: string; lockedUntil?: string | null; unlocked?: boolean } | null;
      if (!res.ok) {
        if (data?.lockedUntil) setLockedUntil(data.lockedUntil);
        setError(data?.error ?? "Incorrect PIN or password.");
        setSecret("");
        setBusy(false);
        return;
      }
      window.location.replace("/world/home");
    } catch {
      setError("Could not reach the server. Check your connection and try again.");
      setBusy(false);
    }
  }

  return (
    <main className="grid min-h-dvh place-items-center px-6" style={{ background: "radial-gradient(50rem 34rem at 50% 30%, var(--color-blush), var(--color-paper) 70%)" }}>
      <div className="w-full max-w-sm">
        <div className="mx-auto grid size-14 place-items-center rounded-full bg-blush text-rose">
          <Lock size={24} aria-hidden />
        </div>
        <h1 className="mt-5 text-center font-display text-3xl text-ink">Our Little World is <span className="italic text-rose">locked</span>.</h1>
        <p className="mt-2 text-center text-sm text-muted">
          Enter your {secretKind === "pin" ? "PIN" : "password"} to continue.
        </p>

        <form onSubmit={onSubmit} className="surface mt-7 space-y-5 p-7" noValidate>
          <div>
            <label htmlFor="app-lock-secret" className="text-sm text-muted">
              {secretKind === "pin" ? "PIN" : "Password"}
            </label>
            <input
              id="app-lock-secret"
              type="password"
              inputMode={secretKind === "pin" ? "numeric" : "text"}
              autoComplete="current-password"
              autoFocus
              value={secret}
              onChange={(e) => setSecret(e.target.value)}
              disabled={busy || remainingSec > 0}
              className="mt-1.5 min-h-12 w-full rounded-2xl border border-ink/15 bg-white px-4 text-base transition-colors focus:border-rose disabled:opacity-60"
            />
          </div>

          <p role="alert" aria-live="polite" className="min-h-5 text-sm text-rose">
            {remainingSec > 0
              ? `Too many attempts. Try again in ${remainingSec}s.`
              : error}
          </p>

          <button
            type="submit"
            disabled={busy || !secret || remainingSec > 0}
            className="flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-ink text-paper transition-colors hover:bg-rose disabled:opacity-60"
          >
            {busy ? <><Loader2 size={18} className="animate-spin motion-reduce:animate-none" aria-hidden />Unlocking…</> : "Unlock"}
          </button>
        </form>

        <div className="mt-4 flex justify-center">
          <SignOutButton />
        </div>
      </div>
    </main>
  );
}
