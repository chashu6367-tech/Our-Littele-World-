import { ArrowRight, BookOpenText } from "lucide-react";
import { PrefetchLink } from "@/components/PrefetchLink";

export function BookEntranceCard({ coverUrl = null }: { coverUrl?: string | null }) {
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

      <div className="relative flex flex-col gap-6 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0 flex-1 space-y-2 sm:self-center">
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

        <div className="flex w-full shrink-0 flex-col items-center gap-3.5 sm:w-auto">
          <PrefetchLink
            href="/world/the-way-she-saw-me"
            aria-label="Preview cover of The Way She Saw Me"
            className="group relative block w-28 overflow-hidden rounded-xl border border-ink/15 bg-cream shadow-soft transition-transform duration-300 hover:-translate-y-0.5 sm:w-32"
            style={{ aspectRatio: "1107 / 1800" }}
          >
            {coverUrl ? (
              <>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={coverUrl}
                  alt="Cover of The Way She Saw Me notebook by Chandana"
                  decoding="async"
                  className="size-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
                />
                <span
                  aria-hidden
                  className="pointer-events-none absolute inset-y-0 left-0 w-2 bg-gradient-to-r from-black/20 to-transparent"
                />
              </>
            ) : (
              <div className="flex size-full flex-col items-center justify-center gap-2 bg-blush/50 p-3 text-center">
                <BookOpenText size={22} aria-hidden className="text-rose" />
                <span className="font-display text-xs leading-tight text-ink">
                  The Way She Saw Me
                </span>
              </div>
            )}
          </PrefetchLink>

          <PrefetchLink
            href="/world/the-way-she-saw-me"
            className="inline-flex min-h-12 w-full shrink-0 items-center justify-center gap-2 rounded-full bg-ink px-7 text-sm font-medium text-paper transition-colors hover:bg-rose sm:w-auto"
          >
            Open the book
            <ArrowRight size={16} aria-hidden />
          </PrefetchLink>
        </div>
      </div>
    </section>
  );
}
