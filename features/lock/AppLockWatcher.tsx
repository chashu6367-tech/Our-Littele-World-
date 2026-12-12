"use client";
import { useEffect, useRef, useState } from "react";
import { Lock } from "lucide-react";
import {
  APP_LOCK_CHANNEL,
  type AppLockBroadcast,
  createTabId,
  postAppLockBroadcast,
  requestServerLock,
} from "@/lib/app-lock/client-sync";

interface LockStatusResponse {
  enabled: boolean;
  autoLockSeconds: number;
  locked: boolean;
}

export function AppLockWatcher({ userId }: { userId: string }) {
  const [config, setConfig] = useState<{ enabled: boolean; autoLockSeconds: number }>({
    enabled: false,
    autoLockSeconds: 60,
  });
  const [veil, setVeil] = useState(false);

  const tabIdRef = useRef<string>(createTabId());
  const channelRef = useRef<BroadcastChannel | null>(null);
  const lastActivityAtRef = useRef<number>(Date.now());
  const lastPointerMoveRef = useRef<number>(0);
  const dirtyActivityRef = useRef<boolean>(false);
  const wasHiddenRef = useRef<boolean>(false);
  const lockingRef = useRef<boolean>(false);
  const configRef = useRef(config);
  configRef.current = config;

  function triggerLock(preferBeacon = false) {
    if (lockingRef.current) return;
    lockingRef.current = true;
    setVeil(true);
    postAppLockBroadcast(channelRef.current, {
      type: "locked",
      userId,
      senderId: tabIdRef.current,
    });
    void requestServerLock(preferBeacon).finally(() => {
      window.location.replace("/lock");
    });
  }

  async function refreshStatus(failClosedIfEnabled = false) {
    if (lockingRef.current) return;
    try {
      const res = await fetch("/api/app-lock/status", { cache: "no-store" });
      if (!res.ok) {
        if (failClosedIfEnabled && configRef.current.enabled) triggerLock(false);
        return;
      }
      const data = (await res.json()) as Partial<LockStatusResponse>;
      const enabled = !!data.enabled;
      const autoLockSeconds = typeof data.autoLockSeconds === "number" ? data.autoLockSeconds : 60;
      setConfig({ enabled, autoLockSeconds });
      if (enabled && data.locked) {
        triggerLock(false);
      } else if (enabled) {
        setVeil(false);
      }
    } catch {
      if (failClosedIfEnabled && configRef.current.enabled) {
        triggerLock(false);
      }
    }
  }

  useEffect(() => {
    void refreshStatus(false);

    if (typeof BroadcastChannel !== "undefined") {
      const channel = new BroadcastChannel(APP_LOCK_CHANNEL);
      channelRef.current = channel;
      channel.onmessage = (event: MessageEvent<AppLockBroadcast>) => {
        const msg = event.data;
        if (!msg || msg.userId !== userId || msg.senderId === tabIdRef.current) return;
        if (msg.type === "locked") {
          if (lockingRef.current) return;
          lockingRef.current = true;
          setVeil(true);
          window.location.replace("/lock");
          return;
        }
        if (msg.type === "settings-changed") {
          lastActivityAtRef.current = Date.now();
          dirtyActivityRef.current = false;
          void refreshStatus(true);
        }
      };
    }

    return () => {
      channelRef.current?.close();
      channelRef.current = null;
    };
  }, [userId]);

  useEffect(() => {
    if (!config.enabled) {
      setVeil(false);
      return;
    }

    lastActivityAtRef.current = Date.now();
    dirtyActivityRef.current = false;

    const onActivity = (event: Event) => {
      if (lockingRef.current || document.visibilityState !== "visible") return;
      const now = Date.now();
      if (event.type === "pointermove") {
        if (now - lastPointerMoveRef.current < 1000) return;
        lastPointerMoveRef.current = now;
      }
      lastActivityAtRef.current = now;
      dirtyActivityRef.current = true;
    };

    const onHide = () => {
      if (lockingRef.current || !configRef.current.enabled) return;
      wasHiddenRef.current = true;
      if (configRef.current.autoLockSeconds === 0) {
        setVeil(true);
        postAppLockBroadcast(channelRef.current, {
          type: "locked",
          userId,
          senderId: tabIdRef.current,
        });
        void requestServerLock(true);
      }
    };

    const onResume = () => {
      if (lockingRef.current || !configRef.current.enabled) return;
      if (document.visibilityState !== "visible") return;

      const current = configRef.current;
      if (current.autoLockSeconds === 0) {
        if (wasHiddenRef.current) {
          triggerLock(false);
        }
        return;
      }

      const elapsedMs = Date.now() - lastActivityAtRef.current;
      if (elapsedMs >= current.autoLockSeconds * 1000) {
        triggerLock(false);
        return;
      }

      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        triggerLock(false);
        return;
      }

      void refreshStatus(true);
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        onHide();
      } else {
        onResume();
      }
    };

    const onOffline = () => {
      if (!configRef.current.enabled) return;
      if (configRef.current.autoLockSeconds === 0) {
        setVeil(true);
      }
    };

    window.addEventListener("pointerdown", onActivity, { passive: true });
    window.addEventListener("pointermove", onActivity, { passive: true });
    window.addEventListener("keydown", onActivity, { passive: true });
    window.addEventListener("touchstart", onActivity, { passive: true });
    window.addEventListener("wheel", onActivity, { passive: true });
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("pagehide", onHide);
    window.addEventListener("pageshow", onResume);
    window.addEventListener("online", onResume);
    window.addEventListener("offline", onOffline);

    const idleTimer =
      config.autoLockSeconds > 0
        ? window.setInterval(() => {
            if (lockingRef.current || document.visibilityState !== "visible") return;
            const elapsedMs = Date.now() - lastActivityAtRef.current;
            if (elapsedMs >= config.autoLockSeconds * 1000) {
              triggerLock(false);
            }
          }, 1000)
        : null;

    const heartbeatMs =
      config.autoLockSeconds > 0
        ? Math.max(4_000, Math.min(30_000, Math.floor((config.autoLockSeconds * 1000) / 2)))
        : null;

    const heartbeatTimer =
      heartbeatMs !== null
        ? window.setInterval(async () => {
            if (lockingRef.current || document.visibilityState !== "visible") return;
            if (typeof navigator !== "undefined" && navigator.onLine === false) return;
            const elapsedMs = Date.now() - lastActivityAtRef.current;
            if (!dirtyActivityRef.current || elapsedMs >= config.autoLockSeconds * 1000) return;

            dirtyActivityRef.current = false;
            try {
              const res = await fetch("/api/app-lock/heartbeat", { method: "POST" });
              if (!res.ok) {
                triggerLock(false);
              }
            } catch {
              triggerLock(false);
            }
          }, heartbeatMs)
        : null;

    return () => {
      window.removeEventListener("pointerdown", onActivity);
      window.removeEventListener("pointermove", onActivity);
      window.removeEventListener("keydown", onActivity);
      window.removeEventListener("touchstart", onActivity);
      window.removeEventListener("wheel", onActivity);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("pagehide", onHide);
      window.removeEventListener("pageshow", onResume);
      window.removeEventListener("online", onResume);
      window.removeEventListener("offline", onOffline);
      if (idleTimer !== null) window.clearInterval(idleTimer);
      if (heartbeatTimer !== null) window.clearInterval(heartbeatTimer);
    };
  }, [config.enabled, config.autoLockSeconds, userId]);

  if (!veil) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed inset-0 z-[100] grid place-items-center bg-paper px-6"
    >
      <div className="flex flex-col items-center gap-3 text-center">
        <div className="grid size-14 place-items-center rounded-full bg-blush text-rose">
          <Lock size={24} aria-hidden />
        </div>
        <p className="font-display text-2xl text-ink">Our Little World is locked</p>
      </div>
    </div>
  );
}
