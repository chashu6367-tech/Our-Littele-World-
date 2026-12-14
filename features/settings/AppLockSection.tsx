"use client";
import { useEffect, useRef, useState } from "react";
import { KeyRound, Loader2, Lock, ShieldCheck, ShieldOff } from "lucide-react";
import {
  APP_LOCK_CHANNEL,
  AUTO_LOCK_CHOICES,
  createTabId,
  postAppLockBroadcast,
  requestServerLock,
} from "@/lib/app-lock/client-sync";

type SecretKind = "pin" | "password";
type PanelMode = null | "setup" | "change" | "disable" | "reset";

interface AppLockStatus {
  configured: boolean;
  enabled: boolean;
  secretKind: SecretKind | null;
  autoLockSeconds: number;
  locked: boolean;
  failedAttempts: number;
  lockedUntil: string | null;
}

function autoLockLabel(seconds: number): string {
  return AUTO_LOCK_CHOICES.find((c) => c.value === seconds)?.label ?? "1 minute";
}

function validateClientSecret(kind: SecretKind, secret: string, confirm: string): string | null {
  if (kind === "pin") {
    if (!/^\d{4,12}$/.test(secret)) return "PIN must be 4 to 12 digits.";
  } else {
    if (secret.length < 6 || secret.length > 128 || !secret.trim()) {
      return "Password must be 6 to 128 characters.";
    }
  }
  if (secret !== confirm) return "The two entries do not match.";
  return null;
}

export function AppLockSection({ userId }: { userId: string }) {
  const [status, setStatus] = useState<AppLockStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [panel, setPanel] = useState<PanelMode>(null);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [secretKind, setSecretKind] = useState<SecretKind>("pin");
  const [secret, setSecret] = useState("");
  const [confirmSecret, setConfirmSecret] = useState("");
  const [currentSecret, setCurrentSecret] = useState("");
  const [accountPassword, setAccountPassword] = useState("");
  const [resetAction, setResetAction] = useState<"replace" | "disable">("replace");
  const [autoLockSeconds, setAutoLockSeconds] = useState<number>(60);

  const channelRef = useRef<BroadcastChannel | null>(null);
  const tabIdRef = useRef<string>(createTabId());

  function clearSecrets() {
    setSecret("");
    setConfirmSecret("");
    setCurrentSecret("");
    setAccountPassword("");
  }

  function broadcastSettingsChanged() {
    postAppLockBroadcast(channelRef.current, {
      type: "settings-changed",
      userId,
      senderId: tabIdRef.current,
    });
  }

  async function fetchStatus() {
    setLoading(true);
    setLoadError("");
    try {
      const res = await fetch("/api/app-lock/status", { cache: "no-store" });
      const data = (await res.json().catch(() => null)) as (AppLockStatus & { error?: string }) | null;
      if (!res.ok || !data) {
        setLoadError(data?.error ?? "Could not load App Lock status.");
        setLoading(false);
        return;
      }
      setStatus(data);
      setAutoLockSeconds(typeof data.autoLockSeconds === "number" ? data.autoLockSeconds : 60);
      if (data.secretKind) setSecretKind(data.secretKind);
      setLoading(false);
    } catch {
      setLoadError("Could not reach the server to check App Lock.");
      setLoading(false);
    }
  }

  useEffect(() => {
    if (typeof BroadcastChannel !== "undefined") {
      channelRef.current = new BroadcastChannel(APP_LOCK_CHANNEL);
    }
    void fetchStatus();
    return () => {
      channelRef.current?.close();
      channelRef.current = null;
    };
  }, [userId]);

  function openPanel(next: PanelMode) {
    clearSecrets();
    setError("");
    setNotice("");
    setPanel(next);
  }

  async function handleSetupOrChange(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError("");
    setNotice("");

    const validationError = validateClientSecret(secretKind, secret, confirmSecret);
    if (validationError) {
      setError(validationError);
      return;
    }
    if (panel === "change" && !currentSecret) {
      setError("Enter your current PIN or password first.");
      return;
    }

    setBusy(true);
    try {
      const res = await fetch("/api/app-lock/setup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          secretKind,
          secret,
          ...(panel === "change" ? { currentSecret } : {}),
          autoLockSeconds,
        }),
      });
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) {
        setError(data?.error ?? "Could not save App Lock.");
        setBusy(false);
        return;
      }
      clearSecrets();
      setPanel(null);
      setNotice(panel === "change" ? "Your App Lock secret has been updated." : "App Lock is now enabled on this account.");
      await fetchStatus();
      broadcastSettingsChanged();
    } catch {
      setError("Could not reach the server. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function handleAutoLockChange(nextSeconds: number) {
    if (busy || !status?.configured) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await fetch("/api/app-lock/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ autoLockSeconds: nextSeconds }),
      });
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) {
        setError(data?.error ?? "Could not update auto-lock timing.");
        setBusy(false);
        return;
      }
      setAutoLockSeconds(nextSeconds);
      setNotice(`Auto-lock updated to ${autoLockLabel(nextSeconds).toLowerCase()}.`);
      await fetchStatus();
      broadcastSettingsChanged();
    } catch {
      setError("Could not reach the server. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function handleEnableExisting() {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await fetch("/api/app-lock/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: true, autoLockSeconds }),
      });
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) {
        setError(data?.error ?? "Could not enable App Lock.");
        setBusy(false);
        return;
      }
      setNotice("App Lock is now enabled.");
      await fetchStatus();
      broadcastSettingsChanged();
    } catch {
      setError("Could not reach the server. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDisable(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!currentSecret) {
      setError("Enter your current PIN or password to disable App Lock.");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await fetch("/api/app-lock/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: false, currentSecret }),
      });
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) {
        setError(data?.error ?? "Could not disable App Lock.");
        setBusy(false);
        return;
      }
      clearSecrets();
      setPanel(null);
      setNotice("App Lock has been disabled.");
      await fetchStatus();
      broadcastSettingsChanged();
    } catch {
      setError("Could not reach the server. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function handleReset(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError("");
    setNotice("");

    if (!accountPassword) {
      setError("Enter your account password to continue.");
      return;
    }
    if (resetAction === "replace") {
      const validationError = validateClientSecret(secretKind, secret, confirmSecret);
      if (validationError) {
        setError(validationError);
        return;
      }
    }

    setBusy(true);
    try {
      const res = await fetch("/api/app-lock/reset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          resetAction === "disable"
            ? { accountPassword, disable: true }
            : { accountPassword, secretKind, secret, autoLockSeconds },
        ),
      });
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) {
        setError(data?.error ?? "Could not reset App Lock.");
        setBusy(false);
        return;
      }
      clearSecrets();
      setPanel(null);
      setNotice(
        resetAction === "disable"
          ? "App Lock has been disabled using your account password."
          : "Your App Lock secret has been reset.",
      );
      await fetchStatus();
      broadcastSettingsChanged();
    } catch {
      setError("Could not reach the server. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function handleLockNow() {
    if (busy) return;
    setBusy(true);
    postAppLockBroadcast(channelRef.current, {
      type: "locked",
      userId,
      senderId: tabIdRef.current,
    });
    await requestServerLock(false);
    window.location.replace("/lock");
  }

  return (
    <div className="mt-6 border-t border-ink/10 pt-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-display text-xl">App Lock</h3>
          <p className="mt-1 text-sm text-muted">
            Add a private PIN or password for your account before opening Our Little World.
          </p>
        </div>
        {!loading && status && (
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium ${
              status.enabled ? "bg-blush text-rose" : "bg-cream text-muted"
            }`}
          >
            {status.enabled ? <ShieldCheck size={14} aria-hidden /> : <ShieldOff size={14} aria-hidden />}
            {status.enabled ? "Enabled" : "Disabled"}
          </span>
        )}
      </div>

      {loading && (
        <p className="mt-4 flex items-center gap-2 text-sm text-muted">
          <Loader2 size={16} className="animate-spin motion-reduce:animate-none" aria-hidden />
          Checking App Lock status…
        </p>
      )}

      {!loading && loadError && (
        <div className="mt-4 rounded-2xl bg-blush/60 p-4 text-sm">
          <p className="text-rose">{loadError}</p>
          <button
            type="button"
            onClick={() => void fetchStatus()}
            className="mt-2 min-h-11 rounded-full bg-ink px-5 text-sm text-paper transition-colors hover:bg-rose"
          >
            Try again
          </button>
        </div>
      )}

      {!loading && status && (
        <>
          <p className="mt-3 text-sm text-muted">
            {status.enabled
              ? `Protected with your ${status.secretKind === "password" ? "password" : "PIN"} · Auto-lock: ${autoLockLabel(status.autoLockSeconds)}.`
              : status.configured
                ? `Configured (${status.secretKind === "password" ? "password" : "PIN"}) but currently disabled.`
                : "Not set up yet."}
          </p>

          <div className="mt-4 flex flex-wrap gap-2.5">
            {!status.configured && (
              <button
                type="button"
                onClick={() => openPanel(panel === "setup" ? null : "setup")}
                className="inline-flex min-h-11 items-center gap-2 rounded-full bg-ink px-5 text-sm text-paper transition-colors hover:bg-rose"
              >
                <Lock size={16} aria-hidden />
                Set up App Lock
              </button>
            )}

            {status.configured && !status.enabled && (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleEnableExisting()}
                  className="inline-flex min-h-11 items-center gap-2 rounded-full bg-ink px-5 text-sm text-paper transition-colors hover:bg-rose disabled:opacity-60"
                >
                  <ShieldCheck size={16} aria-hidden />
                  Enable App Lock
                </button>
                <button
                  type="button"
                  onClick={() => openPanel(panel === "setup" ? null : "setup")}
                  className="inline-flex min-h-11 items-center gap-2 rounded-full border border-ink/15 px-5 text-sm text-ink transition-colors hover:border-rose hover:text-rose"
                >
                  <KeyRound size={16} aria-hidden />
                  Replace PIN / password
                </button>
              </>
            )}

            {status.enabled && (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleLockNow()}
                  className="inline-flex min-h-11 items-center gap-2 rounded-full bg-ink px-5 text-sm text-paper transition-colors hover:bg-rose disabled:opacity-60"
                >
                  <Lock size={16} aria-hidden />
                  Lock Now
                </button>
                <button
                  type="button"
                  onClick={() => openPanel(panel === "change" ? null : "change")}
                  className="inline-flex min-h-11 items-center gap-2 rounded-full border border-ink/15 px-5 text-sm text-ink transition-colors hover:border-rose hover:text-rose"
                >
                  Change PIN / password
                </button>
                <button
                  type="button"
                  onClick={() => openPanel(panel === "disable" ? null : "disable")}
                  className="inline-flex min-h-11 items-center gap-2 rounded-full border border-ink/15 px-5 text-sm text-muted transition-colors hover:border-rose hover:text-rose"
                >
                  Disable
                </button>
              </>
            )}

            {status.configured && (
              <button
                type="button"
                onClick={() => openPanel(panel === "reset" ? null : "reset")}
                className="inline-flex min-h-11 items-center px-3 text-sm text-muted underline-offset-4 hover:text-ink hover:underline"
              >
                Forgot PIN or password?
              </button>
            )}
          </div>

          {status.configured && (
            <div className="mt-5">
              <label htmlFor="app-lock-auto-duration" className="block text-sm text-muted">
                Auto-lock timing
              </label>
              <select
                id="app-lock-auto-duration"
                value={autoLockSeconds}
                disabled={busy}
                onChange={(e) => void handleAutoLockChange(Number(e.target.value))}
                className="mt-1.5 min-h-11 w-full max-w-xs rounded-2xl border border-ink/15 bg-field px-4 text-sm transition-colors focus:border-rose disabled:opacity-60"
              >
                {AUTO_LOCK_CHOICES.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
              {autoLockSeconds === 0 && (
                <p className="mt-1.5 max-w-lg text-xs text-muted">
                  Hides the screen as soon as you switch away and attempts to lock right away. If the browser interrupts background requests or is offline, the server lock expires within 60 seconds.
                </p>
              )}
            </div>
          )}

          {(panel === "setup" || panel === "change") && (
            <form onSubmit={handleSetupOrChange} className="mt-5 space-y-4 rounded-2xl bg-cream/70 p-5" noValidate>
              <h4 className="font-display text-lg">
                {panel === "change" ? "Change PIN or password" : "Create your App Lock"}
              </h4>

              {panel === "change" && (
                <div>
                  <label htmlFor="al-current" className="text-sm text-muted">
                    Current PIN or password
                  </label>
                  <input
                    id="al-current"
                    type="password"
                    autoComplete="current-password"
                    value={currentSecret}
                    onChange={(e) => setCurrentSecret(e.target.value)}
                    disabled={busy}
                    className="mt-1.5 min-h-11 w-full rounded-2xl border border-ink/15 bg-field px-4 text-base focus:border-rose"
                  />
                </div>
              )}

              <div>
                <span className="block text-sm text-muted">Lock type</span>
                <div className="mt-1.5 flex gap-2">
                  {(["pin", "password"] as const).map((kind) => (
                    <button
                      key={kind}
                      type="button"
                      onClick={() => {
                        setSecretKind(kind);
                        setSecret("");
                        setConfirmSecret("");
                      }}
                      className={`min-h-11 rounded-full px-4 text-sm transition-colors ${
                        secretKind === kind
                          ? "bg-ink text-paper"
                          : "border border-ink/15 bg-field text-ink hover:border-rose"
                      }`}
                    >
                      {kind === "pin" ? "PIN (4–12 digits)" : "Password (6+ characters)"}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label htmlFor="al-new" className="text-sm text-muted">
                  New {secretKind === "pin" ? "PIN" : "password"}
                </label>
                <input
                  id="al-new"
                  type="password"
                  inputMode={secretKind === "pin" ? "numeric" : "text"}
                  autoComplete="new-password"
                  value={secret}
                  onChange={(e) => setSecret(e.target.value)}
                  disabled={busy}
                  className="mt-1.5 min-h-11 w-full rounded-2xl border border-ink/15 bg-field px-4 text-base focus:border-rose"
                />
              </div>

              <div>
                <label htmlFor="al-confirm" className="text-sm text-muted">
                  Confirm new {secretKind === "pin" ? "PIN" : "password"}
                </label>
                <input
                  id="al-confirm"
                  type="password"
                  inputMode={secretKind === "pin" ? "numeric" : "text"}
                  autoComplete="new-password"
                  value={confirmSecret}
                  onChange={(e) => setConfirmSecret(e.target.value)}
                  disabled={busy}
                  className="mt-1.5 min-h-11 w-full rounded-2xl border border-ink/15 bg-field px-4 text-base focus:border-rose"
                />
              </div>

              {!status.configured && (
                <div>
                  <label htmlFor="al-setup-duration" className="block text-sm text-muted">
                    Auto-lock timing
                  </label>
                  <select
                    id="al-setup-duration"
                    value={autoLockSeconds}
                    disabled={busy}
                    onChange={(e) => setAutoLockSeconds(Number(e.target.value))}
                    className="mt-1.5 min-h-11 w-full rounded-2xl border border-ink/15 bg-field px-4 text-sm focus:border-rose"
                  >
                    {AUTO_LOCK_CHOICES.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="flex flex-wrap gap-2.5 pt-1">
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex min-h-11 items-center gap-2 rounded-full bg-ink px-6 text-sm text-paper transition-colors hover:bg-rose disabled:opacity-60"
                >
                  {busy && <Loader2 size={16} className="animate-spin motion-reduce:animate-none" aria-hidden />}
                  Save App Lock
                </button>
                <button
                  type="button"
                  onClick={() => openPanel(null)}
                  className="inline-flex min-h-11 items-center rounded-full px-5 text-sm text-muted hover:text-ink"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {panel === "disable" && (
            <form onSubmit={handleDisable} className="mt-5 space-y-4 rounded-2xl bg-cream/70 p-5" noValidate>
              <h4 className="font-display text-lg">Disable App Lock</h4>
              <p className="text-sm text-muted">Confirm with your current PIN or password.</p>
              <div>
                <label htmlFor="al-disable-secret" className="text-sm text-muted">
                  Current PIN or password
                </label>
                <input
                  id="al-disable-secret"
                  type="password"
                  autoComplete="current-password"
                  value={currentSecret}
                  onChange={(e) => setCurrentSecret(e.target.value)}
                  disabled={busy}
                  className="mt-1.5 min-h-11 w-full rounded-2xl border border-ink/15 bg-field px-4 text-base focus:border-rose"
                />
              </div>
              <div className="flex flex-wrap gap-2.5">
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex min-h-11 items-center gap-2 rounded-full bg-ink px-6 text-sm text-paper transition-colors hover:bg-rose disabled:opacity-60"
                >
                  {busy && <Loader2 size={16} className="animate-spin motion-reduce:animate-none" aria-hidden />}
                  Disable App Lock
                </button>
                <button
                  type="button"
                  onClick={() => openPanel(null)}
                  className="inline-flex min-h-11 items-center rounded-full px-5 text-sm text-muted hover:text-ink"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {panel === "reset" && (
            <form onSubmit={handleReset} className="mt-5 space-y-4 rounded-2xl bg-cream/70 p-5" noValidate>
              <h4 className="font-display text-lg">Recover App Lock</h4>
              <p className="text-sm text-muted">
                Verify your Our Little World account password to replace or disable your App Lock.
              </p>

              <div>
                <label htmlFor="al-account-pw" className="text-sm text-muted">
                  Account password
                </label>
                <input
                  id="al-account-pw"
                  type="password"
                  autoComplete="current-password"
                  value={accountPassword}
                  onChange={(e) => setAccountPassword(e.target.value)}
                  disabled={busy}
                  className="mt-1.5 min-h-11 w-full rounded-2xl border border-ink/15 bg-field px-4 text-base focus:border-rose"
                />
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setResetAction("replace")}
                  className={`min-h-11 rounded-full px-4 text-sm transition-colors ${
                    resetAction === "replace" ? "bg-ink text-paper" : "border border-ink/15 bg-field text-ink"
                  }`}
                >
                  Set new PIN / password
                </button>
                <button
                  type="button"
                  onClick={() => setResetAction("disable")}
                  className={`min-h-11 rounded-full px-4 text-sm transition-colors ${
                    resetAction === "disable" ? "bg-ink text-paper" : "border border-ink/15 bg-field text-ink"
                  }`}
                >
                  Disable App Lock
                </button>
              </div>

              {resetAction === "replace" && (
                <>
                  <div className="flex gap-2">
                    {(["pin", "password"] as const).map((kind) => (
                      <button
                        key={kind}
                        type="button"
                        onClick={() => {
                          setSecretKind(kind);
                          setSecret("");
                          setConfirmSecret("");
                        }}
                        className={`min-h-11 rounded-full px-4 text-sm transition-colors ${
                          secretKind === kind
                            ? "bg-ink text-paper"
                            : "border border-ink/15 bg-field text-ink"
                        }`}
                      >
                        {kind === "pin" ? "PIN" : "Password"}
                      </button>
                    ))}
                  </div>
                  <div>
                    <label htmlFor="al-reset-new" className="text-sm text-muted">
                      New {secretKind === "pin" ? "PIN" : "password"}
                    </label>
                    <input
                      id="al-reset-new"
                      type="password"
                      inputMode={secretKind === "pin" ? "numeric" : "text"}
                      autoComplete="new-password"
                      value={secret}
                      onChange={(e) => setSecret(e.target.value)}
                      disabled={busy}
                      className="mt-1.5 min-h-11 w-full rounded-2xl border border-ink/15 bg-field px-4 text-base focus:border-rose"
                    />
                  </div>
                  <div>
                    <label htmlFor="al-reset-confirm" className="text-sm text-muted">
                      Confirm new {secretKind === "pin" ? "PIN" : "password"}
                    </label>
                    <input
                      id="al-reset-confirm"
                      type="password"
                      inputMode={secretKind === "pin" ? "numeric" : "text"}
                      autoComplete="new-password"
                      value={confirmSecret}
                      onChange={(e) => setConfirmSecret(e.target.value)}
                      disabled={busy}
                      className="mt-1.5 min-h-11 w-full rounded-2xl border border-ink/15 bg-field px-4 text-base focus:border-rose"
                    />
                  </div>
                </>
              )}

              <div className="flex flex-wrap gap-2.5">
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex min-h-11 items-center gap-2 rounded-full bg-ink px-6 text-sm text-paper transition-colors hover:bg-rose disabled:opacity-60"
                >
                  {busy && <Loader2 size={16} className="animate-spin motion-reduce:animate-none" aria-hidden />}
                  {resetAction === "disable" ? "Disable App Lock" : "Reset App Lock"}
                </button>
                <button
                  type="button"
                  onClick={() => openPanel(null)}
                  className="inline-flex min-h-11 items-center rounded-full px-5 text-sm text-muted hover:text-ink"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {(error || notice) && (
            <p
              role={error ? "alert" : "status"}
              aria-live="polite"
              className={`mt-4 text-sm ${error ? "text-rose" : "text-ink"}`}
            >
              {error || notice}
            </p>
          )}
        </>
      )}
    </div>
  );
}
