"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { motion, useReducedMotion } from "motion/react";
import { Clock, Eye, Gift, Lock, Pencil, Plus, Sparkles } from "lucide-react";
import { Sheet } from "@/components/Sheet";
import { useOpenSurpriseCreate } from "@/components/CreateContext";
import { createClient } from "@/lib/supabase/client";
import { genericMessage } from "@/lib/auth/messages";
import { openSurprise } from "@/lib/data/surprises";
import { SurpriseForm } from "./SurpriseForm";
import type { SurpriseItem } from "@/types/surprises";

const LIST = { hidden: {}, show: { transition: { staggerChildren: 0.07 } } };
const LIST_STILL = { hidden: {}, show: {} };
const RISE = { hidden: { opacity: 0, y: 16 }, show: { opacity: 1, y: 0 } };
const RISE_STILL = { hidden: { opacity: 1, y: 0 }, show: { opacity: 1, y: 0 } };
const TAP = { scale: 0.97 };

/** Formats an ISO timestamp consistently in India Standard Time (Asia/Kolkata). */
function fmtIst(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Kolkata",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(d)} IST`;
}

export function SurprisesView({
  initial,
  worldId,
  meId,
  partner,
}: {
  initial: SurpriseItem[];
  worldId: string;
  meId: string;
  partner: string;
}) {
  const router = useRouter();
  const openNew = useOpenSurpriseCreate();
  const reduce = useReducedMotion();
  const rise = reduce ? RISE_STILL : RISE;
  const [items, setItems] = useState<SurpriseItem[]>(initial);
  const [viewing, setViewing] = useState<SurpriseItem | null>(null);
  const [previewing, setPreviewing] = useState<SurpriseItem | null>(null);
  const [editing, setEditing] = useState<SurpriseItem | null>(null);
  const [opening, setOpening] = useState(false);
  const [openError, setOpenError] = useState("");
  const [nowMs] = useState(() => Date.now());

  useEffect(() => {
    setItems(initial);
  }, [initial]);

  // Creator's own surprises are never shown in "received".
  const received = items.filter((s) => !s.byMe);
  const prepared = items.filter((s) => s.byMe);

  async function handleOpen(s: SurpriseItem) {
    if (opening || s.byMe || s.openedAt) return;
    setOpening(true);
    setOpenError("");
    try {
      const openedAt = await openSurprise(createClient(), s.id);
      const updated: SurpriseItem = { ...s, openedAt };
      setItems((prev) => prev.map((x) => (x.id === s.id ? updated : x)));
      setViewing(updated);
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
      className="mx-auto max-w-3xl space-y-10 pt-2"
    >
      <motion.header variants={rise} className="flex items-end justify-between gap-4">
        <div>
          <p className="eyebrow">Surprises</p>
          <h1 className="mt-3 font-display text-4xl leading-tight sm:text-5xl">
            Little things waiting to be <span className="italic text-rose">unlocked</span>.
          </h1>
        </div>
        {items.length > 0 && (
          <motion.button
            whileTap={reduce ? undefined : TAP}
            onClick={openNew}
            aria-label="New surprise"
            className="flex min-h-12 shrink-0 items-center gap-2 rounded-full bg-ink px-5 text-paper transition-colors hover:bg-rose"
          >
            <Plus size={18} aria-hidden />
            <span className="hidden sm:inline">New surprise</span>
          </motion.button>
        )}
      </motion.header>

      {items.length === 0 ? (
        <motion.section variants={rise} aria-labelledby="surprises-empty" className="surface mx-auto max-w-lg px-8 py-14 text-center">
          <span className="mx-auto grid size-14 place-items-center rounded-full bg-blush text-rose">
            <Gift size={24} aria-hidden />
          </span>
          <h2 id="surprises-empty" className="mt-6 font-display text-3xl">
            Leave a little <span className="italic text-rose">wonder</span> for each other.
          </h2>
          <p className="mt-3 text-muted">
            Write a surprise note for {partner}—share it right away or set an unlock date in IST.
          </p>
          <motion.button
            whileTap={reduce ? undefined : TAP}
            onClick={openNew}
            className="mt-7 inline-flex min-h-12 items-center gap-2 rounded-full bg-ink px-8 text-paper transition-colors hover:bg-rose"
          >
            <Plus size={18} aria-hidden />
            Create a surprise
          </motion.button>
        </motion.section>
      ) : (
        <div className="space-y-12">
          <motion.section variants={rise} aria-labelledby="for-you" className="space-y-4">
            <h2 id="for-you" className="font-display text-2xl">For you</h2>
            {received.length === 0 ? (
              <p className="text-sm text-muted">Nothing unlocked from {partner} right now.</p>
            ) : (
              <ul className="grid gap-4 sm:grid-cols-2">
                {received.map((s) => {
                  const isOpened = !!s.openedAt;
                  return (
                    <li key={s.id}>
                      <button
                        type="button"
                        onClick={() => { setOpenError(""); setViewing(s); }}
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
                          <h3 className="mt-3 break-words font-display text-xl leading-snug">{s.title}</h3>
                          <p className="mt-2 text-sm text-muted">
                            {isOpened ? "From " + partner : `From ${partner} — tap to unwrap`}
                          </p>
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </motion.section>

          <motion.section variants={rise} aria-labelledby="prepared" className="space-y-4">
            <h2 id="prepared" className="font-display text-2xl">Prepared by you</h2>
            {prepared.length === 0 ? (
              <p className="text-sm text-muted">You haven&apos;t prepared any surprises for {partner} yet.</p>
            ) : (
              <ul className="space-y-4">
                {prepared.map((s) => {
                  const locked = !!s.unlockAt && new Date(s.unlockAt).getTime() > nowMs;
                  return (
                    <li key={s.id} className="surface p-6">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          {s.openedAt ? (
                            <span className="inline-flex items-center gap-1.5 rounded-full bg-cream px-2.5 py-1 text-muted">
                              <Sparkles size={12} aria-hidden />
                              Opened by {partner} · {fmtIst(s.openedAt)}
                            </span>
                          ) : locked ? (
                            <span className="inline-flex items-center gap-1.5 rounded-full bg-blush px-2.5 py-1 text-rose">
                              <Lock size={12} aria-hidden />
                              Unlocks {fmtIst(s.unlockAt!)}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 rounded-full bg-cream px-2.5 py-1 text-muted">
                              <Clock size={12} aria-hidden />
                              {s.unlockAt ? `Unlocked ${fmtIst(s.unlockAt)}` : `Shared with ${partner}`}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setPreviewing(s)}
                            aria-label={`Preview ${s.title}`}
                            className="inline-flex min-h-11 items-center gap-1.5 rounded-full px-3.5 text-sm text-muted transition-colors hover:text-ink"
                          >
                            <Eye size={15} aria-hidden />
                            Preview
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditing(s)}
                            aria-label={`Edit ${s.title}`}
                            className="inline-flex min-h-11 items-center gap-1.5 rounded-full px-3.5 text-sm text-muted transition-colors hover:text-ink"
                          >
                            <Pencil size={15} aria-hidden />
                            Edit
                          </button>
                        </div>
                      </div>
                      <h3 className="mt-3 break-words font-display text-xl leading-snug">{s.title}</h3>
                      <p className="mt-2 line-clamp-3 whitespace-pre-wrap break-words text-sm text-muted">{s.content}</p>
                    </li>
                  );
                })}
              </ul>
            )}
          </motion.section>
        </div>
      )}

      <Sheet open={!!viewing} onClose={() => !opening && setViewing(null)} title={viewing?.title ?? "Surprise"}>
        {viewing && (
          <div className="mt-4 space-y-5">
            <p className="text-sm text-muted">
              From {partner}
              {viewing.openedAt ? ` · Opened ${fmtIst(viewing.openedAt)}` : ""}
            </p>
            {viewing.openedAt ? (
              <div className="whitespace-pre-wrap break-words rounded-2xl bg-cream p-5 text-base leading-relaxed">
                {viewing.content}
              </div>
            ) : (
              <div className="space-y-4 rounded-2xl bg-cream p-6 text-center">
                <span className="mx-auto grid size-12 place-items-center rounded-full bg-blush text-rose">
                  <Gift size={22} aria-hidden />
                </span>
                <p className="text-muted">
                  {partner} left this surprise for you. Open it when you&apos;re ready—this will mark it as opened.
                </p>
                <p role="alert" aria-live="polite" className="min-h-5 text-sm text-rose">{openError}</p>
                <motion.button
                  whileTap={reduce ? undefined : TAP}
                  type="button"
                  onClick={() => void handleOpen(viewing)}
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

      <Sheet open={!!previewing} onClose={() => setPreviewing(null)} title={previewing?.title ?? "Preview surprise"}>
        {previewing && previewing.byMe && (() => {
          const isLocked = !previewing.openedAt && !!previewing.unlockAt && new Date(previewing.unlockAt).getTime() > nowMs;
          return (
            <div className="mt-4 space-y-5">
              <div className="space-y-2">
                <p className="text-sm text-muted">For {partner}</p>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  {previewing.openedAt ? (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-cream px-2.5 py-1 text-muted">
                      <Sparkles size={12} aria-hidden />
                      Opened by {partner} · {fmtIst(previewing.openedAt)}
                    </span>
                  ) : isLocked ? (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-blush px-2.5 py-1 text-rose">
                      <Lock size={12} aria-hidden />
                      Remains locked for {partner} · Unlocks {fmtIst(previewing.unlockAt!)}
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-cream px-2.5 py-1 text-muted">
                      <Clock size={12} aria-hidden />
                      {previewing.unlockAt ? `Unlocked ${fmtIst(previewing.unlockAt)}` : `Shared with ${partner}`} · Waiting to be opened
                    </span>
                  )}
                </div>
              </div>
              <div className="whitespace-pre-wrap break-words rounded-2xl bg-cream p-5 text-base leading-relaxed">
                {previewing.content}
              </div>
              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => setPreviewing(null)}
                  className="min-h-12 rounded-full bg-ink px-7 text-sm text-paper transition-colors hover:bg-rose"
                >
                  Close
                </button>
              </div>
            </div>
          );
        })()}
      </Sheet>

      <Sheet open={!!editing} onClose={() => setEditing(null)} title="Edit surprise">
        {editing && editing.byMe && (
          <SurpriseForm
            worldId={worldId}
            meId={meId}
            surprise={editing}
            onCancel={() => setEditing(null)}
            onDone={() => { setEditing(null); router.refresh(); }}
          />
        )}
      </Sheet>
    </motion.div>
  );
}
