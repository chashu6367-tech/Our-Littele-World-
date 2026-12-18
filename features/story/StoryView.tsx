"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { motion } from "motion/react";
import { BookHeart, Camera, CheckCircle2, Compass, Lock, MapPin, Pencil, Plus, type LucideIcon } from "lucide-react";
import { PrefetchLink } from "@/components/PrefetchLink";
import { Sheet } from "@/components/Sheet";
import { useOpenMilestoneCreate } from "@/components/CreateContext";
import { fmtDate } from "@/lib/format";
import { MilestoneForm } from "./MilestoneForm";
import type { StoryGroups } from "@/lib/story/timeline";
import type { StoryEntry, StoryKind } from "@/types/story";

const list = { hidden: {}, show: { transition: { staggerChildren: 0.02 } } };
const rise = { hidden: { opacity: 0, y: 8 }, show: { opacity: 1, y: 0, transition: { duration: 0.16, ease: "easeOut" as const } } };
const KIND: Record<StoryKind, { label: string; icon: LucideIcon }> = {
  milestone: { label: "Milestone", icon: Compass }, memory: { label: "Memory", icon: Camera },
  dream: { label: "Dream completed", icon: CheckCircle2 }, place: { label: "Place", icon: MapPin },
};

function Entry({ e, partner, onEdit }: { e: StoryEntry; partner: string; onEdit: (e: StoryEntry) => void }) {
  const k = KIND[e.kind];
  const body = (
    <>
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-blush px-2.5 py-1 text-rose"><k.icon size={12} aria-hidden />{k.label}</span>
        <time dateTime={e.date}>{fmtDate(e.date)}</time>
        {!e.byMe && <span>from {partner}</span>}
        {e.visibility === "private" && <span className="inline-flex items-center gap-1 rounded-full bg-ink/70 px-2.5 py-1 text-paper"><Lock size={11} aria-hidden />Only you</span>}
      </div>
      <h3 className="mt-2 break-words font-display text-xl leading-snug">{e.title}</h3>
      {e.description && <p className="mt-1.5 line-clamp-3 whitespace-pre-wrap break-words text-muted">{e.description}</p>}
    </>
  );
  return (
    <motion.li variants={rise} className="relative">
      <span aria-hidden className="absolute -left-[1.85rem] top-6 size-2.5 rounded-full bg-rose ring-4 ring-paper" />
      {e.href
        ? <PrefetchLink href={e.href} className="surface block min-h-11 p-5 transition-shadow hover:shadow-soft">{body}</PrefetchLink>
        : <div className="surface p-5">{body}
            {e.byMe && <button onClick={() => onEdit(e)} aria-label={`Edit ${e.title}`} className="-ml-2 mt-3 flex min-h-11 items-center gap-2 rounded-full px-4 text-sm text-muted transition-colors hover:text-ink"><Pencil size={15} aria-hidden />Edit</button>}
          </div>}
    </motion.li>
  );
}

function Timeline({ items, partner, onEdit }: { items: StoryEntry[]; partner: string; onEdit: (e: StoryEntry) => void }) {
  return <ul className="mt-4 space-y-4 border-l border-gold/40 pl-7">{items.map((e) => <Entry key={e.key} e={e} partner={partner} onEdit={onEdit} />)}</ul>;
}

export function StoryView({ groups, total, truncated, worldId, meId, partner }: { groups: StoryGroups; total: number; truncated: boolean; worldId: string; meId: string; partner: string }) {
  const router = useRouter();
  const openNew = useOpenMilestoneCreate();
  const [editing, setEditing] = useState<StoryEntry | null>(null);
  return (
    <motion.div variants={list} initial="hidden" animate="show" className="mx-auto max-w-3xl space-y-10 pt-2">
      <motion.header variants={rise} className="flex items-end justify-between gap-4">
        <div>
          <p className="eyebrow">Our Story</p>
          <h1 className="mt-3 font-display text-4xl leading-tight sm:text-5xl">The days that made <span className="italic text-rose">us</span>.</h1>
        </div>
        {total > 0 && <motion.button whileTap={{ scale: 0.97 }} onClick={openNew} aria-label="New milestone" className="flex min-h-12 shrink-0 items-center gap-2 rounded-full bg-ink px-5 text-paper transition-colors hover:bg-rose"><Plus size={18} aria-hidden /><span className="hidden sm:inline">New milestone</span></motion.button>}
      </motion.header>

      {total === 0 ? (
        <motion.section variants={rise} aria-labelledby="empty" className="surface mx-auto max-w-lg px-8 py-14 text-center">
          <span className="mx-auto grid size-14 place-items-center rounded-full bg-blush text-rose"><BookHeart size={24} aria-hidden /></span>
          <h2 id="empty" className="mt-6 font-display text-3xl">Every story starts with a <span className="italic text-rose">first day</span>.</h2>
          <p className="mt-3 text-muted">Mark the day you met, the day it became official, a trip, a promise. Dated memories, places you&apos;ve been and dreams you complete join here on their own.</p>
          <motion.button whileTap={{ scale: 0.97 }} onClick={openNew} className="mt-7 inline-flex min-h-12 items-center gap-2 rounded-full bg-ink px-8 text-paper transition-colors hover:bg-rose"><Plus size={18} aria-hidden />Mark your first day</motion.button>
        </motion.section>
      ) : (
        <>
          {groups.upcoming.length > 0 && (
            <motion.section variants={rise} aria-labelledby="up"><h2 id="up" className="font-display text-2xl">Coming up</h2>
              <Timeline items={groups.upcoming} partner={partner} onEdit={setEditing} /></motion.section>
          )}
          {groups.years.map((g) => (
            <motion.section key={g.year} variants={rise} aria-labelledby={`y-${g.year}`}><h2 id={`y-${g.year}`} className="font-display text-2xl">{g.year}</h2>
              <Timeline items={g.items} partner={partner} onEdit={setEditing} /></motion.section>
          ))}
          {truncated && <p className="text-center text-sm text-muted">Showing the most recent entries of each kind.</p>}
        </>
      )}

      <Sheet open={!!editing} onClose={() => setEditing(null)} title="Edit milestone">
        {editing && <MilestoneForm key={editing.id} worldId={worldId} meId={meId} milestone={{ id: editing.id, title: editing.title, description: editing.description, date: editing.date, visibility: editing.visibility }}
          onCancel={() => setEditing(null)} onDone={() => { setEditing(null); router.refresh(); }} />}
      </Sheet>
    </motion.div>
  );
}
