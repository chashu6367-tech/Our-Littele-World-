"use client";

import { ArrowDownUp } from "lucide-react";
import type { StoryChapter, StoryFilter, StoryOrder } from "@/types/story";

const FILTER_OPTIONS: { value: StoryFilter; label: string }[] = [
  { value: "all", label: "Everything" },
  { value: "milestone", label: "Milestones" },
  { value: "memory", label: "Memories" },
  { value: "place", label: "Places" },
  { value: "dream", label: "Dreams" },
];

export function StoryChapterNav({
  hasUpcoming,
  chapters,
  activeId,
  order,
  filter,
  counts,
  onSelectChapter,
  onToggleOrder,
  onChangeFilter,
}: {
  hasUpcoming: boolean;
  chapters: StoryChapter[];
  activeId: string | null;
  order: StoryOrder;
  filter: StoryFilter;
  counts: Record<StoryFilter, number>;
  onSelectChapter: (anchorId: string) => void;
  onToggleOrder: () => void;
  onChangeFilter: (next: StoryFilter) => void;
}) {
  const showChapters = hasUpcoming || chapters.length > 0;

  return (
    <div className="sticky top-2 z-30 rounded-[1.5rem] border border-gold/25 bg-paper/90 px-3 py-2.5 shadow-soft backdrop-blur-md md:top-4 sm:px-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {showChapters ? (
          <nav
            aria-label="Story chapters"
            className="flex basis-full flex-wrap items-center gap-1.5 sm:min-w-0 sm:flex-1 sm:basis-auto"
          >
            {hasUpcoming && (
              <button
                type="button"
                onClick={() => onSelectChapter("chapter-upcoming")}
                aria-current={activeId === "chapter-upcoming" ? "location" : undefined}
                className={`inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-xs font-medium transition-colors ${
                  activeId === "chapter-upcoming"
                    ? "bg-ink text-paper"
                    : "border border-gold/30 bg-cream/70 text-ink hover:border-gold"
                }`}
              >
                <span>Ahead</span>
              </button>
            )}
            {chapters.map((chapter) => {
              const id = `chapter-${chapter.year}`;
              const active = activeId === id;
              return (
                <button
                  key={chapter.year}
                  type="button"
                  onClick={() => onSelectChapter(id)}
                  aria-current={active ? "location" : undefined}
                  className={`inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-xs font-medium transition-colors ${
                    active
                      ? "bg-ink text-paper"
                      : "text-muted hover:bg-cream/80 hover:text-ink"
                  }`}
                >
                  <span className="font-display text-sm">{chapter.year}</span>
                  <span className="opacity-65">· {chapter.count}</span>
                </button>
              );
            })}
          </nav>
        ) : (
          <div className="text-xs text-muted">Timeline view</div>
        )}

        <button
          type="button"
          onClick={onToggleOrder}
          aria-pressed={order === "desc"}
          aria-label={
            order === "asc"
              ? "Reading order: First day to Today. Switch to Latest first"
              : "Reading order: Latest first. Switch to First day to Today"
          }
          className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full border border-gold/30 bg-surface px-3.5 text-xs font-medium text-ink transition-colors hover:border-rose hover:text-rose"
        >
          <ArrowDownUp size={13} aria-hidden className="text-gold" />
          <span>{order === "asc" ? "First day → Today" : "Latest first"}</span>
        </button>
      </div>

      <div
        role="group"
        aria-label="Filter story moments"
        className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-ink/8 pt-2"
      >
        {FILTER_OPTIONS.map((opt) => {
          const count = counts[opt.value];
          if (opt.value !== "all" && count === 0) return null;
          const selected = filter === opt.value;
          return (
            <button
              key={opt.value}
              type="button"
              onClick={() => onChangeFilter(opt.value)}
              aria-pressed={selected}
              className={`inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full px-3 text-xs transition-colors ${
                selected
                  ? "bg-blush font-medium text-rose"
                  : "text-muted hover:bg-cream/60 hover:text-ink"
              }`}
            >
              <span>{opt.label}</span>
              <span className="opacity-70">{count}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
