import { notFound } from "next/navigation";
import { getWorldContext } from "@/lib/data/world";
import { getJournalEntry } from "@/lib/data/journal";
import { JournalDetailView } from "@/features/journal/JournalDetailView";

export default async function JournalEntryPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await getWorldContext();
  const entry = await getJournalEntry(id, ctx.me.id, ctx.partner?.displayName ?? "Your partner", ctx.me.displayName);
  if (!entry) notFound(); // identical for missing / deleted / private-to-someone-else / malformed
  return <JournalDetailView entry={entry} worldId={ctx.world.id} meId={ctx.me.id} />;
}
