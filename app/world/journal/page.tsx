import { getWorldContext } from "@/lib/data/world";
import { getJournalEntries } from "@/lib/data/journal";
import { JournalView } from "@/features/journal/JournalView";

export default async function JournalPage() {
  const ctx = await getWorldContext();
  const { entries, truncated } = await getJournalEntries(ctx.me.id);
  return <JournalView entries={entries} truncated={truncated} partner={ctx.partner?.displayName ?? "your partner"} />;
}
