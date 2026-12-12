"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { ArrowRight, Gift, Sparkles } from "lucide-react";

/** Exact reveal instant: December 19, 2026 at 00:00:00 Asia/Kolkata (matches lib/data/birthday.ts). */
const REVEAL_AT_MS = Date.parse("2026-12-18T18:30:00.000Z");
const RISE = { hidden: { opacity: 0, y: 16 }, show: { opacity: 1, y: 0 } };
const RISE_STILL = { hidden: { opacity: 1, y: 0 }, show: { opacity: 1, y: 0 } };

function splitRemaining(ms: number) {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  return { days, hours, minutes, seconds };
}

/**
 * Shared Birthday Experience entrance on Home.
 * Renders a hydration-safe placeholder until mounted on the client, then shows either the live
 * countdown to 2026-12-19 00:00 IST or the link to /world/birthday (which enforces the server gate).
 */
export function BirthdayEntranceCard() {
  const reduce = useReducedMotion();
  const [nowMs, setNowMs] = useState<number | null>(null);

  useEffect(() => {
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const unlocked = nowMs !== null && nowMs >= REVEAL_AT_MS;
  const remaining = nowMs !== null && !unlocked ? splitRemaining(REVEAL_AT_MS - nowMs) : null;

  return (
    <motion.section
      variants={reduce ? RISE_STILL : RISE}
      aria-labelledby="birthday-entrance"
      className="surface relative overflow-hidden p-6 sm:p-8"
    >
      <div aria-hidden className="pointer-events-none absolute -right-12 -top-12 size-44 rounded-full bg-blush/80 blur-2xl" />
      <div className="relative flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-2">
          <p className="eyebrow flex items-center gap-2">
            {unlocked ? <Sparkles size={13} aria-hidden className="text-rose" /> : <Gift size={13} aria-hidden className="text-rose" />}
            December 19, 2026
          </p>
          <h2 id="birthday-entrance" className="font-display text-2xl leading-snug sm:text-3xl">
            {unlocked ? (
              <>Chandana&apos;s Birthday <span className="italic text-rose">is here</span>.</>
            ) : (
              <>A birthday chapter <span className="italic text-rose">awaits</span>.</>
            )}
          </h2>
          <p className="text-sm text-muted">
            {unlocked
              ? "Our journey, surprises, and birthday wishes are ready to open together."
              : "Opens at midnight on December 19, 2026 (IST)."}
          </p>
        </div>

        {unlocked ? (
          <Link
            href="/world/birthday"
            className="inline-flex min-h-12 shrink-0 items-center justify-center gap-2 rounded-full bg-ink px-7 text-sm text-paper transition-colors hover:bg-rose"
          >
            Open Birthday Experience
            <ArrowRight size={16} aria-hidden />
          </Link>
        ) : remaining ? (
          <div
            aria-label={`Countdown to December 19, 2026: ${remaining.days} days, ${remaining.hours} hours, ${remaining.minutes} minutes, ${remaining.seconds} seconds`}
            className="grid shrink-0 grid-cols-4 gap-2 text-center"
          >
            {[
              { value: remaining.days, label: "Days" },
              { value: remaining.hours, label: "Hrs" },
              { value: remaining.minutes, label: "Min" },
              { value: remaining.seconds, label: "Sec" },
            ].map((u) => (
              <div key={u.label} className="min-w-14 rounded-2xl bg-cream px-2.5 py-2">
                <span className="block font-display text-xl tabular-nums leading-tight text-ink sm:text-2xl">
                  {String(u.value).padStart(2, "0")}
                </span>
                <span className="block text-[0.65rem] uppercase tracking-wider text-muted">{u.label}</span>
              </div>
            ))}
          </div>
        ) : (
          <div className="shrink-0 rounded-2xl bg-cream px-4 py-3 text-sm text-muted">
            Dec 19, 2026 · 00:00 IST
          </div>
        )}
      </div>
    </motion.section>
  );
}
