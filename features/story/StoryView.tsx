"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { motion, useReducedMotion } from "motion/react";
import { BookHeart, Plus } from "lucide-react";
import { useOpenMilestoneCreate } from "@/components/CreateContext";
import { Sheet } from "@/components/Sheet";
import { fmtDate } from "@/lib/format";
import { buildStoryBook, countEntriesByKind } from "@/lib/story/timeline";
import type { StoryDayCluster, StoryEntry, StoryFilter, StoryOrder } from "@/types/story";
import { MilestoneForm } from "./MilestoneForm";
import { StoryChapterNav } from "./StoryChapterNav";
import { StoryEntryCard } from "./StoryEntryCard";
import { StoryHero } from "./StoryHero";

function DayTimelineSection({
  days,
  partner,
  firstCoverKey,
  onEditMilestone,
}: {
  days: StoryDayCluster[];
  partner: string;
  firstCoverKey: string | null;
  onEditMilestone: (entry: StoryEntry) => void;
}) {
  return (
    <ol className="mt-6 space-y-8 border-l border-gold/35 pl-5 sm:pl-8">
      {days.map((day) => {
        const hasMilestone = day.items.some((i) => i.kind === "milestone");
        return (
          <li key={day.date} className="relative space-y-3">
            <span
              aria-hidden
              className={`absolute -left-[1.68rem] top-1.5 size-2.5 rounded-full ring-4 ring-paper sm:-left-[2.36rem] ${
                hasMilestone ? "bg-rose" : "bg-gold"
              }`}
            />

            <div className="flex flex-wrap items-center gap-2.5">
              <time
                dateTime={day.date}
                className="font-display text-lg tracking-tight text-ink sm:text-xl"
              >
                {fmtDate(day.date)}
              </time>
              {day.items.length > 1 && (
                <span className="inline-flex items-center rounded-full border border-gold/30 bg-cream/70 px-2.5 py-0.5 text-xs text-muted">
                  {day.items.length} moments together
                </span>
              )}
            </div>

            <div className="space-y-4">
              {day.items.map((entry) => (
                <StoryEntryCard
                  key={entry.key}
                  entry={entry}
                  partner={partner}
                  eagerImage={firstCoverKey === entry.key}
                  onEditMilestone={onEditMilestone}
                />
              ))}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export function StoryView({
  entries,
  today,
  truncated,
  worldId,
  meId,
  meName,
  partner,
  worldName,
  relationshipStartDate,
}: {
  entries: StoryEntry[];
  today: string;
  truncated: boolean;
  worldId: string;
  meId: string;
  meName: string;
  partner: string;
  worldName: string;
  relationshipStartDate: string | null;
}) {
  const router = useRouter();
  const reduced = useReducedMotion();
  const openNew = useOpenMilestoneCreate();

  const [order, setOrder] = useState<StoryOrder>("asc");
  const [filter, setFilter] = useState<StoryFilter>("all");
  const [editing, setEditing] = useState<StoryEntry | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);

  const counts = useMemo(() => countEntriesByKind(entries), [entries]);
  const book = useMemo(
    () => buildStoryBook(entries, today, { order, filter }),
    [entries, today, order, filter],
  );

  const yearSpan = useMemo(() => {
    const pastYears = [...new Set(entries.filter((e) => e.date < today).map((e) => e.date.slice(0, 4)))].sort();
    if (!pastYears.length) return null;
    if (pastYears.length === 1) return pastYears[0];
    return `${pastYears[0]} – ${pastYears[pastYears.length - 1]}`;
  }, [entries, today]);

  const firstCoverKey = useMemo(() => {
    for (const day of book.upcoming) {
      const hit = day.items.find((i) => i.coverUrl);
      if (hit) return hit.key;
    }
    for (const ch of book.chapters) {
      for (const day of ch.days) {
        const hit = day.items.find((i) => i.coverUrl);
        if (hit) return hit.key;
      }
    }
    return null;
  }, [book]);

  const chapterIds = useMemo(() => {
    const ids: string[] = [];
    if (book.upcoming.length > 0) ids.push("chapter-upcoming");
    for (const c of book.chapters) ids.push(`chapter-${c.year}`);
    return ids;
  }, [book]);

  useEffect(() => {
    if (!chapterIds.length) {
      setActiveId(null);
      return;
    }
    setActiveId((prev) => (prev && chapterIds.includes(prev) ? prev : chapterIds[0]));

    if (typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (observed) => {
        const visible = observed
          .filter((o) => o.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]?.target.id) {
          setActiveId(visible[0].target.id);
        }
      },
      { rootMargin: "-140px 0px -55% 0px", threshold: 0 },
    );

    for (const id of chapterIds) {
      const el = document.getElementById(id);
      if (el) observer.observe(el);
    }
    return () => observer.disconnect();
  }, [chapterIds]);

  function scrollToChapter(anchorId: string) {
    setActiveId(anchorId);
    const target = document.getElementById(anchorId);
    if (!target) return;
    target.scrollIntoView({
      behavior: reduced ? "auto" : "smooth",
      block: "start",
    });
  }

  const hasVisibleMoments = book.upcoming.length > 0 || book.chapters.length > 0;

  return (
    <div className="mx-auto max-w-4xl space-y-8 pt-2">
      <StoryHero
        worldName={worldName}
        meName={meName}
        partnerName={partner}
        relationshipStartDate={relationshipStartDate}
        total={entries.length}
        yearSpan={yearSpan}
        milestoneCount={counts.milestone}
        memoryCount={counts.memory}
        onNewMilestone={openNew}
      />

      {entries.length === 0 ? (
        <section
          aria-labelledby="story-empty"
          className="surface mx-auto max-w-lg border border-gold/25 px-8 py-14 text-center"
        >
          <span className="mx-auto grid size-14 place-items-center rounded-full bg-blush text-rose">
            <BookHeart size={24} aria-hidden />
          </span>
          <h2 id="story-empty" className="mt-6 font-display text-3xl">
            Every story starts with a <span className="italic text-rose">first day</span>.
          </h2>
          <p className="mt-3 text-muted">
            Mark the day you met, the day it became official, a trip, a promise. Dated memories, places you&apos;ve been, and dreams you complete join here in order.
          </p>
          <motion.button
            type="button"
            whileTap={reduced ? undefined : { scale: 0.97 }}
            onClick={openNew}
            className="mt-7 inline-flex min-h-12 items-center gap-2 rounded-full bg-ink px-8 text-paper transition-colors hover:bg-rose hover:text-media-ink"
          >
            <Plus size={18} aria-hidden />
            Mark your first day
          </motion.button>
        </section>
      ) : (
        <>
          <StoryChapterNav
            hasUpcoming={book.upcoming.length > 0}
            chapters={book.chapters}
            activeId={activeId}
            order={order}
            filter={filter}
            counts={counts}
            onSelectChapter={scrollToChapter}
            onToggleOrder={() => setOrder((prev) => (prev === "asc" ? "desc" : "asc"))}
            onChangeFilter={setFilter}
          />

          {!hasVisibleMoments ? (
            <div className="surface border border-ink/8 px-6 py-12 text-center">
              <p className="font-display text-2xl">No moments match this filter yet.</p>
              <button
                type="button"
                onClick={() => setFilter("all")}
                className="mt-4 inline-flex min-h-11 items-center rounded-full border border-gold/40 px-5 text-sm text-ink transition-colors hover:border-rose hover:text-rose"
              >
                Show everything
              </button>
            </div>
          ) : (
            <div className="space-y-14">
              {book.upcoming.length > 0 && (
                <section
                  id="chapter-upcoming"
                  aria-labelledby="heading-upcoming"
                  className="scroll-mt-48 sm:scroll-mt-40"
                >
                  <div className="flex items-center gap-4">
                    <div>
                      <p className="eyebrow text-rose">On the horizon</p>
                      <h2 id="heading-upcoming" className="mt-1 font-display text-3xl">
                        Coming up
                      </h2>
                    </div>
                    <div aria-hidden className="h-px flex-1 bg-gradient-to-r from-gold/40 to-transparent" />
                  </div>

                  <DayTimelineSection
                    days={book.upcoming}
                    partner={partner}
                    firstCoverKey={firstCoverKey}
                    onEditMilestone={setEditing}
                  />
                </section>
              )}

              {book.chapters.map((chapter, idx) => {
                const chapterNum = order === "asc" ? idx + 1 : book.chapters.length - idx;
                return (
                <section
                  key={chapter.year}
                  id={`chapter-${chapter.year}`}
                  aria-labelledby={`heading-${chapter.year}`}
                  className="scroll-mt-48 sm:scroll-mt-40"
                >
                  <div className="flex items-baseline gap-4">
                    <div className="shrink-0">
                      <p className="eyebrow">
                        Chapter {String(chapterNum).padStart(2, "0")} <span aria-hidden>·</span>{" "}
                        {chapter.count} {chapter.count === 1 ? "moment" : "moments"}
                      </p>
                      <h2
                        id={`heading-${chapter.year}`}
                        className="mt-1 font-display text-3xl tracking-tight sm:text-4xl"
                      >
                        {chapter.year}
                      </h2>
                    </div>
                    <div aria-hidden className="h-px flex-1 bg-gradient-to-r from-gold/45 via-gold/15 to-transparent" />
                  </div>

                  <DayTimelineSection
                    days={chapter.days}
                    partner={partner}
                    firstCoverKey={firstCoverKey}
                    onEditMilestone={setEditing}
                  />
                </section>
                );
              })}
            </div>
          )}

          {truncated && (
            <p className="pt-2 text-center text-sm text-muted">
              Showing up to the most recent 200 entries of each kind.
            </p>
          )}
        </>
      )}

      <Sheet open={!!editing} onClose={() => setEditing(null)} title="Edit milestone">
        {editing && (
          <MilestoneForm
            key={editing.id}
            worldId={worldId}
            meId={meId}
            milestone={{
              id: editing.id,
              title: editing.title,
              description: editing.description,
              date: editing.date,
              visibility: editing.visibility,
            }}
            onCancel={() => setEditing(null)}
            onDone={() => {
              setEditing(null);
              router.refresh();
            }}
          />
        )}
      </Sheet>
    </div>
  );
}
