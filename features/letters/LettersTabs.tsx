import { PrefetchLink } from "@/components/PrefetchLink";

const base = "inline-flex min-h-11 items-center rounded-full px-5 text-sm transition-colors motion-reduce:transition-none";
/** Switches between the two views of the Letters section. Plain links (no state), so each view stays its own page. */
export function LettersTabs({ current }: { current: "digital" | "handwritten" }) {
  const item = (key: "digital" | "handwritten", href: string, label: string) => (
    <PrefetchLink href={href} aria-current={current === key ? "page" : undefined}
      className={`${base} ${current === key ? "bg-ink text-paper" : "text-muted hover:text-ink"}`}>{label}</PrefetchLink>
  );
  return (
    <nav aria-label="Kinds of letters" className="inline-flex gap-1 rounded-full bg-cream p-1">
      {item("digital", "/world/letters", "Digital")}
      {item("handwritten", "/world/letters/handwritten", "Handwritten")}
    </nav>
  );
}
