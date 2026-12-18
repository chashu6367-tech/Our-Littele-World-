"use client";

import { Fragment, useState } from "react";
import { motion } from "motion/react";
import {
  ArrowRight,
  CalendarHeart,
  Camera,
  CheckCircle2,
  Compass,
  Heart,
  Mail,
  MapPin,
  Pencil,
  type LucideIcon,
} from "lucide-react";
import { PrefetchLink } from "@/components/PrefetchLink";
import { Sheet } from "@/components/Sheet";
import { WorldForm } from "@/features/settings/WorldForm";
import { fmtDate } from "@/lib/format";
import type { UpcomingMilestone, UpcomingSourceKind } from "@/types/story";
import type { RelationshipData } from "@/types/world";

const list = { hidden: {}, show: { transition: { staggerChildren: 0.03 } } };
const rise = { hidden: { opacity: 0, y: 8 }, show: { opacity: 1, y: 0, transition: { duration: 0.16, ease: "easeOut" as const } } };
const KIND_META: Record<UpcomingSourceKind, { label: string; icon: LucideIcon }> = {
  milestone: { label: "Milestone", icon: Compass },
  memory: { label: "Memory", icon: Camera },
  letter: { label: "Letter", icon: Mail },
  handwritten: { label: "Handwritten letter", icon: Mail },
  dream: { label: "Dream completed", icon: CheckCircle2 },
  place: { label: "Place", icon: MapPin },
  anniversary: { label: "Anniversary", icon: Heart },
};

function whenLabel(daysUntil: number, yearsAgo: number | null): string {
  const rel = daysUntil === 0 ? "Today" : daysUntil === 1 ? "Tomorrow" : `In ${daysUntil} days`;
  if (yearsAgo === null) return rel;
  return `${rel} · ${yearsAgo} ${yearsAgo === 1 ? "year" : "years"} ago`;
}

export function UsView({ data, milestones }: { data: RelationshipData; milestones: UpcomingMilestone[] }) {
  const [editing, setEditing] = useState(false);
  const date = data.world.relationshipStartDate;
  const partnerName = data.partners.find((p) => !p.isMe)?.displayName ?? "Your partner";
  const tagline = data.me.email?.toLowerCase() === "minchu@bujju.com" ? "Baby... That's Us❤️" : "That's Us❤️";
  return (
    <motion.div variants={list} initial="hidden" animate="show" className="mx-auto max-w-4xl space-y-12 pt-2">
      <motion.header variants={rise}>
        <p className="eyebrow">Us</p>
        <h1 className="mt-3 font-display text-4xl leading-tight sm:text-5xl">The two of <span className="italic text-rose">us</span>.</h1>
      </motion.header>

      <motion.article variants={rise} aria-labelledby="us-names" className="relative isolate flex min-h-48 flex-col items-center justify-end overflow-hidden rounded-[2rem] border border-rose/20 bg-[#3b2a31] px-8 pt-20 pb-5 text-media-ink shadow-soft sm:min-h-56 sm:px-10 sm:pt-24 sm:pb-6">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/images/us-card-collage.jpg" alt="" aria-hidden decoding="async" className="pointer-events-none absolute inset-0 -z-20 size-full object-cover object-center" />
        <div aria-hidden className="pointer-events-none absolute inset-0 -z-10" style={{ background: "linear-gradient(180deg, rgba(46,27,34,0.12) 0%, rgba(50,24,33,0.38) 58%, rgba(36,18,24,0.78) 100%)" }} />
        <p className="absolute bottom-2.5 left-3 inline-flex items-center gap-1 rounded-full bg-media-ink/90 px-2 py-[1px] font-display text-[7px] font-semibold tracking-[0.13em] shadow-sm backdrop-blur-[2px] sm:bottom-3.5 sm:left-4 sm:text-[8px]">
          <span className="text-[#1c1417]">YASHNA</span>
          <span className="text-[#a8485a]">WORLD</span>
        </p>
        <h2 id="us-names" className="sr-only">The two of us</h2>
        <div className="grid w-full grid-cols-[1fr_auto_1fr] items-center gap-2 sm:gap-2.5">
          {data.partners.map((p, i) => (
            <Fragment key={i}>
              {i === 1 && (
                <span aria-hidden className="flex justify-center">
                  <Heart className="size-4 fill-[#a8485a] text-[#a8485a] drop-shadow-sm sm:size-5" />
                </span>
              )}
              <div className={i === 1 ? "translate-y-2.5 text-left sm:translate-y-3" : "-translate-y-2.5 text-right sm:-translate-y-3"}>
                <p className="break-words font-display text-[1.4rem] leading-tight drop-shadow-[0_2px_6px_rgba(0,0,0,0.65)] sm:text-[1.8rem]">{p.displayName ?? "Your partner"}</p>
              </div>
            </Fragment>
          ))}
        </div>
        <p className="mt-4 text-center font-display text-sm italic tracking-wide text-media-ink/95 drop-shadow-[0_1px_4px_rgba(0,0,0,0.65)]">{tagline}</p>
      </motion.article>

      <motion.section variants={rise} aria-labelledby="us-date" className="surface flex flex-wrap items-center justify-between gap-5 p-6 sm:p-8">
        <div className="flex items-center gap-4">
          <span className="grid size-12 shrink-0 place-items-center rounded-full bg-blush text-rose"><CalendarHeart size={22} aria-hidden /></span>
          <div>
            <h2 id="us-date" className="eyebrow">Our date</h2>
            <p className="mt-1 font-display text-2xl">{date ? <time dateTime={date}>{fmtDate(date)}</time> : <span className="text-muted">Not set yet</span>}</p>
          </div>
        </div>
        <button onClick={() => setEditing(true)} className="flex min-h-12 items-center gap-2 rounded-full border border-ink/15 px-6 transition-colors hover:border-rose hover:text-rose">
          <Pencil size={16} aria-hidden />{date ? "Change date" : "Set our date"}</button>
      </motion.section>

      <motion.section variants={rise} aria-labelledby="us-ahead">
        <div className="flex items-end justify-between gap-4">
          <h2 id="us-ahead" className="font-display text-2xl">Coming up together</h2>
          <PrefetchLink href="/world/story" className="inline-flex min-h-11 items-center gap-1.5 text-sm text-muted transition-colors hover:text-rose">Our Story<ArrowRight size={14} aria-hidden /></PrefetchLink>
        </div>
        {milestones.length ? (
          <ul className="mt-3 divide-y divide-ink/10">
            {milestones.map((m) => {
              const meta = KIND_META[m.kind];
              const Icon = meta.icon;
              const inner = (
                <>
                  <span className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-full bg-blush text-rose">
                    <Icon size={16} aria-hidden />
                  </span>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                      <span className="rounded-full bg-blush px-2 py-0.5 font-medium text-rose">{meta.label}</span>
                      <span className="font-medium text-ink">{whenLabel(m.daysUntil, m.yearsAgo)}</span>
                    </div>
                    <p className="mt-1.5 break-words font-medium group-hover:text-rose">{m.title}</p>
                    <p className="mt-1 text-xs text-muted">
                      <time dateTime={m.date}>{fmtDate(m.date)}</time>
                      {m.kind !== "anniversary" && (
                        <> · {m.byMe ? "added by you" : `added by ${partnerName}`}</>
                      )}
                    </p>
                    {m.description && <p className="mt-2 line-clamp-2 break-words text-sm text-muted">{m.description}</p>}
                  </div>
                </>
              );
              return (
                <li key={m.id}>
                  {m.href ? (
                    <PrefetchLink href={m.href} className="group flex min-h-11 items-start gap-4 py-4 transition-colors">
                      {inner}
                    </PrefetchLink>
                  ) : (
                    <div className="flex items-start gap-4 py-4">{inner}</div>
                  )}
                </li>
              );
            })}
          </ul>
        ) : <p className="mt-3 text-muted">Nothing shared is marked ahead or celebrating an anniversary in the next 30 days. Shared moments from Our Story will appear here as their dates draw near.</p>}
      </motion.section>

      <Sheet open={editing} onClose={() => setEditing(false)} title="Our date">
        <p className="mt-3 text-muted">Either of you can set or change this, and it changes for both of you.</p>
        <WorldForm only="date" idPrefix="us" worldId={data.world.id} name={data.world.name} date={date} onSaved={() => setEditing(false)} onCancel={() => setEditing(false)} />
      </Sheet>
    </motion.div>
  );
}
