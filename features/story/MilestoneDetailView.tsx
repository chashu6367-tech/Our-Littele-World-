"use client";

import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { motion } from "motion/react";
import { ArrowLeft, Compass, Lock, Pencil, Users } from "lucide-react";
import { Sheet } from "@/components/Sheet";
import { fmtDate } from "@/lib/format";
import { MilestoneForm } from "./MilestoneForm";
import type { MilestoneDetail } from "@/types/story";

const rise = { hidden: { opacity: 0, y: 8 }, show: { opacity: 1, y: 0, transition: { duration: 0.16, ease: "easeOut" as const } } };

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
  const [editing, setEditing] = useState(false);

  return (
    <motion.article initial="hidden" animate="show" transition={{ staggerChildren: 0.03 }} className="mx-auto max-w-2xl space-y-8 pt-2">
      <motion.div variants={rise}>
        <Link href="/world/story" className="inline-flex min-h-11 items-center gap-2 text-sm text-muted transition-colors hover:text-ink">
          <ArrowLeft size={16} aria-hidden />
          Our Story
        </Link>
      </motion.div>

      <motion.header variants={rise}>
        <div className="flex flex-wrap items-center gap-2.5 text-sm text-muted">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-blush px-2.5 py-1 text-xs text-rose">
            <Compass size={12} aria-hidden />
            Milestone
          </span>
          <time dateTime={milestone.date}>{fmtDate(milestone.date)}</time>
        </div>

        <h1 className="mt-3 break-words font-display text-4xl leading-tight sm:text-5xl">
          {milestone.title}
        </h1>

        <p className="mt-4 flex items-center gap-2 text-sm text-muted">
          {milestone.visibility === "private" ? (
            <span className="flex items-center gap-1.5 text-gold">
              <Lock size={13} aria-hidden />
              Only you
            </span>
          ) : (
            <span className="flex items-center gap-1.5">
              <Users size={13} aria-hidden />
              Shared
            </span>
          )}
          <span aria-hidden>·</span>
          Marked by {milestone.creatorName}
        </p>
      </motion.header>

      <motion.div variants={rise} className="surface px-6 py-8 sm:px-10 sm:py-10">
        {milestone.description ? (
          <p className="whitespace-pre-wrap break-words text-lg leading-loose">
            {milestone.description}
          </p>
        ) : (
          <p className="italic text-muted">No story note added for this milestone yet.</p>
        )}
      </motion.div>

      {milestone.byMe && (
        <motion.div variants={rise} className="flex gap-3 border-t border-ink/10 pt-6">
          <button
            onClick={() => setEditing(true)}
            className="flex min-h-12 items-center gap-2 rounded-full border border-ink/15 px-6 transition-colors hover:border-rose hover:text-rose"
          >
            <Pencil size={16} aria-hidden />
            Edit
          </button>
        </motion.div>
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
