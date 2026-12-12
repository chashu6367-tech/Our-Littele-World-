"use client";
import { useEffect, useState } from "react";
import { Check, Download, Share, Smartphone, X } from "lucide-react";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

const DISMISS_KEY = "olw_pwa_install_dismissed_v1";

let cachedPrompt: BeforeInstallPromptEvent | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((fn) => fn());

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    cachedPrompt = e as BeforeInstallPromptEvent;
    notify();
  });
  window.addEventListener("appinstalled", () => {
    cachedPrompt = null;
    notify();
  });
}

function usePwaInstall() {
  const [mounted, setMounted] = useState(false);
  const [promptEvent, setPromptEvent] = useState<BeforeInstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [isIosSafari, setIsIosSafari] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const sync = () => {
      const standalone =
        window.matchMedia("(display-mode: standalone)").matches ||
        ("standalone" in window.navigator && (window.navigator as { standalone?: boolean }).standalone === true);
      const ua = window.navigator.userAgent;
      const ios = /iPad|iPhone|iPod/.test(ua) || (window.navigator.platform === "MacIntel" && window.navigator.maxTouchPoints > 1);
      const safari = ios && /Safari/i.test(ua) && !/CriOS|FxiOS|EdgiOS/i.test(ua);
      let wasDismissed = false;
      try { wasDismissed = window.localStorage.getItem(DISMISS_KEY) === "1"; } catch { /* ignore storage errors */ }

      setInstalled(standalone);
      setIsIosSafari(safari);
      setDismissed(wasDismissed);
      setPromptEvent(cachedPrompt);
      setMounted(true);
    };

    sync();
    listeners.add(sync);
    const mq = window.matchMedia("(display-mode: standalone)");
    mq.addEventListener?.("change", sync);
    return () => {
      listeners.delete(sync);
      mq.removeEventListener?.("change", sync);
    };
  }, []);

  function dismiss() {
    try { window.localStorage.setItem(DISMISS_KEY, "1"); } catch { /* ignore */ }
    setDismissed(true);
    notify();
  }

  async function install() {
    if (!promptEvent || busy) return;
    setBusy(true);
    try {
      await promptEvent.prompt();
      const { outcome } = await promptEvent.userChoice;
      if (outcome === "accepted") {
        cachedPrompt = null;
        setPromptEvent(null);
        setInstalled(true);
      }
    } catch {
      /* prompt rejected or dismissed by browser */
    } finally {
      setBusy(false);
      notify();
    }
  }

  return { mounted, installed, dismissed, isIosSafari, canPrompt: !!promptEvent, busy, install, dismiss };
}

/** Small, unobtrusive installation invitation shown inside WorldShell when installable or on iOS Safari. */
export function InstallBanner() {
  const { mounted, installed, dismissed, isIosSafari, canPrompt, busy, install, dismiss } = usePwaInstall();

  if (!mounted || installed || dismissed || (!canPrompt && !isIosSafari)) return null;

  return (
    <aside aria-label="Install app" className="mb-6 flex items-center justify-between gap-3 rounded-2xl border border-rose/15 bg-blush/45 px-4 py-3 text-sm shadow-soft">
      <div className="flex min-w-0 items-center gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-full bg-paper text-rose">
          {isIosSafari && !canPrompt ? <Share size={16} aria-hidden /> : <Smartphone size={16} aria-hidden />}
        </span>
        <div className="min-w-0">
          <p className="font-medium text-ink">Install Our Little World</p>
          <p className="text-xs text-muted">
            {canPrompt
              ? "Add to your home screen for a calm, full-screen app experience."
              : "In Safari, tap Share then choose “Add to Home Screen”."}
          </p>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        {canPrompt && (
          <button
            type="button"
            onClick={() => void install()}
            disabled={busy}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-ink px-4 text-xs font-medium text-paper transition-colors hover:bg-rose disabled:opacity-60"
          >
            <Download size={14} aria-hidden />{busy ? "Installing…" : "Install"}
          </button>
        )}
        <button
          type="button"
          onClick={dismiss}
          aria-label="Dismiss install invitation"
          className="grid size-11 place-items-center rounded-full text-muted transition-colors hover:bg-paper/70 hover:text-ink"
        >
          <X size={16} aria-hidden />
        </button>
      </div>
    </aside>
  );
}

/** Install control for Settings -> This device, kept separate from Session/App Lock. */
export function InstallSettingsCard() {
  const { mounted, installed, isIosSafari, canPrompt, busy, install } = usePwaInstall();

  return (
    <div className="mt-6 border-t border-ink/10 pt-6">
      <h3 className="font-display text-lg text-ink">Install as app</h3>
      {!mounted ? (
        <p className="mt-1.5 text-sm text-muted">Checking device install support…</p>
      ) : installed ? (
        <p className="mt-1.5 flex items-center gap-2 text-sm text-muted">
          <Check size={16} aria-hidden className="shrink-0 text-rose" />
          Installed on this device. Our Little World is running in app mode.
        </p>
      ) : canPrompt ? (
        <div className="mt-2 space-y-3">
          <p className="text-sm text-muted">Install Our Little World on your home screen or desktop for quick access.</p>
          <button
            type="button"
            onClick={() => void install()}
            disabled={busy}
            className="inline-flex min-h-11 items-center gap-2 rounded-full border border-ink/15 px-5 text-sm transition-colors hover:border-rose hover:text-rose disabled:opacity-60"
          >
            <Download size={15} aria-hidden />{busy ? "Installing…" : "Install app"}
          </button>
        </div>
      ) : isIosSafari ? (
        <p className="mt-1.5 text-sm text-muted">
          On iPhone or iPad, tap the <span className="font-medium text-ink">Share</span> button in Safari and select{" "}
          <span className="font-medium text-ink">Add to Home Screen</span>.
        </p>
      ) : (
        <p className="mt-1.5 text-sm text-muted">
          One-tap install isn&apos;t available in this browser right now (it may already be installed, or your browser requires using its menu&apos;s Install / Add to Home Screen option).
        </p>
      )}
    </div>
  );
}
