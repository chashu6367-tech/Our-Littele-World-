import { createClient } from "@/lib/supabase/server";
import { getWorldContext } from "@/lib/data/world";
import { getJournalEntries } from "@/lib/data/journal";
import { getKeepsakeCoverUrl, THE_WAY_SHE_SAW_ME_SLUG } from "@/lib/data/keepsake";
import { JournalView } from "@/features/journal/JournalView";

export default async function JournalPage() {
  const ctx = await getWorldContext();
  const supabase = await createClient();
  const [{ entries, truncated }, bookCoverUrl] = await Promise.all([
    getJournalEntries(ctx.me.id),
    getKeepsakeCoverUrl(supabase, THE_WAY_SHE_SAW_ME_SLUG, ctx.world.id),
  ]);
  return (
    <JournalView
      entries={entries}
      truncated={truncated}
      partner={ctx.partner?.displayName ?? "your partner"}
      bookCoverUrl={bookCoverUrl}
    />
  );
}
