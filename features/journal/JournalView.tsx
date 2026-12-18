"use client";

import { motion } from "motion/react";
import { BookOpen, Lock, Plus } from "lucide-react";
import { PrefetchLink } from "@/components/PrefetchLink";
import { useOpenJournalCreate } from "@/components/CreateContext";
import { BookEntranceCard } from "@/features/keepsake/BookEntranceCard";
import { fmtDate } from "@/lib/format";
import type { JournalSummary } from "@/types/journal";

const list = { hidden: {}, show: { transition: { staggerChildren: 0.02 } } };
const rise = { hidden: { opacity: 0, y: 8 }, show: { opacity: 1, y: 0, transition: { duration: 0.16, ease: "easeOut" as const } } };

function EntryCard({ e, partner }: { e: JournalSummary; partner: string }) {
  return (
    <motion.li variants={rise}>
      <PrefetchLink href={`/world/journal/${e.id}`} className="surface flex min-h-11 flex-col p-6 transition-shadow hover:shadow-soft">
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
          <time dateTime={e.entryDate}>{fmtDate(e.entryDate)}</time>
          <span aria-hidden>·</span><span>{e.byMe ? "from you" : `from ${partner}`}</span>
          {e.visibility === "private" && <span className="inline-flex items-center gap-1 rounded-full bg-ink/70 px-2.5 py-1 text-paper"><Lock size={11} aria-hidden />Only you</span>}
        </div>
        {e.title ? <h2 className="mt-3 break-words font-display text-2xl leading-snug">{e.title}</h2> : <h2 className="mt-3 font-display text-2xl italic leading-snug text-muted">Untitled entry</h2>}
        <p className="mt-2 line-clamp-3 break-words text-muted">{e.excerpt}</p>
      </PrefetchLink>
    </motion.li>
  );
}

export function JournalView({
  entries,
  truncated,
  partner,
  bookCoverUrl = null,
}: {
  entries: JournalSummary[];
  truncated: boolean;
  partner: string;
  bookCoverUrl?: string | null;
}) {
  const openNew = useOpenJournalCreate();
  return (
    <motion.div variants={list} initial="hidden" animate="show" className="mx-auto max-w-3xl space-y-10 pt-2">
      <motion.header variants={rise} className="flex items-end justify-between gap-4">
        <div>
          <p className="eyebrow">Journal</p>
          <h1 className="mt-3 font-display text-4xl leading-tight sm:text-5xl">Your own <span className="italic text-rose">thoughts</span>.</h1>
        </div>
        {entries.length > 0 && <motion.button whileTap={{ scale: 0.97 }} onClick={openNew} aria-label="New entry" className="flex min-h-12 shrink-0 items-center gap-2 rounded-full bg-ink px-5 text-paper transition-colors hover:bg-rose"><Plus size={18} aria-hidden /><span className="hidden sm:inline">New entry</span></motion.button>}
      </motion.header>

      <motion.div variants={rise}>
        <BookEntranceCard coverUrl={bookCoverUrl} />
      </motion.div>

      {entries.length === 0 ? (
        <motion.section variants={rise} aria-labelledby="empty" className="surface mx-auto max-w-lg px-8 py-14 text-center">
          <span className="mx-auto grid size-14 place-items-center rounded-full bg-blush text-rose"><BookOpen size={24} aria-hidden /></span>
          <h2 id="empty" className="mt-6 font-display text-3xl">A quiet place to <span className="italic text-rose">think</span>.</h2>
          <p className="mt-3 text-muted">Write about your day or whatever is on your mind. Entries start private; you choose when to share one.</p>
          <motion.button whileTap={{ scale: 0.97 }} onClick={openNew} className="mt-7 inline-flex min-h-12 items-center gap-2 rounded-full bg-ink px-8 text-paper transition-colors hover:bg-rose"><Plus size={18} aria-hidden />Write your first entry</motion.button>
        </motion.section>
      ) : (
        <>
          <ul className="space-y-4">{entries.map((e) => <EntryCard key={e.id} e={e} partner={partner} />)}</ul>
          {truncated && <p role="status" className="text-center text-sm text-muted">Showing the latest 100 entries. Older ones aren&apos;t shown here yet.</p>}
        </>
      )}
    </motion.div>
  );
}
