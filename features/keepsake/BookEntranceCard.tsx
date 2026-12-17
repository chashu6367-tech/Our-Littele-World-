import Link from "next/link";
import { ArrowRight, BookOpenText } from "lucide-react";

export function BookEntranceCard() {
  return (
    <section
      aria-labelledby="the-way-she-saw-me-card"
      className="surface relative overflow-hidden p-6 sm:p-8"
    >
      <div
        aria-hidden
        className="pointer-events-none absolute -right-12 -top-12 size-44 rounded-full bg-blush/65 blur-2xl"
      />
      <div
        aria-hidden
        className="pointer-events-none absolute -bottom-12 left-8 size-36 rounded-full bg-gold/15 blur-2xl"
      />

      <div className="relative flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 space-y-2">
          <p className="eyebrow flex items-center gap-2">
            <BookOpenText size={13} aria-hidden className="shrink-0 text-rose" />
            <span>Our Yashna World · Special Collection</span>
          </p>
          <h2 id="the-way-she-saw-me-card" className="font-display text-2xl leading-snug text-ink sm:text-3xl">
            The Way She Saw Me
          </h2>
          <p className="font-display text-base italic text-rose">
            A Man with True Friendship
          </p>
          <p className="max-w-xl text-sm leading-relaxed text-muted">
            27 pages. Your handwriting. Your imagination. A part of our story I&apos;ll always keep.
          </p>
          <p className="pt-0.5 text-xs tracking-[0.14em] text-muted uppercase">
            An original book by Chandana.
          </p>
        </div>

        <Link
          href="/world/the-way-she-saw-me"
          prefetch={false}
          className="inline-flex min-h-12 w-full shrink-0 items-center justify-center gap-2 rounded-full bg-ink px-7 text-sm font-medium text-paper transition-colors hover:bg-rose sm:w-auto"
        >
          Open the book
          <ArrowRight size={16} aria-hidden />
        </Link>
      </div>
    </section>
  );
}
