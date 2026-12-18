"use client";

import { motion, useReducedMotion } from "motion/react";
import { BookHeart, Plus } from "lucide-react";
import { fmtDate } from "@/lib/format";

export function StoryHero({
  worldName,
  meName,
  partnerName,
  relationshipStartDate,
  total,
  yearSpan,
  milestoneCount,
  memoryCount,
  onNewMilestone,
}: {
  worldName: string;
  meName: string;
  partnerName: string | null;
  relationshipStartDate: string | null;
  total: number;
  yearSpan: string | null;
  milestoneCount: number;
  memoryCount: number;
  onNewMilestone: () => void;
}) {
  const reduced = useReducedMotion();

  return (
    <motion.header
      initial={reduced ? { opacity: 1 } : { opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: reduced ? 0 : 0.28, ease: "easeOut" }}
      className="surface relative isolate overflow-hidden border border-gold/25 px-6 py-8 sm:px-10 sm:py-11"
    >
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 -z-10"
        style={{
          background:
            "radial-gradient(ellipse at 92% 10%, color-mix(in srgb, var(--color-gold) 14%, transparent), transparent 56%), radial-gradient(ellipse at 8% 92%, color-mix(in srgb, var(--color-blush) 48%, transparent), transparent 58%)",
        }}
      />

      <div className="flex flex-col justify-between gap-8 lg:flex-row lg:items-end">
        <div className="max-w-2xl">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="inline-flex size-7 items-center justify-center rounded-full border border-gold/30 bg-paper/80 text-gold">
              <BookHeart size={14} aria-hidden />
            </span>
            <p className="eyebrow">
              {worldName} <span aria-hidden>·</span> Our Story
            </p>
          </div>

          <h1 className="mt-4 font-display text-4xl leading-[1.08] tracking-tight sm:text-5xl">
            The days that made <span className="italic text-rose">us</span>.
          </h1>

          <p className="mt-3 max-w-xl text-base leading-relaxed text-muted sm:text-lg">
            A quiet chronicle of milestones, kept memories, places walked, and dreams brought to life — held in order by{" "}
            <span className="text-ink">
              {meName}
              {partnerName ? ` & ${partnerName}` : ""}
            </span>
            .
          </p>

          {(relationshipStartDate || yearSpan || total > 0) && (
            <div className="mt-6 flex flex-wrap items-center gap-2 text-xs text-muted sm:gap-2.5">
              {relationshipStartDate && (
                <span className="inline-flex min-h-8 items-center rounded-full border border-gold/30 bg-paper/75 px-3 text-ink">
                  Beginning {fmtDate(relationshipStartDate)}
                </span>
              )}
              {yearSpan && (
                <span className="inline-flex min-h-8 items-center rounded-full border border-ink/10 bg-paper/75 px-3">
                  {yearSpan}
                </span>
              )}
              {total > 0 && (
                <span className="inline-flex min-h-8 items-center rounded-full border border-ink/10 bg-paper/75 px-3">
                  {total} {total === 1 ? "moment" : "moments"}
                  {milestoneCount > 0 ? ` · ${milestoneCount} ${milestoneCount === 1 ? "milestone" : "milestones"}` : ""}
                  {memoryCount > 0 ? ` · ${memoryCount} ${memoryCount === 1 ? "memory" : "memories"}` : ""}
                </span>
              )}
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center">
          <motion.button
            type="button"
            whileTap={reduced ? undefined : { scale: 0.97 }}
            onClick={onNewMilestone}
            aria-label="Mark a new milestone"
            className="inline-flex min-h-12 items-center gap-2.5 rounded-full bg-ink px-6 text-sm font-medium text-paper shadow-soft transition-colors hover:bg-rose hover:text-media-ink"
          >
            <Plus size={17} aria-hidden />
            <span>Mark a day</span>
          </motion.button>
        </div>
      </div>
    </motion.header>
  );
}
