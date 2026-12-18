"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { motion, useReducedMotion } from "motion/react";
import { ArrowLeft, ArrowRight, Camera, Compass, Lock, MapPin, Pencil, Users } from "lucide-react";
import { PrefetchLink } from "@/components/PrefetchLink";
import { Sheet } from "@/components/Sheet";
import { fmtDate } from "@/lib/format";
import type { MilestoneDetail } from "@/types/story";
import { MilestoneForm } from "./MilestoneForm";

export function MilestoneDetailView({
  milestone,
  worldId,
  meId,
}: {
  milestone: MilestoneDetail;
  worldId: string;
  meId: string;
}) {
  const router = useRouter();
  const reduced = useReducedMotion();
  const [editing, setEditing] = useState(false);

  const chapterYear = milestone.date.slice(0, 4);
  const sameDay = milestone.sameDay ?? [];
  const hasAdjacent = Boolean(milestone.previous || milestone.next);

  return (
    <motion.article
      initial={reduced ? { opacity: 1 } : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: reduced ? 0 : 0.22, ease: "easeOut" }}
      className="mx-auto max-w-3xl space-y-8 pt-2"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PrefetchLink
          href="/world/story"
          className="inline-flex min-h-11 items-center gap-2 text-sm text-muted transition-colors hover:text-ink"
        >
          <ArrowLeft size={16} aria-hidden />
          <span>Our Story · {chapterYear}</span>
        </PrefetchLink>

        {milestone.byMe && (
          <button
            type="button"
            onClick={() => setEditing(true)}
            className="inline-flex min-h-11 items-center gap-2 rounded-full border border-gold/35 bg-surface px-4 text-sm text-ink transition-colors hover:border-rose hover:text-rose"
          >
            <Pencil size={15} aria-hidden />
            <span>Edit chapter</span>
          </button>
        )}
      </div>

      <header className="surface relative overflow-hidden border border-gold/25 px-6 py-8 sm:px-10 sm:py-10">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-gold/60 via-rose/40 to-transparent"
        />

        <div className="flex flex-wrap items-center gap-2.5 text-sm text-muted">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-gold/30 bg-gold/15 px-3 py-1 text-xs text-ink">
            <Compass size={12} aria-hidden className="text-gold" />
            Milestone
          </span>
          <time dateTime={milestone.date} className="font-medium text-ink">
            {fmtDate(milestone.date)}
          </time>
        </div>

        <h1 className="mt-4 break-words font-display text-3xl leading-tight sm:text-5xl">
          {milestone.title}
        </h1>

        <p className="mt-4 flex flex-wrap items-center gap-2 text-sm text-muted">
          {milestone.visibility === "private" ? (
            <span className="inline-flex items-center gap-1.5 text-gold">
              <Lock size={13} aria-hidden />
              Only you
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5">
              <Users size={13} aria-hidden />
              Shared
            </span>
          )}
          <span aria-hidden>·</span>
          <span>Marked by {milestone.creatorName}</span>
        </p>

        <div className="mt-8 border-t border-ink/10 pt-7">
          {milestone.description ? (
            <p className="whitespace-pre-wrap break-words text-lg leading-loose text-ink/95">
              {milestone.description}
            </p>
          ) : (
            <p className="italic text-muted">No story note added for this milestone yet.</p>
          )}
        </div>
      </header>

      {sameDay.length > 0 && (
        <section aria-labelledby="same-day-heading" className="space-y-4">
          <div className="flex items-center gap-3">
            <h2 id="same-day-heading" className="font-display text-2xl">
              From the same day
            </h2>
            <div aria-hidden className="h-px flex-1 bg-gold/25" />
          </div>

          <ul className="grid gap-4 sm:grid-cols-2">
            {sameDay.map((m) => (
              <li key={m.key}>
                <PrefetchLink
                  href={m.href}
                  className="surface group flex h-full items-center gap-4 border border-ink/8 p-3.5 transition-shadow hover:shadow-soft"
                >
                  <div className="relative size-20 shrink-0 overflow-hidden rounded-2xl bg-cream">
                    {m.coverUrl ? (
                      /* eslint-disable-next-line @next/next/no-img-element */
                      <img
                        src={m.coverUrl}
                        alt=""
                        loading="lazy"
                        decoding="async"
                        className="size-full object-cover transition-transform duration-500 group-hover:scale-[1.04]"
                      />
                    ) : (
                      <span className="grid size-full place-items-center bg-blush/60 text-rose">
                        {m.kind === "memory" ? <Camera size={20} aria-hidden /> : <MapPin size={20} aria-hidden />}
                      </span>
                    )}
                  </div>

                  <div className="min-w-0">
                    <p className="text-xs uppercase tracking-wider text-muted">
                      {m.kind === "memory" ? "Memory" : "Place"}
                    </p>
                    <p className="mt-0.5 truncate font-display text-lg group-hover:text-rose">
                      {m.title}
                    </p>
                    {m.location && (
                      <p className="mt-0.5 flex items-center gap-1 truncate text-xs text-muted">
                        <MapPin size={11} aria-hidden className="text-gold" />
                        <span>{m.location}</span>
                      </p>
                    )}
                  </div>
                </PrefetchLink>
              </li>
            ))}
          </ul>
        </section>
      )}

      {hasAdjacent && (
        <nav
          aria-label="Adjacent milestone chapters"
          className="grid gap-3 border-t border-ink/10 pt-6 sm:grid-cols-2"
        >
          {milestone.previous ? (
            <PrefetchLink
              href={`/world/story/${milestone.previous.id}`}
              className="surface group flex min-h-16 flex-col justify-center border border-ink/8 px-5 py-4 transition-shadow hover:shadow-soft"
            >
              <span className="inline-flex items-center gap-1.5 text-xs text-muted">
                <ArrowLeft size={12} aria-hidden />
                Earlier chapter · {fmtDate(milestone.previous.date)}
              </span>
              <span className="mt-1 truncate font-display text-lg group-hover:text-rose">
                {milestone.previous.title}
              </span>
            </PrefetchLink>
          ) : (
            <div className="hidden sm:block" />
          )}

          {milestone.next && (
            <PrefetchLink
              href={`/world/story/${milestone.next.id}`}
              className="surface group flex min-h-16 flex-col justify-center border border-ink/8 px-5 py-4 text-right transition-shadow hover:shadow-soft"
            >
              <span className="inline-flex items-center justify-end gap-1.5 text-xs text-muted">
                Next chapter · {fmtDate(milestone.next.date)}
                <ArrowRight size={12} aria-hidden />
              </span>
              <span className="mt-1 truncate font-display text-lg group-hover:text-rose">
                {milestone.next.title}
              </span>
            </PrefetchLink>
          )}
        </nav>
      )}

      <Sheet open={editing} onClose={() => setEditing(false)} title="Edit milestone">
        <MilestoneForm
          key={milestone.id}
          worldId={worldId}
          meId={meId}
          milestone={milestone}
          onCancel={() => setEditing(false)}
          onDone={() => {
            setEditing(false);
            router.refresh();
          }}
        />
      </Sheet>
    </motion.article>
  );
}
