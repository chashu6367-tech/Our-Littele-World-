import { getWorldContext } from "@/lib/data/world";
import { createClient } from "@/lib/supabase/server";
import { getHandwrittenLetters, getTrashedHandwrittenLetters } from "@/lib/data/handwritten";
import { HandwrittenLettersView } from "@/features/letters/HandwrittenLettersView";

export default async function HandwrittenLettersPage() {
  const ctx = await getWorldContext();
  const supabase = await createClient();
  const [letters, trashed] = await Promise.all([
    getHandwrittenLetters(supabase, ctx.me.id),
    getTrashedHandwrittenLetters(supabase, ctx.me.id),
  ]);
  return <HandwrittenLettersView letters={letters} trashed={trashed} worldId={ctx.world.id} meId={ctx.me.id} partner={ctx.partner?.displayName ?? "your partner"} />;
}
