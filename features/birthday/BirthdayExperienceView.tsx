"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { motion, useReducedMotion } from "motion/react";
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, BookHeart, Camera, Clock, Compass, Gift, Lock, Mail, MapPin, Sparkles } from "lucide-react";
import { Sheet } from "@/components/Sheet";
import { createClient } from "@/lib/supabase/client";
import { genericMessage } from "@/lib/auth/messages";
import { openSurprise } from "@/lib/data/surprises";
import { fmtDate, fmtWritten } from "@/lib/format";
import { MediaGallery } from "@/features/memories/MediaGallery";
import type { BirthdayExperienceResult, BirthdayJourneyEntry, BirthdaySurpriseItem } from "@/lib/data/birthday";

function fmtIst(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Kolkata",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(d)} IST`;
}

const LIST = { hidden: {}, show: { transition: { staggerChildren: 0.1 } } };
const LIST_STILL = { hidden: {}, show: {} };
const RISE = { hidden: { opacity: 0, y: 16 }, show: { opacity: 1, y: 0 } };
const RISE_STILL = { hidden: { opacity: 1, y: 0 }, show: { opacity: 1, y: 0 } };
const TAP = { scale: 0.97 };

function JourneyCard({ entry, partnerName, reduce }: { entry: BirthdayJourneyEntry; partnerName: string; reduce: boolean | null }) {
  const isMilestone = entry.kind === "milestone";
  return (
    <motion.li
      initial={reduce ? false : { opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={reduce ? { duration: 0 } : { duration: 0.35, ease: "easeOut" }}
      className="relative"
    >
      <span aria-hidden className="absolute -left-[1.85rem] top-7 size-2.5 rounded-full bg-rose ring-4 ring-paper" />
      <article className="surface space-y-4 p-6 sm:p-7">
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 ${
              isMilestone ? "bg-blush text-rose" : "bg-cream text-ink"
            }`}
          >
            {isMilestone ? <Compass size={12} aria-hidden /> : <Camera size={12} aria-hidden />}
            {isMilestone ? "Milestone" : "Memory"}
          </span>
          <time dateTime={entry.date}>{fmtDate(entry.date)}</time>
          {entry.kind === "memory" && entry.location && (
            <span className="inline-flex items-center gap-1">
              <MapPin size={12} aria-hidden />
              {entry.location}
            </span>
          )}
          <span>· {entry.byMe ? "From you" : `From ${partnerName}`}</span>
        </div>

        <h3 className="break-words font-display text-2xl leading-snug">{entry.title}</h3>

        {entry.description && (
          <p className="whitespace-pre-wrap break-words text-base leading-relaxed text-muted">{entry.description}</p>
        )}

        {entry.kind === "memory" && entry.media.length > 0 && (
          <div className="pt-1">
            <MediaGallery media={entry.media} title={entry.title} />
          </div>
        )}

        {entry.kind === "memory" && (
          <div className="pt-1">
            <Link href={`/world/memories/${entry.id}`} className="inline-flex min-h-11 items-center gap-1.5 text-sm text-rose hover:underline">
              View memory details
              <ArrowRight size={14} aria-hidden />
            </Link>
          </div>
        )}
      </article>
    </motion.li>
  );
}

export function BirthdayExperienceView({
  experience,
  meName,
  partnerName,
  worldName,
}: {
  experience: BirthdayExperienceResult;
  meName: string;
  partnerName: string;
  worldName: string;
}) {
  const router = useRouter();
  const reduce = useReducedMotion();
  const rise = reduce ? RISE_STILL : RISE;
  const [entered, setEntered] = useState(false);
  const [surprises, setSurprises] = useState<BirthdaySurpriseItem[]>(experience.unlocked ? experience.surprises : []);
  const [viewingSurprise, setViewingSurprise] = useState<BirthdaySurpriseItem | null>(null);
  const [opening, setOpening] = useState(false);
  const [openError, setOpenError] = useState("");
  const [nowMs] = useState(() => Date.now());
  const revealRef = useRef<HTMLElement>(null);
  const journeyRef = useRef<HTMLElement>(null);
  const surprisesRef = useRef<HTMLElement>(null);
  const messageRef = useRef<HTMLElement>(null);
  const foreverRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (experience.unlocked) setSurprises(experience.surprises);
  }, [experience]);

  if (!experience.unlocked) {
    return (
      <motion.div
        variants={reduce ? LIST_STILL : LIST}
        initial={reduce ? false : "hidden"}
        animate="show"
        className="mx-auto max-w-xl pt-6 md:pt-16"
      >
        <motion.section variants={rise} aria-labelledby="birthday-locked" className="surface px-8 py-12 text-center">
          <span className="mx-auto grid size-14 place-items-center rounded-full bg-blush text-rose">
            <Gift size={24} aria-hidden />
          </span>
          <p className="eyebrow mt-6">December 19, 2026</p>
          <h1 id="birthday-locked" className="mt-3 font-display text-3xl leading-snug">
            Not quite <span className="italic text-rose">midnight</span> yet.
          </h1>
          <p className="mt-3 text-muted">
            Chandana&apos;s Birthday Experience opens on December 19, 2026 at 12:00 AM IST.
          </p>
          <Link
            href="/world/home"
            className="mt-7 inline-flex min-h-12 items-center gap-2 rounded-full bg-ink px-7 text-sm text-paper transition-colors hover:bg-rose"
          >
            <ArrowLeft size={16} aria-hidden />
            Back to Home
          </Link>
        </motion.section>
      </motion.div>
    );
  }

  function startJourney() {
    setEntered(true);
    window.requestAnimationFrame(() => {
      journeyRef.current?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
    });
  }

  const receivedSurprises = surprises.filter((s) => !s.byMe);
  const preparedSurprises = surprises.filter((s) => s.byMe);

  async function handleOpenSurprise(s: BirthdaySurpriseItem) {
    if (opening || s.byMe || (s.openedAt && s.content !== null)) return;
    setOpening(true);
    setOpenError("");
    const supabase = createClient();
    let openedAt = s.openedAt;
    try {
      if (!openedAt) {
        openedAt = await openSurprise(supabase, s.id);
      }
      const { data, error } = await supabase
        .from("surprises")
        .select("content")
        .eq("id", s.id)
        .single<{ content: string }>();
      if (error || !data) {
        // Reconcile openedAt without exposing content if the follow-up fetch fails.
        const reconciled: BirthdaySurpriseItem = { ...s, openedAt, content: null };
        setSurprises((prev) => prev.map((x) => (x.id === s.id ? reconciled : x)));
        setViewingSurprise(reconciled);
        setOpenError(genericMessage(error ?? new Error("Surprise content could not be loaded"), "surprise-open"));
        router.refresh();
        return;
      }
      const updated: BirthdaySurpriseItem = { ...s, openedAt, content: data.content };
      setSurprises((prev) => prev.map((x) => (x.id === s.id ? updated : x)));
      setViewingSurprise(updated);
      router.refresh();
    } catch (err) {
      setOpenError(genericMessage(err as Error, "surprise-open"));
    } finally {
      setOpening(false);
    }
  }

  return (
    <motion.div
      variants={reduce ? LIST_STILL : LIST}
      initial={reduce ? false : "hidden"}
      animate="show"
      className="mx-auto max-w-3xl space-y-12 pt-2"
    >
      <motion.header ref={revealRef} variants={rise} className="space-y-3">
        <p className="eyebrow">{worldName} · December 19, 2026</p>
        <h1 className="font-display text-4xl leading-tight sm:text-5xl">
          Happy Birthday, <span className="italic text-rose">Chandana</span>.
        </h1>
      </motion.header>

      <motion.article
        variants={rise}
        className="relative isolate overflow-hidden rounded-[2rem] p-8 text-media-ink shadow-soft sm:p-12"
        style={{ background: "linear-gradient(160deg,#3b2a31,#6b3a47 60%,#8f4a58)" }}
      >
        <div aria-hidden className="pointer-events-none absolute -right-16 -top-20 -z-10 size-80 rounded-full bg-gold/40 blur-3xl" />
        <div aria-hidden className="pointer-events-none absolute -bottom-24 left-1/3 -z-10 size-72 rounded-full bg-rose/50 blur-3xl" />

        <div className="space-y-5">
          <span className="inline-flex items-center gap-2 rounded-full border border-media-ink/20 bg-media-ink/10 px-3.5 py-1.5 text-xs tracking-wide text-media-ink/90">
            <Sparkles size={13} aria-hidden />
            Stage 1 · Birthday Reveal
          </span>
          <h2 className="font-display text-3xl leading-snug sm:text-4xl">
            For {meName} <span className="italic">&amp;</span> {partnerName}
          </h2>
          <p className="max-w-xl text-base leading-relaxed text-media-ink/85">
            Welcome to our December 19 birthday chapter inside Our Little World.
          </p>
          <div className="pt-2">
            <motion.button
              whileTap={reduce ? undefined : TAP}
              type="button"
              onClick={startJourney}
              className="inline-flex min-h-12 items-center gap-2 rounded-full bg-media-ink px-7 text-sm font-medium text-[#2b2124] transition-colors hover:bg-[#f1dcd8]"
            >
              {entered ? "Continue to Our Journey" : "Begin Our Journey"}
              <ArrowRight size={16} aria-hidden />
            </motion.button>
          </div>
        </div>
      </motion.article>

      {entered && (
        <motion.section
          ref={journeyRef}
          initial={reduce ? false : { opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          aria-labelledby="stage-journey"
          className="space-y-8 scroll-mt-6"
        >
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="eyebrow">Stage 2 · Our Journey</p>
              <h2 id="stage-journey" className="mt-2 font-display text-3xl leading-snug">
                The chapters that brought us <span className="italic text-rose">here</span>.
              </h2>
            </div>
            <button
              type="button"
              onClick={() => revealRef.current?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" })}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-ink/15 px-4 text-sm text-muted transition-colors hover:border-rose hover:text-rose"
            >
              <ArrowUp size={14} aria-hidden />
              Back to Reveal
            </button>
          </div>

          {experience.journey.length === 0 ? (
            <div className="surface px-8 py-12 text-center">
              <span className="mx-auto grid size-14 place-items-center rounded-full bg-blush text-rose">
                <Compass size={24} aria-hidden />
              </span>
              <h3 className="mt-5 font-display text-2xl">No shared chapters here yet.</h3>
              <p className="mt-2 text-sm text-muted">
                Shared milestones and memories dated on or before December 19, 2026 will appear here chronologically.
              </p>
              <div className="mt-6 flex flex-wrap justify-center gap-3">
                <Link href="/world/story" className="inline-flex min-h-11 items-center rounded-full border border-ink/15 px-5 text-sm hover:border-rose hover:text-rose">
                  Open Our Story
                </Link>
                <Link href="/world/memories" className="inline-flex min-h-11 items-center rounded-full bg-ink px-5 text-sm text-paper hover:bg-rose">
                  Open Memories
                </Link>
              </div>
            </div>
          ) : (
            <ul className="space-y-6 border-l border-gold/40 pl-7">
              {experience.journey.map((entry) => (
                <JourneyCard key={`${entry.kind}-${entry.id}`} entry={entry} partnerName={partnerName} reduce={reduce} />
              ))}
            </ul>
          )}
        </motion.section>
      )}

      {entered && (
        <motion.section
          ref={surprisesRef}
          initial={reduce ? false : { opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          aria-labelledby="stage-surprises"
          className="space-y-8 border-t border-ink/10 pt-10 scroll-mt-6"
        >
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="eyebrow">Stage 3 · Personal Surprises</p>
              <h2 id="stage-surprises" className="mt-2 font-display text-3xl leading-snug">
                Notes &amp; surprises waiting to be <span className="italic text-rose">opened</span>.
              </h2>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => messageRef.current?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" })}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-ink/15 px-4 text-sm text-muted transition-colors hover:border-rose hover:text-rose"
              >
                Birthday Message
                <ArrowDown size={14} aria-hidden />
              </button>
              <Link
                href="/world/surprises"
                className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-ink/15 px-4 text-sm text-muted transition-colors hover:border-rose hover:text-rose"
              >
                Manage in Surprises
                <ArrowRight size={14} aria-hidden />
              </Link>
            </div>
          </div>

          {surprises.length === 0 ? (
            <div className="surface px-8 py-12 text-center">
              <span className="mx-auto grid size-14 place-items-center rounded-full bg-blush text-rose">
                <Gift size={24} aria-hidden />
              </span>
              <h3 className="mt-5 font-display text-2xl">No surprises unlocked here yet.</h3>
              <p className="mt-2 text-sm text-muted">
                Surprises shared for you or prepared by you appear here once unlocked.
              </p>
              <Link
                href="/world/surprises"
                className="mt-6 inline-flex min-h-11 items-center rounded-full bg-ink px-6 text-sm text-paper hover:bg-rose"
              >
                Open Surprises
              </Link>
            </div>
          ) : (
            <div className="space-y-8">
              <div className="space-y-4">
                <h3 className="font-display text-2xl">For you</h3>
                {receivedSurprises.length === 0 ? (
                  <p className="text-sm text-muted">Nothing unlocked from {partnerName} right now.</p>
                ) : (
                  <ul className="grid gap-4 sm:grid-cols-2">
                    {receivedSurprises.map((s) => {
                      const isOpened = !!s.openedAt;
                      return (
                        <li key={s.id}>
                          <button
                            type="button"
                            onClick={() => { setOpenError(""); setViewingSurprise(s); }}
                            className="surface flex min-h-11 w-full flex-col justify-between p-6 text-left transition-shadow hover:shadow-soft"
                          >
                            <div>
                              <div className="flex flex-wrap items-center gap-2 text-xs">
                                {isOpened ? (
                                  <span className="inline-flex items-center gap-1.5 rounded-full bg-cream px-2.5 py-1 text-muted">
                                    <Sparkles size={12} aria-hidden />
                                    Opened · {fmtIst(s.openedAt!)}
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1.5 rounded-full bg-blush px-2.5 py-1 text-rose">
                                    <Gift size={12} aria-hidden />
                                    Ready to open
                                  </span>
                                )}
                              </div>
                              <h4 className="mt-3 break-words font-display text-xl leading-snug">{s.title}</h4>
                              <p className="mt-2 text-sm text-muted">
                                {isOpened ? `From ${partnerName}` : `From ${partnerName} — tap to unwrap`}
                              </p>
                            </div>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>

              {preparedSurprises.length > 0 && (
                <div className="space-y-4">
                  <h3 className="font-display text-2xl">Prepared by you</h3>
                  <ul className="space-y-3">
                    {preparedSurprises.map((s) => {
                      const isLocked = !!s.unlockAt && new Date(s.unlockAt).getTime() > nowMs;
                      return (
                        <li key={s.id} className="surface p-5">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            {s.openedAt ? (
                              <span className="inline-flex items-center gap-1.5 rounded-full bg-cream px-2.5 py-1 text-muted">
                                <Sparkles size={12} aria-hidden />
                                Opened by {partnerName} · {fmtIst(s.openedAt)}
                              </span>
                            ) : isLocked ? (
                              <span className="inline-flex items-center gap-1.5 rounded-full bg-blush px-2.5 py-1 text-rose">
                                <Lock size={12} aria-hidden />
                                Scheduled · Unlocks {fmtIst(s.unlockAt!)}
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1.5 rounded-full bg-cream px-2.5 py-1 text-muted">
                                <Clock size={12} aria-hidden />
                                {s.unlockAt ? `Unlocked ${fmtIst(s.unlockAt)}` : `Ready for ${partnerName}`}
                              </span>
                            )}
                          </div>
                          <h4 className="mt-2.5 break-words font-display text-xl leading-snug">{s.title}</h4>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </div>
          )}
        </motion.section>
      )}

      {entered && (
        <motion.section
          ref={messageRef}
          initial={reduce ? false : { opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          aria-labelledby="stage-message"
          className="space-y-8 border-t border-ink/10 pt-10 scroll-mt-6"
        >
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="eyebrow">Stage 4 · Birthday Message</p>
              <h2 id="stage-message" className="mt-2 font-display text-3xl leading-snug">
                Words kept in <span className="italic text-rose">our world</span>.
              </h2>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => surprisesRef.current?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" })}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-ink/15 px-4 text-sm text-muted transition-colors hover:border-rose hover:text-rose"
              >
                <ArrowUp size={14} aria-hidden />
                Back to Surprises
              </button>
              <button
                type="button"
                onClick={() => foreverRef.current?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" })}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-ink/15 px-4 text-sm text-muted transition-colors hover:border-rose hover:text-rose"
              >
                Forever in Our World
                <ArrowDown size={14} aria-hidden />
              </button>
            </div>
          </div>

          {experience.letters.length > 0 ? (
            <div className="space-y-4">
              {experience.letters.map((letter, idx) => (
                <article key={letter.id} className={idx === 0 ? "surface space-y-4 p-7 sm:p-9" : "surface space-y-3 p-6"}>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-blush px-2.5 py-1 text-rose">
                      <Mail size={12} aria-hidden />
                      Shared letter
                    </span>
                    <time dateTime={letter.writtenAt} suppressHydrationWarning>
                      {fmtWritten(letter.writtenAt)}
                    </time>
                    <span>· {letter.byMe ? "From you" : `From ${partnerName}`}</span>
                  </div>
                  <h3 className="break-words font-display text-2xl leading-snug">{letter.title}</h3>
                  <p className="whitespace-pre-wrap break-words text-base leading-relaxed text-ink/90">
                    {letter.body}
                  </p>
                  <div className="pt-1">
                    <Link
                      href={`/world/letters/${letter.id}`}
                      className="inline-flex min-h-11 items-center gap-1.5 text-sm text-rose hover:underline"
                    >
                      Read in Letters
                      <ArrowRight size={14} aria-hidden />
                    </Link>
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <div className="surface space-y-4 p-8 text-center">
              <span className="mx-auto grid size-14 place-items-center rounded-full bg-blush text-rose">
                <Mail size={24} aria-hidden />
              </span>
              <h3 className="font-display text-2xl">
                {meName} &amp; {partnerName} · {worldName}
              </h3>
              <p className="mx-auto max-w-md text-sm text-muted">
                No shared Digital Letters dated on or before December 19, 2026 are here yet. You can read or write shared letters anytime in Letters.
              </p>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <Link
              href="/world/story"
              className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-ink/15 px-5 text-sm text-muted transition-colors hover:border-rose hover:text-rose"
            >
              Our Story
              <ArrowRight size={14} aria-hidden />
            </Link>
            <Link
              href="/world/letters"
              className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-ink/15 px-5 text-sm text-muted transition-colors hover:border-rose hover:text-rose"
            >
              Digital Letters
              <ArrowRight size={14} aria-hidden />
            </Link>
            <Link
              href="/world/memories"
              className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-ink/15 px-5 text-sm text-muted transition-colors hover:border-rose hover:text-rose"
            >
              Memories
              <ArrowRight size={14} aria-hidden />
            </Link>
          </div>
        </motion.section>
      )}

      {entered && (
        <motion.section
          ref={foreverRef}
          initial={reduce ? false : { opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          aria-labelledby="stage-forever"
          className="space-y-8 border-t border-ink/10 pt-10 scroll-mt-6"
        >
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="eyebrow">Stage 5 · December 19, 2026</p>
              <h2 id="stage-forever" className="mt-2 font-display text-3xl leading-snug">
                Forever in <span className="italic text-rose">Our World</span>
              </h2>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => messageRef.current?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" })}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-ink/15 px-4 text-sm text-muted transition-colors hover:border-rose hover:text-rose"
              >
                <ArrowUp size={14} aria-hidden />
                Back to Message
              </button>
              <button
                type="button"
                onClick={() => revealRef.current?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" })}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-ink/15 px-4 text-sm text-muted transition-colors hover:border-rose hover:text-rose"
              >
                <ArrowUp size={14} aria-hidden />
                Back to Reveal
              </button>
            </div>
          </div>

          <article className="surface space-y-5 p-8 sm:p-10">
            <span className="grid size-12 place-items-center rounded-full bg-blush text-rose">
              <BookHeart size={22} aria-hidden />
            </span>
            <p className="font-display text-2xl leading-snug text-ink sm:text-3xl">
              Two people. One world. Equal control. A lifetime of memories.
            </p>
            <p className="text-base leading-relaxed text-muted">
              This December 19, 2026 birthday chapter stays here in {worldName} for {meName} and {partnerName},
              preserving our shared moments dated on or before December 19, 2026 while Our Story and Memories
              continue growing with everything that comes next.
            </p>
            {experience.hasBirthdayChapter && (
              <p className="text-sm text-rose">
                A December 19, 2026 chapter is already part of Our Story.
              </p>
            )}
            <div className="flex flex-wrap items-center gap-3 pt-2">
              <Link
                href="/world/home"
                className="inline-flex min-h-12 items-center gap-2 rounded-full bg-ink px-7 text-sm text-paper transition-colors hover:bg-rose"
              >
                Return Home
                <ArrowRight size={15} aria-hidden />
              </Link>
              <Link
                href="/world/story"
                className="inline-flex min-h-12 items-center gap-2 rounded-full border border-ink/15 px-6 text-sm text-ink transition-colors hover:border-rose hover:text-rose"
              >
                Continue in Our Story
              </Link>
              <Link
                href="/world/memories"
                className="inline-flex min-h-12 items-center gap-2 rounded-full border border-ink/15 px-6 text-sm text-muted transition-colors hover:border-rose hover:text-rose"
              >
                Open Memories
              </Link>
            </div>
          </article>
        </motion.section>
      )}

      <Sheet
        open={!!viewingSurprise}
        onClose={() => !opening && setViewingSurprise(null)}
        title={viewingSurprise?.title ?? "Surprise"}
      >
        {viewingSurprise && !viewingSurprise.byMe && (
          <div className="mt-4 space-y-5">
            <p className="text-sm text-muted">
              From {partnerName}
              {viewingSurprise.openedAt ? ` · Opened ${fmtIst(viewingSurprise.openedAt)}` : ""}
            </p>
            {viewingSurprise.openedAt && viewingSurprise.content !== null ? (
              <div className="whitespace-pre-wrap break-words rounded-2xl bg-cream p-5 text-base leading-relaxed">
                {viewingSurprise.content}
              </div>
            ) : viewingSurprise.openedAt ? (
              <div className="space-y-4 rounded-2xl bg-cream p-6 text-center">
                <p className="text-muted">Your surprise is opened, but we couldn&apos;t load the message right now.</p>
                <p role="alert" aria-live="polite" className="min-h-5 text-sm text-rose">{openError}</p>
                <motion.button
                  whileTap={reduce ? undefined : TAP}
                  type="button"
                  onClick={() => void handleOpenSurprise(viewingSurprise)}
                  disabled={opening}
                  className="min-h-12 rounded-full bg-ink px-8 text-paper transition-colors hover:bg-rose disabled:opacity-60"
                >
                  {opening ? "Loading…" : "Try again"}
                </motion.button>
              </div>
            ) : (
              <div className="space-y-4 rounded-2xl bg-cream p-6 text-center">
                <span className="mx-auto grid size-12 place-items-center rounded-full bg-blush text-rose">
                  <Gift size={22} aria-hidden />
                </span>
                <p className="text-muted">
                  {partnerName} left this surprise for you. Open it when you&apos;re ready—this will mark it as opened.
                </p>
                <p role="alert" aria-live="polite" className="min-h-5 text-sm text-rose">{openError}</p>
                <motion.button
                  whileTap={reduce ? undefined : TAP}
                  type="button"
                  onClick={() => void handleOpenSurprise(viewingSurprise)}
                  disabled={opening}
                  className="min-h-12 rounded-full bg-ink px-8 text-paper transition-colors hover:bg-rose disabled:opacity-60"
                >
                  {opening ? "Opening…" : "Open surprise"}
                </motion.button>
              </div>
            )}
          </div>
        )}
      </Sheet>
    </motion.div>
  );
}
