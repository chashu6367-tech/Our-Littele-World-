"use client";

import { motion, useReducedMotion } from "motion/react";
import { ArrowRight, Camera, CheckCircle2, Compass, Images, Lock, MapPin, Pencil, type LucideIcon } from "lucide-react";
import { PrefetchLink } from "@/components/PrefetchLink";
import { fmtDate } from "@/lib/format";
import type { StoryEntry, StoryKind } from "@/types/story";

const KIND_META: Record<StoryKind, { label: string; cta: string; icon: LucideIcon }> = {
  milestone: { label: "Milestone", cta: "Open chapter", icon: Compass },
  memory: { label: "Memory", cta: "Open memory", icon: Camera },
  place: { label: "Place visited", cta: "Open place", icon: MapPin },
  dream: { label: "Dream achieved", cta: "View dreams", icon: CheckCircle2 },
};

function MetaBadges({
  entry,
  partner,
  showDate,
}: {
  entry: StoryEntry;
  partner: string;
  showDate: boolean;
}) {
  const meta = KIND_META[entry.kind];
  const Icon = meta.icon;
  const author = entry.byMe ? null : entry.creatorName || partner;

  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
      <span
        className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 ${
          entry.kind === "milestone"
            ? "border border-gold/30 bg-gold/15 text-ink"
            : "bg-blush text-rose"
        }`}
      >
        <Icon size={12} aria-hidden className={entry.kind === "milestone" ? "text-gold" : ""} />
        {meta.label}
      </span>

      {showDate && <time dateTime={entry.date}>{fmtDate(entry.date)}</time>}

      {entry.location && (
        <span className="inline-flex items-center gap-1">
          <MapPin size={11} aria-hidden className="text-gold" />
          <span>{entry.location}</span>
        </span>
      )}

      {author && <span>from {author}</span>}

      {entry.visibility === "private" && (
        <span className="inline-flex items-center gap-1 rounded-full bg-ink/80 px-2.5 py-1 text-paper">
          <Lock size={11} aria-hidden />
          Only you
        </span>
      )}
    </div>
  );
}

export function StoryEntryCard({
  entry,
  partner,
  showDate = false,
  eagerImage = false,
  onEditMilestone,
}: {
  entry: StoryEntry;
  partner: string;
  showDate?: boolean;
  eagerImage?: boolean;
  onEditMilestone: (entry: StoryEntry) => void;
}) {
  const reduced = useReducedMotion();
  const meta = KIND_META[entry.kind];

  const motionProps = reduced
    ? {}
    : {
        initial: { opacity: 0, y: 10 },
        whileInView: { opacity: 1, y: 0 },
        viewport: { once: true, amount: "some" as const },
        transition: { duration: 0.22, ease: "easeOut" as const },
      };

  // 1) Featured Milestone Spread
  if (entry.kind === "milestone") {
    return (
      <motion.article
        {...motionProps}
        className="surface relative overflow-hidden border border-gold/30 transition-shadow hover:shadow-soft"
      >
        <div
          aria-hidden
          className="h-0.5 w-full bg-gradient-to-r from-gold/60 via-rose/40 to-transparent"
        />
        <div className="p-6 sm:p-8">
          <MetaBadges entry={entry} partner={partner} showDate={showDate} />

          <PrefetchLink href={entry.href ?? `/world/story/${entry.id}`} className="group mt-4 block">
            <h3 className="break-words font-display text-2xl leading-snug transition-colors group-hover:text-rose sm:text-3xl">
              {entry.title}
            </h3>
            {entry.description && (
              <p className="mt-2.5 line-clamp-5 whitespace-pre-wrap break-words text-base leading-relaxed text-muted">
                {entry.description}
              </p>
            )}
          </PrefetchLink>

          <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-ink/8 pt-4">
            <PrefetchLink
              href={entry.href ?? `/world/story/${entry.id}`}
              className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-ink transition-colors hover:text-rose"
            >
              <span>{meta.cta}</span>
              <ArrowRight size={14} aria-hidden />
            </PrefetchLink>

            {entry.byMe && (
              <button
                type="button"
                onClick={() => onEditMilestone(entry)}
                aria-label={`Edit ${entry.title}`}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-full px-3.5 text-sm text-muted transition-colors hover:bg-cream hover:text-ink"
              >
                <Pencil size={14} aria-hidden />
                <span>Edit</span>
              </button>
            )}
          </div>
        </div>
      </motion.article>
    );
  }

  // 2) Illustrated Memory / Place Plate (uses signed private WebP thumbnail when available)
  if ((entry.kind === "memory" || entry.kind === "place") && entry.coverUrl && entry.href) {
    return (
      <motion.article {...motionProps}>
        <PrefetchLink
          href={entry.href}
          className="surface group grid overflow-hidden border border-ink/8 transition-shadow hover:shadow-soft sm:grid-cols-[230px_1fr] md:grid-cols-[260px_1fr]"
        >
          <div className="relative aspect-[4/3] overflow-hidden bg-cream sm:aspect-auto sm:min-h-48">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={entry.coverUrl}
              alt=""
              loading={eagerImage ? "eager" : "lazy"}
              decoding="async"
              className="size-full object-cover transition-transform duration-700 group-hover:scale-[1.03]"
            />
            {entry.mediaCount && entry.mediaCount > 1 && (
              <span className="absolute bottom-3 right-3 inline-flex items-center gap-1 rounded-full bg-media-bg/80 px-2.5 py-1 text-xs text-media-ink backdrop-blur-sm">
                <Images size={11} aria-hidden />
                {entry.mediaCount}
              </span>
            )}
          </div>

          <div className="flex flex-col justify-between p-5 sm:p-6">
            <div>
              <MetaBadges entry={entry} partner={partner} showDate={showDate} />
              <h3 className="mt-3 break-words font-display text-xl leading-snug transition-colors group-hover:text-rose sm:text-2xl">
                {entry.title}
              </h3>
              {entry.description && (
                <p className="mt-2 line-clamp-3 whitespace-pre-wrap break-words text-sm leading-relaxed text-muted sm:text-base">
                  {entry.description}
                </p>
              )}
            </div>

            <span className="mt-4 inline-flex items-center gap-1.5 text-xs font-medium text-muted transition-colors group-hover:text-rose">
              <span>{meta.cta}</span>
              <ArrowRight size={13} aria-hidden />
            </span>
          </div>
        </PrefetchLink>
      </motion.article>
    );
  }

  // 3) Quiet Chronicle Card (achieved dreams, text-only memories, or coverless places)
  return (
    <motion.article {...motionProps}>
      {entry.href ? (
        <PrefetchLink
          href={entry.href}
          className="surface group block border border-ink/8 p-5 transition-shadow hover:shadow-soft sm:p-6"
        >
          <MetaBadges entry={entry} partner={partner} showDate={showDate} />
          <div className="mt-3 flex items-start justify-between gap-4">
            <div className="min-w-0">
              <h3 className="break-words font-display text-xl leading-snug transition-colors group-hover:text-rose">
                {entry.title}
              </h3>
              {entry.description && (
                <p className="mt-1.5 line-clamp-3 whitespace-pre-wrap break-words text-sm leading-relaxed text-muted sm:text-base">
                  {entry.description}
                </p>
              )}
            </div>
            <ArrowRight
              size={16}
              aria-hidden
              className="mt-1 shrink-0 text-muted transition-transform duration-300 group-hover:translate-x-0.5 group-hover:text-rose"
            />
          </div>
        </PrefetchLink>
      ) : (
        <div className="surface p-5 sm:p-6">
          <MetaBadges entry={entry} partner={partner} showDate={showDate} />
          <h3 className="mt-3 break-words font-display text-xl leading-snug">{entry.title}</h3>
          {entry.description && (
            <p className="mt-1.5 line-clamp-3 whitespace-pre-wrap break-words text-sm leading-relaxed text-muted">
              {entry.description}
            </p>
          )}
        </div>
      )}
    </motion.article>
  );
}
