"use client";
import Link from "next/link";
import { Fragment, useState } from "react";
import { motion } from "motion/react";
import { ArrowRight, CalendarHeart, Compass, Heart, Pencil } from "lucide-react";
import { Sheet } from "@/components/Sheet";
import { WorldForm } from "@/features/settings/WorldForm";
import { fmtDate } from "@/lib/format";
import type { UpcomingMilestone } from "@/types/story";
import type { RelationshipData } from "@/types/world";

const list = { hidden: {}, show: { transition: { staggerChildren: 0.09 } } };
const rise = { hidden: { opacity: 0, y: 16 }, show: { opacity: 1, y: 0 } };

export function UsView({ data, milestones }: { data: RelationshipData; milestones: UpcomingMilestone[] }) {
  const [editing, setEditing] = useState(false);
  const date = data.world.relationshipStartDate;
  const partnerName = data.partners.find((p) => !p.isMe)?.displayName ?? "Your partner";
  return (
    <motion.div variants={list} initial="hidden" animate="show" className="mx-auto max-w-4xl space-y-12 pt-2">
      <motion.header variants={rise}>
        <p className="eyebrow">Us</p>
        <h1 className="mt-3 font-display text-4xl leading-tight sm:text-5xl">The two of <span className="italic text-rose">us</span>.</h1>
      </motion.header>

      <motion.article variants={rise} aria-labelledby="us-names" className="relative isolate overflow-hidden rounded-[2rem] border border-rose/20 bg-[#3b2a31] p-8 text-paper shadow-soft sm:p-10">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/images/us-card-collage.jpg" alt="" aria-hidden decoding="async" className="pointer-events-none absolute inset-0 -z-20 size-full object-cover object-center" />
        <div aria-hidden className="pointer-events-none absolute inset-0 -z-10" style={{ background: "linear-gradient(160deg, rgba(46,27,34,0.62) 0%, rgba(82,41,54,0.72) 52%, rgba(54,27,36,0.64) 100%)" }} />
        <p className="eyebrow text-paper/80">YASHNA WORLD</p>
        <h2 id="us-names" className="sr-only">The two of us</h2>
        <div className="mt-6 grid items-center gap-4 sm:grid-cols-[1fr_auto_1fr]">
          {data.partners.map((p, i) => (
            <Fragment key={i}>
              {i === 1 && (
                <span aria-hidden className="flex justify-center">
                  <Heart className="size-7 fill-rose text-rose drop-shadow-sm sm:size-8" />
                </span>
              )}
              <div className={i === 1 ? "sm:text-left" : "sm:text-right"}>
                <p className="break-words font-display text-4xl leading-tight drop-shadow-sm sm:text-5xl">{p.displayName ?? "Your partner"}</p>
              </div>
            </Fragment>
          ))}
        </div>
        <p className="mt-3 text-center text-sm text-paper/80">that&apos;s we</p>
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
          <Link href="/world/story" className="inline-flex min-h-11 items-center gap-1.5 text-sm text-muted transition-colors hover:text-rose">Our Story<ArrowRight size={14} aria-hidden /></Link>
        </div>
        {milestones.length ? (
          <ul className="mt-3 divide-y divide-ink/10">
            {milestones.map((m) => (
              <li key={m.id} className="flex items-start gap-4 py-4">
                <span className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-full bg-blush text-rose"><Compass size={16} aria-hidden /></span>
                <div className="min-w-0">
                  <p className="break-words">{m.title}</p>
                  <p className="mt-1 text-xs text-muted"><time dateTime={m.date}>{fmtDate(m.date)}</time> · {m.byMe ? "added by you" : `added by ${partnerName}`}</p>
                  {m.description && <p className="mt-2 line-clamp-2 break-words text-sm text-muted">{m.description}</p>}
                </div>
              </li>
            ))}
          </ul>
        ) : <p className="mt-3 text-muted">Nothing shared is marked ahead yet. Days you mark together in Our Story will appear here.</p>}
      </motion.section>

      <Sheet open={editing} onClose={() => setEditing(false)} title="Our date">
        <p className="mt-3 text-muted">Either of you can set or change this, and it changes for both of you.</p>
        <WorldForm only="date" idPrefix="us" worldId={data.world.id} name={data.world.name} date={date} onSaved={() => setEditing(false)} onCancel={() => setEditing(false)} />
      </Sheet>
    </motion.div>
  );
}
