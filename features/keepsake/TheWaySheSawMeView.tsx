"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  ArrowLeft,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Maximize2,
  Minimize2,
  RefreshCw,
  RotateCcw,
  Volume2,
  VolumeX,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  buildBookSpreads,
  clampPageIndex,
  clampSpreadIndex,
  computeProactiveRefreshDelayMs,
  DEFAULT_KEEPSAKE_SIGNED_URL_SECONDS,
  getPreloadPageNumbers,
  primaryPageForSpread,
  spreadIndexForPage,
} from "@/lib/keepsake/pages";
import {
  getSavedMutePreference,
  playPageTurnSound,
  saveMutePreference,
  unlockPageTurnAudio,
} from "@/lib/audio/pageTurn";
import type { KeepsakeBook, KeepsakeLoadResult, KeepsakePage } from "@/types/keepsake";

const FLIP_DURATION_MS = 640;
const SIGN_BACKOFF_MS = 5000;

type FlipState = {
  dir: "next" | "prev";
  fromIdx: number;
  toIdx: number;
};

function PageArtwork({
  page,
  priority,
  retrying,
  onImageError,
  onRetry,
}: {
  page: KeepsakePage | null;
  priority?: boolean;
  retrying?: boolean;
  onImageError?: (page: KeepsakePage) => void;
  onRetry?: (page: KeepsakePage) => void;
}) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);
  const failed = page ? failedUrl === page.url : false;

  if (!page) {
    return <div className="size-full bg-[#1e1719]/40" aria-hidden />;
  }

  return (
    <div
      className={`relative flex size-full items-center justify-center overflow-hidden ${
        page.isCover ? "bg-transparent" : "bg-[#faf6ee]"
      }`}
    >
      {!failed ? (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img
          key={`${page.id}-${retryNonce}`}
          src={page.url}
          alt={page.altText}
          loading={priority ? "eager" : "lazy"}
          decoding="async"
          draggable={false}
          onError={() => {
            setFailedUrl(page.url);
            onImageError?.(page);
          }}
          style={{ filter: "none" }}
          className="size-full select-none object-contain"
        />
      ) : (
        <div className="relative z-20 flex flex-col items-center gap-2.5 px-4 text-center text-xs text-[#6f5e58]">
          <BookOpen size={22} aria-hidden />
          <p>{page.isBlank ? `Blank notebook page (${page.pageNumber} of 27)` : `Page ${page.pageNumber}`}</p>
          <p>Could not load this page cleanly.</p>
          {onRetry && (
            <button
              type="button"
              disabled={retrying}
              onClick={(e) => {
                e.stopPropagation();
                setFailedUrl(null);
                setRetryNonce((n) => n + 1);
                onRetry(page);
              }}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-rose px-4 py-1.5 text-xs font-medium text-media-ink shadow-soft transition-opacity hover:opacity-90 disabled:opacity-55"
            >
              <RefreshCw size={13} className={retrying ? "animate-spin" : ""} aria-hidden />
              <span>{retrying ? "Refreshing..." : "Retry"}</span>
            </button>
          )}
        </div>
      )}

      {page.isBlank && (
        <span className="pointer-events-none absolute bottom-2.5 right-3 rounded-full bg-[#2b2124]/65 px-2.5 py-0.5 text-[11px] font-medium text-[#faf6f0] backdrop-blur-xs">
          Blank page · {page.pageNumber}
        </span>
      )}
    </div>
  );
}

export function TheWaySheSawMeView({ result }: { result: KeepsakeLoadResult }) {
  const reduce = useReducedMotion();

  if (result.status === "unavailable") {
    return (
      <div className="mx-auto max-w-2xl pt-4 md:pt-10">
        <div className="surface space-y-5 px-7 py-12 text-center sm:px-10">
          <p className="eyebrow">OUR YASHNA WORLD · SPECIAL COLLECTION</p>
          <h1 className="font-display text-3xl text-ink sm:text-4xl">The Way She Saw Me</h1>
          <p className="font-display text-base italic text-rose">A Man with True Friendship</p>
          <p className="mx-auto max-w-md text-sm leading-relaxed text-muted">
            {result.reason === "incomplete"
              ? "Some pages of Chandana's book aren't ready right now. Please check back in a moment."
              : "Chandana's book is being prepared for your keepsake shelf and will be ready to open soon."}
          </p>
          <Link
            href="/world/journal"
            prefetch={false}
            className="inline-flex min-h-11 items-center gap-2 rounded-full bg-ink px-6 text-sm text-paper transition-colors hover:bg-rose"
          >
            <ArrowLeft size={16} aria-hidden />
            Back to Journal
          </Link>
        </div>
      </div>
    );
  }

  return (
    <ReadyBookExperience
      initialBook={result.book}
      initialPages={result.pages}
      initialExpiresInSeconds={result.expiresInSeconds}
      source={result.source}
      reduce={!!reduce}
    />
  );
}

function ReadyBookExperience({
  initialBook,
  initialPages,
  initialExpiresInSeconds,
  source,
  reduce,
}: {
  initialBook: KeepsakeBook;
  initialPages: KeepsakePage[];
  initialExpiresInSeconds?: number;
  source: "supabase" | "local-dev";
  reduce: boolean;
}) {
  const [stage, setStage] = useState<"opening" | "reading">("opening");
  const [pages, setPages] = useState<KeepsakePage[]>(initialPages);
  const [isDesktopSpread, setIsDesktopSpread] = useState(true);
  const [spreadIdx, setSpreadIdx] = useState(0);
  const [mobilePageIdx, setMobilePageIdx] = useState(0);
  const [flip, setFlip] = useState<FlipState | null>(null);
  const [muted, setMuted] = useState(false);
  const [zoom, setZoom] = useState<1 | 1.5 | 2>(1);
  const [isNativeFullscreen, setIsNativeFullscreen] = useState(false);
  const [isTheaterExpanded, setIsTheaterExpanded] = useState(false);
  const [statusNote, setStatusNote] = useState("");
  const [isRefreshingUrls, setIsRefreshingUrls] = useState(false);

  const readerStageRef = useRef<HTMLDivElement>(null);
  const swipeStartRef = useRef<{ pointerId: number; x: number; y: number } | null>(null);
  const activePointersRef = useRef<Set<number>>(new Set());
  const justDraggedFlipRef = useRef(false);
  const flipTimeoutRef = useRef<number | null>(null);
  const inFlightRefreshRef = useRef<Promise<boolean> | null>(null);
  const lastSignedAtRef = useRef<number>(Date.now());
  const lastRefreshFailedAtRef = useRef<number>(0);
  const [refreshSchedule, setRefreshSchedule] = useState<{
    issuedAtMs: number;
    expiresInSeconds: number;
  }>(() => ({
    issuedAtMs: lastSignedAtRef.current,
    expiresInSeconds: initialExpiresInSeconds ?? DEFAULT_KEEPSAKE_SIGNED_URL_SECONDS,
  }));

  const pageRatio = useMemo(() => {
    const first = pages[0];
    if (!first || first.width < 1 || first.height < 1) return 0.75;
    return first.width / first.height;
  }, [pages]);

  const spreads = useMemo(() => buildBookSpreads(pages.length), [pages.length]);
  const pageByNumber = useMemo(() => {
    const map = new Map<number, KeepsakePage>();
    for (const p of pages) map.set(p.pageNumber, p);
    return map;
  }, [pages]);

  useEffect(() => {
    setMuted(getSavedMutePreference());
  }, []);

  // Track responsive spread layout (>= 768px two-page spread, < 768px single page)
  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(min-width: 768px)");
    const syncLayout = (matches: boolean) => {
      setIsDesktopSpread((prev) => {
        if (prev === matches) return prev;
        if (matches) {
          setSpreadIdx((s) => clampSpreadIndex(spreadIndexForPage(mobilePageIdx + 1, pages.length), spreads.length));
        } else {
          setMobilePageIdx(clampPageIndex(primaryPageForSpread(spreadIdx, pages.length) - 1, pages.length));
        }
        setFlip(null);
        return matches;
      });
    };
    syncLayout(mq.matches);
    const onChange = (e: MediaQueryListEvent) => syncLayout(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [mobilePageIdx, pages.length, spreadIdx, spreads.length]);

  // Keep native fullscreen state synchronized cleanly
  useEffect(() => {
    if (typeof document === "undefined") return;
    const onFs = () => {
      const fsActive = Boolean(document.fullscreenElement);
      setIsNativeFullscreen(fsActive);
      if (fsActive) setIsTheaterExpanded(true);
    };
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);

  useEffect(() => {
    return () => {
      if (flipTimeoutRef.current !== null) window.clearTimeout(flipTimeoutRef.current);
    };
  }, []);

  const refreshSignedUrls = useCallback(
    async (force = false): Promise<boolean> => {
      if (source !== "supabase") return false;
      if (inFlightRefreshRef.current) return inFlightRefreshRef.current;
      if (!force && Date.now() - lastRefreshFailedAtRef.current < SIGN_BACKOFF_MS) {
        return false;
      }

      const task = (async (): Promise<boolean> => {
        setIsRefreshingUrls(true);
        try {
          const res = await fetch("/api/keepsake/sign", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            credentials: "same-origin",
            cache: "no-store",
            body: JSON.stringify({ slug: initialBook.slug }),
          });
          if (res.status === 423) {
            window.location.replace("/lock");
            return false;
          }
          if (res.status === 401) {
            window.location.replace("/login");
            return false;
          }
          if (!res.ok) {
            lastRefreshFailedAtRef.current = Date.now();
            return false;
          }
          const payload = (await res.json()) as {
            urls?: Record<string, string>;
            expiresInSeconds?: number;
          };
          const urlMap = payload?.urls;
          if (!urlMap || typeof urlMap !== "object") {
            lastRefreshFailedAtRef.current = Date.now();
            return false;
          }
          setPages((prev) =>
            prev.map((p) => ({
              ...p,
              url: typeof urlMap[p.id] === "string" && urlMap[p.id] ? urlMap[p.id] : p.url,
            })),
          );
          const signedAtMs = Date.now();
          lastSignedAtRef.current = signedAtMs;
          lastRefreshFailedAtRef.current = 0;
          setRefreshSchedule((prev) => ({
            issuedAtMs: signedAtMs,
            expiresInSeconds:
              typeof payload.expiresInSeconds === "number" &&
              Number.isFinite(payload.expiresInSeconds) &&
              payload.expiresInSeconds > 0
                ? payload.expiresInSeconds
                : prev.expiresInSeconds,
          }));
          return true;
        } catch {
          lastRefreshFailedAtRef.current = Date.now();
          return false;
        } finally {
          setIsRefreshingUrls(false);
          inFlightRefreshRef.current = null;
        }
      })();

      inFlightRefreshRef.current = task;
      return task;
    },
    [initialBook.slug, source],
  );

  // Proactively refresh signed URLs around ~75% of the server-issued TTL (450s for a 600s URL),
  // coordinating the scheduled timer and tab visibility without issuing duplicate requests.
  useEffect(() => {
    if (source !== "supabase" || typeof document === "undefined") return;
    const delayMs = computeProactiveRefreshDelayMs(refreshSchedule.expiresInSeconds);
    let timerId = 0;

    const triggerIfDueAndVisible = () => {
      if (document.visibilityState !== "visible") return;
      if (Date.now() - lastSignedAtRef.current < delayMs) return;
      void refreshSignedUrls(false);
    };

    const scheduleTimer = () => {
      const msUntilDue = Math.max(0, lastSignedAtRef.current + delayMs - Date.now());
      timerId = window.setTimeout(() => {
        const remaining = lastSignedAtRef.current + delayMs - Date.now();
        if (remaining > 50) {
          scheduleTimer();
          return;
        }
        if (document.visibilityState === "visible") {
          void refreshSignedUrls(false);
        }
      }, Math.min(2_147_483_647, msUntilDue));
    };

    scheduleTimer();
    document.addEventListener("visibilitychange", triggerIfDueAndVisible);

    return () => {
      window.clearTimeout(timerId);
      document.removeEventListener("visibilitychange", triggerIfDueAndVisible);
    };
  }, [refreshSchedule.expiresInSeconds, refreshSchedule.issuedAtMs, refreshSignedUrls, source]);

  const currentIdx = isDesktopSpread ? spreadIdx : mobilePageIdx;
  const maxIdx = isDesktopSpread ? Math.max(0, spreads.length - 1) : Math.max(0, pages.length - 1);
  const canPrev = currentIdx > 0;
  const canNext = currentIdx < maxIdx;

  // Preload neighboring pages silently for crisp flips
  const activeNums = useMemo(() => {
    if (isDesktopSpread) {
      const cur = spreads[spreadIdx];
      return cur ? [cur.left, cur.right] : [1];
    }
    return [mobilePageIdx + 1];
  }, [isDesktopSpread, mobilePageIdx, spreadIdx, spreads]);

  const preloadNums = useMemo(
    () => getPreloadPageNumbers(activeNums, pages.length, 2),
    [activeNums, pages.length],
  );

  useEffect(() => {
    if (stage !== "reading") return;
    const preloadedImages: HTMLImageElement[] = [];
    for (const num of preloadNums) {
      const item = pageByNumber.get(num);
      if (item?.url) {
        const img = new window.Image();
        img.onerror = () => {
          void refreshSignedUrls(false);
        };
        img.src = item.url;
        preloadedImages.push(img);
      }
    }
    return () => {
      for (const img of preloadedImages) {
        img.onerror = null;
      }
    };
  }, [pageByNumber, preloadNums, refreshSignedUrls, stage]);

  const completeFlip = useCallback(
    (targetIdx: number) => {
      if (flipTimeoutRef.current !== null) {
        window.clearTimeout(flipTimeoutRef.current);
        flipTimeoutRef.current = null;
      }
      if (isDesktopSpread) {
        setSpreadIdx(clampSpreadIndex(targetIdx, spreads.length));
      } else {
        setMobilePageIdx(clampPageIndex(targetIdx, pages.length));
      }
      setFlip(null);
    },
    [isDesktopSpread, pages.length, spreads.length],
  );

  const navigateTo = useCallback(
    (targetRaw: number) => {
      const target = isDesktopSpread
        ? clampSpreadIndex(targetRaw, spreads.length)
        : clampPageIndex(targetRaw, pages.length);

      if (target === currentIdx || flip !== null) return;
      setZoom(1);
      playPageTurnSound(muted);

      if (reduce) {
        if (isDesktopSpread) setSpreadIdx(target);
        else setMobilePageIdx(target);
        return;
      }

      const dir = target > currentIdx ? "next" : "prev";
      setFlip({ dir, fromIdx: currentIdx, toIdx: target });
      flipTimeoutRef.current = window.setTimeout(() => {
        completeFlip(target);
      }, FLIP_DURATION_MS + 60);
    },
    [completeFlip, currentIdx, flip, isDesktopSpread, muted, pages.length, reduce, spreads.length],
  );

  const stepPage = useCallback(
    (delta: -1 | 1) => navigateTo(currentIdx + delta),
    [currentIdx, navigateTo],
  );

  const toggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      saveMutePreference(next);
      setStatusNote(next ? "Page turn sound muted" : "Page turn sound unmuted");
      return next;
    });
  }, []);

  const toggleFullscreen = useCallback(async () => {
    if (typeof document !== "undefined" && document.fullscreenElement) {
      try {
        await document.exitFullscreen();
      } catch {
        // Continue clearing fallback state.
      }
      setIsNativeFullscreen(false);
      setIsTheaterExpanded(false);
      return;
    }

    if (isTheaterExpanded) {
      setIsTheaterExpanded(false);
      return;
    }

    const el = readerStageRef.current;
    const nativeSupported =
      typeof document !== "undefined" &&
      Boolean(document.fullscreenEnabled) &&
      typeof el?.requestFullscreen === "function";

    if (nativeSupported && el) {
      try {
        await Promise.race([
          el.requestFullscreen(),
          new Promise<void>((resolve) => window.setTimeout(resolve, 150)),
        ]);
        if (document.fullscreenElement) {
          setIsNativeFullscreen(true);
          setIsTheaterExpanded(true);
          return;
        }
      } catch {
        // Fallback smoothly for iOS Safari / constrained webviews.
      }
    }
    setIsTheaterExpanded(true);
  }, [isTheaterExpanded]);

  const exitReading = useCallback(async () => {
    if (typeof document !== "undefined" && document.fullscreenElement) {
      try {
        await document.exitFullscreen();
      } catch {
        // Ignore if exited concurrently.
      }
    }
    setIsTheaterExpanded(false);
    setZoom(1);
    setFlip(null);
    setStage("opening");
  }, []);

  // Keyboard navigation while reader is open
  useEffect(() => {
    if (stage !== "reading") return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return;

      if (e.key === "ArrowRight") {
        e.preventDefault();
        stepPage(1);
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        stepPage(-1);
      } else if (e.key === "Home") {
        e.preventDefault();
        navigateTo(0);
      } else if (e.key === "End") {
        e.preventDefault();
        navigateTo(maxIdx);
      } else if (e.key === "Escape") {
        if (zoom > 1) {
          e.preventDefault();
          setZoom(1);
        } else if (isNativeFullscreen || isTheaterExpanded) {
          e.preventDefault();
          if (typeof document !== "undefined" && document.fullscreenElement) {
            void document.exitFullscreen().catch(() => {});
          }
          setIsTheaterExpanded(false);
        } else {
          e.preventDefault();
          void exitReading();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [exitReading, isNativeFullscreen, isTheaterExpanded, maxIdx, navigateTo, stage, stepPage, zoom]);

  const coverPage = pageByNumber.get(1) ?? null;

  const currentCounterLabel = useMemo(() => {
    if (isDesktopSpread) {
      return spreads[spreadIdx]?.label ?? `Cover · Page 1 of ${pages.length}`;
    }
    const num = mobilePageIdx + 1;
    const p = pageByNumber.get(num);
    if (p?.isCover) return `Cover · Page 1 of ${pages.length}`;
    if (p?.isBlank) return `Page ${num} of ${pages.length} · Blank final page`;
    return `Page ${num} of ${pages.length}`;
  }, [isDesktopSpread, mobilePageIdx, pageByNumber, pages.length, spreadIdx, spreads]);

  const fullscreenActive = isNativeFullscreen || isTheaterExpanded;

  // Stage 1: Cinematic Opening Screen
  if (stage === "opening") {
    return (
      <motion.div
        initial={reduce ? false : { opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        className="mx-auto max-w-4xl pt-2"
      >
        <div className="mb-5">
          <Link
            href="/world/journal"
            prefetch={false}
            className="inline-flex min-h-11 items-center gap-2 text-sm text-muted transition-colors hover:text-rose"
          >
            <ArrowLeft size={16} aria-hidden />
            Back to Journal
          </Link>
        </div>

        <section
          aria-labelledby="keepsake-title"
          className="surface relative overflow-hidden p-7 sm:p-12"
        >
          <div
            aria-hidden
            className="pointer-events-none absolute -right-20 -top-24 size-80 rounded-full bg-blush/70 blur-3xl"
          />
          <div
            aria-hidden
            className="pointer-events-none absolute -bottom-24 -left-16 size-72 rounded-full bg-gold/20 blur-3xl"
          />

          <div className="relative grid items-center gap-10 md:grid-cols-[1.25fr_0.9fr]">
            <div className="space-y-6">
              <p className="eyebrow">{initialBook.eyebrow}</p>

              <div className="space-y-3">
                <h1
                  id="keepsake-title"
                  className="font-display text-4xl leading-[1.08] text-ink sm:text-5xl lg:text-6xl"
                >
                  {initialBook.title}
                </h1>
                {initialBook.subtitle && (
                  <p className="font-display text-xl italic text-rose sm:text-2xl">
                    {initialBook.subtitle}
                  </p>
                )}
              </div>

              <div className="h-px w-20 bg-gold/60" />

              {initialBook.dedication && (
                <p className="max-w-lg text-base leading-relaxed text-muted sm:text-lg">
                  {initialBook.dedication}
                </p>
              )}

              <p className="text-xs font-medium tracking-[0.2em] text-muted uppercase">
                {initialBook.authorLine}
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-2">
                <motion.button
                  type="button"
                  whileTap={reduce ? undefined : { scale: 0.97 }}
                  onClick={() => {
                    unlockPageTurnAudio();
                    playPageTurnSound(muted);
                    setStage("reading");
                  }}
                  className="inline-flex min-h-12 items-center gap-2.5 rounded-full bg-ink px-7 py-3 text-sm font-medium text-paper shadow-soft transition-colors hover:bg-rose"
                >
                  <BookOpen size={17} aria-hidden />
                  Open the book
                </motion.button>

                <button
                  type="button"
                  onClick={toggleMute}
                  aria-pressed={muted}
                  className="inline-flex min-h-12 items-center gap-2 rounded-full border border-ink/15 bg-field px-5 py-3 text-sm text-muted transition-colors hover:border-rose/40 hover:text-ink"
                >
                  {muted ? <VolumeX size={16} aria-hidden /> : <Volume2 size={16} aria-hidden />}
                  <span>{muted ? "Sound off" : "Page sound on"}</span>
                </button>
              </div>
            </div>

            <div className="mx-auto w-full max-w-[16rem] sm:max-w-[18rem]">
              <motion.div
                whileHover={reduce ? undefined : { y: -4, rotateY: -6 }}
                whileTap={reduce ? undefined : { scale: 0.98 }}
                style={{ perspective: "1200px", aspectRatio: String(pageRatio) }}
                className="group relative block w-full overflow-hidden rounded-r-2xl rounded-l-md border border-ink/15 bg-[#2e2326] shadow-[0_22px_50px_-14px_rgba(20,12,15,0.45)]"
              >
                <button
                  type="button"
                  onClick={() => {
                    unlockPageTurnAudio();
                    playPageTurnSound(muted);
                    setStage("reading");
                  }}
                  aria-label="Open The Way She Saw Me cover"
                  className="absolute inset-0 z-10 cursor-pointer focus-visible:outline-2 focus-visible:outline-rose"
                />
                <span aria-hidden className="pointer-events-none absolute inset-y-0 left-0 z-10 w-3.5 bg-gradient-to-r from-black/45 via-black/15 to-transparent" />
                <span className="absolute inset-0 block">
                  <PageArtwork
                    page={coverPage}
                    priority
                    retrying={isRefreshingUrls}
                    onImageError={() => void refreshSignedUrls(false)}
                    onRetry={() => void refreshSignedUrls(true)}
                  />
                </span>
              </motion.div>
            </div>
          </div>
        </section>
      </motion.div>
    );
  }

  // Stage 2: Immersive 3D Page-Turn Reader (clears WorldShell bottom dock cleanly while staying under AppLock veil z-[100])
  const desktopBaseLeftNum = flip
    ? flip.dir === "next"
      ? spreads[flip.fromIdx]?.left ?? null
      : spreads[flip.toIdx]?.left ?? null
    : spreads[spreadIdx]?.left ?? null;

  const desktopBaseRightNum = flip
    ? flip.dir === "next"
      ? spreads[flip.toIdx]?.right ?? null
      : spreads[flip.fromIdx]?.right ?? null
    : spreads[spreadIdx]?.right ?? null;

  const desktopFlipFrontNum = flip
    ? flip.dir === "next"
      ? spreads[flip.fromIdx]?.right ?? null
      : spreads[flip.fromIdx]?.left ?? null
    : null;

  const desktopFlipBackNum = flip
    ? flip.dir === "next"
      ? spreads[flip.toIdx]?.left ?? null
      : spreads[flip.toIdx]?.right ?? null
    : null;

  const showClosedCoverCentered =
    isDesktopSpread && !flip && spreadIdx === 0;

  return (
    <div
      ref={readerStageRef}
      role="region"
      aria-label={`${initialBook.title} book reader`}
      className="fixed inset-0 z-[60] flex flex-col bg-media-bg text-media-ink"
    >
      {/* Ambient reading desk backdrop */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            "radial-gradient(60rem 40rem at 50% 45%, rgba(168,72,90,0.14), rgba(18,14,16,0.92) 70%)",
        }}
      />

      {/* Top Reader Controls Bar */}
      <header
        className={`relative z-20 flex select-none items-center justify-between gap-2 border-b border-media-ink/10 bg-media-bg/85 backdrop-blur-md transition-all ${
          fullscreenActive
            ? "px-4 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))] sm:px-6"
            : "px-4 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))] sm:px-6"
        }`}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <button
            type="button"
            onClick={() => void exitReading()}
            aria-label="Close reader and return to cover"
            className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-media-ink/15 bg-media-ink/10 px-3.5 text-xs font-medium text-media-ink transition-colors hover:bg-media-ink/20"
          >
            <X size={15} aria-hidden />
            <span className="hidden sm:inline">Cover</span>
          </button>

          <div className="min-w-0">
            <h1 className="truncate font-display text-base leading-tight text-media-ink sm:text-lg">
              {initialBook.title}
            </h1>
            <p className="truncate text-[11px] text-media-ink/70" aria-live="polite">
              {currentCounterLabel}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={() => setZoom((z) => (z === 1 ? 1.5 : z === 1.5 ? 2 : 1))}
            aria-label={zoom === 1 ? "Zoom in" : `Zoom level ${zoom}x, tap to change`}
            className="inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-full border border-media-ink/15 bg-media-ink/10 px-3 text-xs text-media-ink transition-colors hover:bg-media-ink/20"
          >
            {zoom > 1 ? <ZoomOut size={15} aria-hidden /> : <ZoomIn size={15} aria-hidden />}
            <span className="tabular-nums">{zoom}×</span>
          </button>

          <button
            type="button"
            onClick={toggleMute}
            aria-pressed={muted}
            aria-label={muted ? "Unmute page turn sound" : "Mute page turn sound"}
            className="grid size-11 place-items-center rounded-full border border-media-ink/15 bg-media-ink/10 text-media-ink transition-colors hover:bg-media-ink/20"
          >
            {muted ? <VolumeX size={17} aria-hidden /> : <Volume2 size={17} aria-hidden />}
          </button>

          <button
            type="button"
            onClick={() => void toggleFullscreen()}
            aria-pressed={fullscreenActive}
            aria-label={fullscreenActive ? "Exit fullscreen" : "Enter fullscreen"}
            className="grid size-11 place-items-center rounded-full border border-media-ink/15 bg-media-ink/10 text-media-ink transition-colors hover:bg-media-ink/20"
          >
            {fullscreenActive ? <Minimize2 size={17} aria-hidden /> : <Maximize2 size={17} aria-hidden />}
          </button>
        </div>
      </header>

      {/* Main Book Stage */}
      <div
        className={`relative z-10 flex min-h-0 flex-1 px-3 py-3 sm:px-8 sm:py-5 ${
          zoom > 1 ? "items-start justify-start overflow-auto" : "items-center justify-center overflow-hidden"
        }`}
        style={{
          touchAction: zoom > 1 ? "pan-x pan-y pinch-zoom" : "pan-y pinch-zoom",
        }}
        onPointerDown={(e) => {
          activePointersRef.current.add(e.pointerId);
          if (
            zoom > 1 ||
            e.button > 0 ||
            activePointersRef.current.size > 1 ||
            (e.target as HTMLElement | null)?.closest("button, input, a")
          ) {
            swipeStartRef.current = null;
            return;
          }
          swipeStartRef.current = { pointerId: e.pointerId, x: e.clientX, y: e.clientY };
        }}
        onPointerUp={(e) => {
          activePointersRef.current.delete(e.pointerId);
          const start = swipeStartRef.current;
          if (!start || start.pointerId !== e.pointerId || zoom > 1) return;
          swipeStartRef.current = null;
          const dx = e.clientX - start.x;
          const dy = e.clientY - start.y;
          if (Math.abs(dx) >= 40 && Math.abs(dx) > Math.abs(dy) * 1.2) {
            justDraggedFlipRef.current = true;
            window.setTimeout(() => {
              justDraggedFlipRef.current = false;
            }, 80);
            if (dx < 0 && canNext) stepPage(1);
            else if (dx > 0 && canPrev) stepPage(-1);
          }
        }}
        onPointerCancel={(e) => {
          activePointersRef.current.delete(e.pointerId);
          if (swipeStartRef.current?.pointerId === e.pointerId) {
            swipeStartRef.current = null;
          }
        }}
      >
        {isDesktopSpread ? (
          /* Desktop 2-Page Spread Stage with central 3D turning leaf */
          <div
            onDoubleClick={(e) => {
              e.preventDefault();
              window.getSelection()?.removeAllRanges();
              setZoom((z) => (z === 1 ? 1.5 : 1));
            }}
            style={{
              perspective: reduce ? undefined : "2400px",
              aspectRatio: String(pageRatio * 2),
              height:
                zoom > 1
                  ? `${Math.round((fullscreenActive ? 740 : 660) * zoom)}px`
                  : fullscreenActive
                    ? "min(82dvh, calc(94vw / " + (pageRatio * 2).toFixed(4) + "))"
                    : "min(76dvh, calc(92vw / " + (pageRatio * 2).toFixed(4) + "))",
              width: "auto",
            }}
            className="relative m-auto shrink-0 transition-[height] duration-200"
          >
            {/* Closed cover shifts gently right-half center when idle on spread 0 */}
            <div
              className={`relative mx-auto h-full w-full transition-transform duration-500 ${
                showClosedCoverCentered ? "-translate-x-1/4" : "translate-x-0"
              }`}
              style={{ transformStyle: reduce ? undefined : "preserve-3d" }}
            >
              {/* Underlying Left & Right Pages */}
              <div className="grid h-full w-full grid-cols-2">
                {/* Left page base */}
                <div
                  onClick={() => {
                    if (!justDraggedFlipRef.current && zoom === 1 && canPrev) stepPage(-1);
                  }}
                  className={`relative h-full overflow-hidden rounded-l-2xl border border-r-0 border-black/30 shadow-[-12px_20px_44px_rgba(0,0,0,0.45)] ${
                    desktopBaseLeftNum ? "bg-[#faf6ee]" : "pointer-events-none border-transparent bg-transparent shadow-none"
                  } ${zoom === 1 && canPrev ? "cursor-pointer" : ""}`}
                >
                  <PageArtwork
                    page={desktopBaseLeftNum ? pageByNumber.get(desktopBaseLeftNum) ?? null : null}
                    priority
                    retrying={isRefreshingUrls}
                    onImageError={() => void refreshSignedUrls(false)}
                    onRetry={() => void refreshSignedUrls(true)}
                  />
                  {desktopBaseLeftNum !== null && (
                    <div
                      aria-hidden
                      className="pointer-events-none absolute inset-y-0 right-0 w-10 bg-gradient-to-l from-black/22 via-black/8 to-transparent"
                    />
                  )}
                </div>

                {/* Right page base */}
                <div
                  onClick={() => {
                    if (!justDraggedFlipRef.current && zoom === 1 && canNext) stepPage(1);
                  }}
                  className={`relative h-full overflow-hidden rounded-r-2xl border border-l-0 border-black/30 shadow-[12px_20px_44px_rgba(0,0,0,0.45)] ${
                    desktopBaseRightNum === 1 ? "bg-transparent" : "bg-[#faf6ee]"
                  } ${zoom === 1 && canNext ? "cursor-pointer" : ""}`}
                >
                  <PageArtwork
                    page={desktopBaseRightNum ? pageByNumber.get(desktopBaseRightNum) ?? null : null}
                    priority
                    retrying={isRefreshingUrls}
                    onImageError={() => void refreshSignedUrls(false)}
                    onRetry={() => void refreshSignedUrls(true)}
                  />
                  <div
                    aria-hidden
                    className="pointer-events-none absolute inset-y-0 left-0 w-10 bg-gradient-to-r from-black/22 via-black/8 to-transparent"
                  />
                </div>
              </div>

              {/* Central Notebook Spine Highlight when open */}
              {(!showClosedCoverCentered || flip !== null) && (
                <div
                  aria-hidden
                  className="pointer-events-none absolute inset-y-1 left-1/2 z-10 w-1 -translate-x-1/2 rounded-full bg-gradient-to-b from-black/35 via-black/15 to-black/35"
                />
              )}

              {/* Realistic 3D Turning Page Leaf (Desktop) */}
              {flip && !reduce && (
                <motion.div
                  key={`${flip.dir}-${flip.fromIdx}-${flip.toIdx}`}
                  initial={{ rotateY: 0 }}
                  animate={{ rotateY: flip.dir === "next" ? -180 : 180 }}
                  transition={{ duration: FLIP_DURATION_MS / 1000, ease: [0.32, 0.08, 0.24, 1] }}
                  onAnimationComplete={() => completeFlip(flip.toIdx)}
                  style={{
                    transformStyle: "preserve-3d",
                    transformOrigin: flip.dir === "next" ? "left center" : "right center",
                  }}
                  className={`pointer-events-none absolute top-0 z-20 h-full w-1/2 ${
                    flip.dir === "next" ? "left-1/2" : "left-0"
                  }`}
                >
                  {/* Front of turning sheet */}
                  <div
                    style={{ backfaceVisibility: "hidden" }}
                    className={`absolute inset-0 overflow-hidden bg-[#faf6ee] shadow-2xl ${
                      flip.dir === "next" ? "rounded-r-2xl" : "rounded-l-2xl"
                    }`}
                  >
                    <PageArtwork
                      page={desktopFlipFrontNum ? pageByNumber.get(desktopFlipFrontNum) ?? null : null}
                      priority
                      onImageError={() => void refreshSignedUrls(false)}
                    />
                    <motion.div
                      aria-hidden
                      initial={{ opacity: 0.05 }}
                      animate={{ opacity: 0.38 }}
                      transition={{ duration: FLIP_DURATION_MS / 1000 }}
                      className="pointer-events-none absolute inset-0 bg-gradient-to-r from-black/45 via-transparent to-black/25"
                    />
                  </div>

                  {/* Back of turning sheet (revealed past 90deg) */}
                  <div
                    style={{
                      backfaceVisibility: "hidden",
                      transform: "rotateY(180deg)",
                    }}
                    className={`absolute inset-0 overflow-hidden bg-[#faf6ee] shadow-2xl ${
                      flip.dir === "next" ? "rounded-l-2xl" : "rounded-r-2xl"
                    }`}
                  >
                    <PageArtwork
                      page={desktopFlipBackNum ? pageByNumber.get(desktopFlipBackNum) ?? null : null}
                      priority
                      onImageError={() => void refreshSignedUrls(false)}
                    />
                    <motion.div
                      aria-hidden
                      initial={{ opacity: 0.38 }}
                      animate={{ opacity: 0.06 }}
                      transition={{ duration: FLIP_DURATION_MS / 1000 }}
                      className="pointer-events-none absolute inset-0 bg-gradient-to-l from-black/40 via-transparent to-black/15"
                    />
                  </div>
                </motion.div>
              )}
            </div>
          </div>
        ) : (
          /* Mobile Single-Page 3D Reader */
          <div
            onDoubleClick={(e) => {
              e.preventDefault();
              window.getSelection()?.removeAllRanges();
              setZoom((z) => (z === 1 ? 1.5 : 1));
            }}
            style={{
              perspective: reduce ? undefined : "1800px",
              aspectRatio: String(pageRatio),
              width:
                zoom > 1
                  ? `${Math.round(360 * zoom)}px`
                  : fullscreenActive
                    ? "min(94vw, calc(78dvh * " + pageRatio.toFixed(4) + "))"
                    : "min(90vw, calc(70dvh * " + pageRatio.toFixed(4) + "))",
            }}
            className="relative m-auto shrink-0 transition-[width] duration-200"
          >
            {/* Base underlying page */}
            <div className="relative size-full overflow-hidden rounded-r-2xl rounded-l-md border border-black/35 bg-transparent shadow-[0_24px_50px_rgba(0,0,0,0.55)]">
              <PageArtwork
                page={
                  pageByNumber.get(
                    (flip ? (flip.dir === "next" ? flip.toIdx : flip.fromIdx) : mobilePageIdx) + 1,
                  ) ?? null
                }
                priority
                retrying={isRefreshingUrls}
                onImageError={() => void refreshSignedUrls(false)}
                onRetry={() => void refreshSignedUrls(true)}
              />
              <div
                aria-hidden
                className="pointer-events-none absolute inset-y-0 left-0 w-4 bg-gradient-to-r from-black/22 via-black/8 to-transparent"
              />
            </div>

            {/* Active 3D Curling Mobile Leaf */}
            <AnimatePresence>
              {flip && !reduce && (
                <motion.div
                  key={`mobile-${flip.dir}-${flip.fromIdx}-${flip.toIdx}`}
                  initial={{
                    rotateY: flip.dir === "next" ? 0 : -118,
                    opacity: flip.dir === "next" ? 1 : 0.25,
                  }}
                  animate={{
                    rotateY: flip.dir === "next" ? -118 : 0,
                    opacity: flip.dir === "next" ? 0.08 : 1,
                  }}
                  transition={{ duration: (FLIP_DURATION_MS * 0.85) / 1000, ease: [0.32, 0.08, 0.24, 1] }}
                  onAnimationComplete={() => completeFlip(flip.toIdx)}
                  style={{
                    transformOrigin: "left center",
                    backfaceVisibility: "hidden",
                  }}
                  className="pointer-events-none absolute inset-0 z-20 overflow-hidden rounded-r-2xl rounded-l-md border border-black/30 bg-[#faf6ee] shadow-[14px_12px_36px_rgba(0,0,0,0.48)]"
                >
                  <PageArtwork
                    page={
                      pageByNumber.get(
                        (flip.dir === "next" ? flip.fromIdx : flip.toIdx) + 1,
                      ) ?? null
                    }
                    priority
                    onImageError={() => void refreshSignedUrls(false)}
                  />
                  <div
                    aria-hidden
                    className="pointer-events-none absolute inset-0 bg-gradient-to-r from-black/25 via-transparent to-black/15"
                  />
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        )}
      </div>

      {/* Bottom Navigation & Counter Controls */}
      <footer className="relative z-20 select-none border-t border-media-ink/10 bg-media-bg/90 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2.5 backdrop-blur-md sm:px-6">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-3">
          <button
            type="button"
            disabled={!canPrev || flip !== null}
            onClick={() => stepPage(-1)}
            aria-label="Previous page"
            className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-media-ink/18 bg-media-ink/10 px-4 text-xs font-medium text-media-ink transition-colors hover:bg-media-ink/20 disabled:opacity-35"
          >
            <ChevronLeft size={16} aria-hidden />
            <span>Prev</span>
          </button>

          <div className="flex min-w-0 flex-1 flex-col items-center gap-1">
            <label htmlFor="keepsake-page-scrubber" className="sr-only">
              Jump to page or spread
            </label>
            <input
              id="keepsake-page-scrubber"
              type="range"
              min={0}
              max={maxIdx}
              step={1}
              value={currentIdx}
              onChange={(e) => navigateTo(Number(e.target.value))}
              className="h-1.5 w-full max-w-xs cursor-pointer accent-rose"
            />
            <div className="flex items-center gap-2 text-[11px] text-media-ink/75 tabular-nums">
              <span>{currentCounterLabel}</span>
              {currentIdx > 0 && (
                <button
                  type="button"
                  onClick={() => navigateTo(0)}
                  aria-label="Return to cover"
                  className="inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-media-ink/80 transition-colors hover:text-rose"
                >
                  <RotateCcw size={11} aria-hidden />
                  <span>First</span>
                </button>
              )}
            </div>
          </div>

          <button
            type="button"
            disabled={!canNext || flip !== null}
            onClick={() => stepPage(1)}
            aria-label="Next page"
            className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-rose px-4 text-xs font-medium text-media-ink transition-colors hover:opacity-90 disabled:opacity-35"
          >
            <span>Next</span>
            <ChevronRight size={16} aria-hidden />
          </button>
        </div>

        <p role="status" className="sr-only">
          {statusNote}
        </p>
      </footer>
    </div>
  );
}
