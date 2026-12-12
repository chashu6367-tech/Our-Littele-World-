export const APP_LOCK_CHANNEL = "olw-app-lock";

export const AUTO_LOCK_CHOICES = [
  { value: 0, label: "Immediately when leaving the app" },
  { value: 10, label: "10 seconds" },
  { value: 30, label: "30 seconds" },
  { value: 60, label: "1 minute" },
  { value: 300, label: "5 minutes" },
  { value: 600, label: "10 minutes" },
] as const;

export type AppLockBroadcast =
  | { type: "locked"; userId: string; senderId: string }
  | { type: "settings-changed"; userId: string; senderId: string };

export function createTabId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function postAppLockBroadcast(channel: BroadcastChannel | null, message: AppLockBroadcast) {
  try {
    channel?.postMessage(message);
  } catch {
    // Ignore closed or unsupported BroadcastChannel errors.
  }
}

export function requestServerLock(preferBeacon = false): Promise<void> {
  if (preferBeacon && typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
    try {
      const queued = navigator.sendBeacon("/api/app-lock/lock");
      if (queued) return Promise.resolve();
    } catch {
      // Fall back to keepalive fetch below.
    }
  }
  return fetch("/api/app-lock/lock", { method: "POST", keepalive: true })
    .then(() => undefined)
    .catch(() => undefined);
}
